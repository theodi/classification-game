#!/usr/bin/env node
/**
 * Migrate to the unified multi-tenant model.
 *
 * 1. Rename/copy Schools → Tenants (school-edition DBs; no-op on ODI live dump)
 * 2. Ensure ODI tenant exists
 * 3. Backfill tenantId on Tenants and accounts (schoolId → tenantId only)
 * 4. Backfill session tenantId from schoolId only (never from leaderboardId)
 * 5. Leaderboards → Groups under ODI; sessions get tenantId=ODI + groupId
 *
 * Usage:
 *   node scripts/migrate-to-tenants.js
 *   MONGO_DB=ClassificationGameMigrate node scripts/migrate-to-tenants.js
 *   ODI_TENANT_NAME="Open Data Institute" node scripts/migrate-to-tenants.js
 *
 * Safe to re-run (idempotent where possible). Prefer wipe→restore→migrate for tests.
 */
require('dotenv').config({ path: './config.env' });

const dbo = require('../db/conn');
const groups = require('../lib/groups');
const tenants = require('../lib/tenants');

const ODI_TENANT_NAME = process.env.ODI_TENANT_NAME || 'Open Data Institute';
const ODI_TENANT_DOMAIN = process.env.ODI_TENANT_DOMAIN || 'theodi.org';

function asId(value) {
  return value === undefined || value === null ? '' : String(value);
}

async function renameSchoolsToTenants(db) {
  const collections = await db.listCollections().toArray();
  const names = collections.map(function(c) { return c.name; });
  const hasSchools = names.indexOf('Schools') !== -1;
  const hasTenants = names.indexOf('Tenants') !== -1;
  if (!hasSchools) {
    console.log('No Schools collection (already migrated or empty)');
    return;
  }
  if (!hasTenants) {
    await db.renameCollection('Schools', 'Tenants');
    console.log('Renamed Schools → Tenants');
    return;
  }
  const legacy = await db.collection('Schools').find({}).toArray();
  let copied = 0;
  for (const doc of legacy) {
    const existing = await db.collection('Tenants').findOne({ _id: doc._id });
    if (existing) {
      continue;
    }
    await db.collection('Tenants').insertOne(doc);
    copied += 1;
  }
  await db.collection('Schools').drop();
  console.log('Merged Schools into Tenants (copied ' + copied + '), dropped Schools');
}

async function ensureOdiTenant(db) {
  const col = db.collection('Tenants');
  // Identify by domain / protectedKey — never hard-code _id (remigrate creates a new id).
  const existing = await col.findOne({
    $or: [
      { protectedKey: 'odi' },
      { domain: ODI_TENANT_DOMAIN },
      { name: ODI_TENANT_NAME }
    ]
  });
  if (existing) {
    await col.updateOne(
      { _id: existing._id },
      {
        $set: {
          tenantId: String(existing._id),
          type: existing.type || 'organisation',
          domain: existing.domain || ODI_TENANT_DOMAIN,
          protectedKey: 'odi'
        }
      }
    );
    existing.tenantId = String(existing._id);
    existing.protectedKey = 'odi';
    return existing;
  }
  const doc = {
    name: ODI_TENANT_NAME,
    domain: ODI_TENANT_DOMAIN,
    type: 'organisation',
    protectedKey: 'odi',
    cardset: ['1'],
    expiresAt: new Date(Date.UTC(2099, 11, 31, 23, 59, 59, 999)),
    createdBy: 'migration',
    createdAt: new Date()
  };
  const result = await col.insertOne(doc);
  doc._id = result.insertedId;
  await col.updateOne(
    { _id: doc._id },
    { $set: { tenantId: String(doc._id) } }
  );
  doc.tenantId = String(doc._id);
  console.log('Created ODI tenant', doc.tenantId);
  return doc;
}

async function backfillTenantIds(db) {
  const rows = await db.collection('Tenants').find({}).toArray();
  let updated = 0;
  for (const row of rows) {
    const id = String(row._id);
    const patch = {};
    if (row.tenantId !== id) {
      patch.tenantId = id;
    }
    if (row.type === 'school') {
      patch.type = 'organisation';
    }
    if (!Object.keys(patch).length) {
      continue;
    }
    await db.collection('Tenants').updateOne({ _id: row._id }, { $set: patch });
    updated += 1;
  }
  console.log('Backfilled tenantId on Tenants:', updated);
}

async function backfillAccountTenantIds(db) {
  let rows = [];
  try {
    rows = await db.collection('accounts').find({
      $or: [
        { schoolId: { $exists: true, $ne: null } },
        { tenantId: { $exists: true, $ne: null } }
      ]
    }).toArray();
  } catch (err) {
    console.log('No accounts collection');
    return;
  }
  let n = 0;
  for (const row of rows) {
    const tenantId = asId(row.tenantId || row.schoolId);
    if (!tenantId) {
      continue;
    }
    const ops = { $set: { tenantId: tenantId } };
    if (row.schoolId) {
      ops.$unset = { schoolId: '' };
    }
    await db.collection('accounts').updateOne({ _id: row._id }, ops);
    n += 1;
  }
  console.log('Backfilled/cleaned tenantId on accounts:', n);
}

/**
 * School-edition sessions only: tenantId from schoolId.
 * Never treat leaderboardId as tenantId — ODI boards are linked in migrateLeaderboardsToGroups.
 */
async function backfillSchoolSessionTenantIds(db) {
  const sessions = await db.collection('Sessions').find({
    schoolId: { $exists: true, $ne: null }
  }).toArray();
  let updated = 0;
  for (const session of sessions) {
    const schoolTenantId = asId(session.tenantId || session.schoolId);
    if (!schoolTenantId) {
      continue;
    }
    await db.collection('Sessions').updateOne(
      { _id: session._id },
      {
        $set: { tenantId: schoolTenantId },
        $unset: { schoolId: '' }
      }
    );
    updated += 1;
  }
  console.log('Backfilled school session tenantIds:', updated);
}

async function migrateLeaderboardsToGroups(db, odiTenant) {
  let leaderboards = [];
  try {
    leaderboards = await db.collection('Leaderboards').find({}).toArray();
  } catch (err) {
    console.log('No Leaderboards collection');
    return { created: 0, linked: 0 };
  }
  if (!leaderboards.length) {
    console.log('No Leaderboards to migrate');
    return { created: 0, linked: 0 };
  }
  const odiId = String(odiTenant._id);
  let created = 0;
  let linked = 0;
  for (const board of leaderboards) {
    const legacyId = String(board._id);
    const existing = await db.collection('Groups').findOne({ legacyLeaderboardId: legacyId });
    let group = existing;
    if (!group) {
      group = await groups.createGroup(dbo, {
        tenantId: odiId,
        name: board.name || ('Leaderboard ' + legacyId.slice(0, 8)),
        createdBy: 'migration',
        legacyLeaderboardId: legacyId
      });
      created += 1;
    }
    const sessions = await db.collection('Sessions').find({
      $or: [
        { leaderboardId: legacyId },
        { leaderboardId: String(board._id) }
      ]
    }).toArray();
    for (const session of sessions) {
      await db.collection('Sessions').updateOne(
        { _id: session._id },
        {
          $set: {
            groupId: String(group._id),
            tenantId: odiId
          },
          $unset: { schoolId: '' }
        }
      );
      linked += 1;
    }
  }
  console.log('Leaderboards → Groups created:', created, 'session links updated:', linked);
  return { created: created, linked: linked };
}

async function main() {
  await new Promise(function(resolve, reject) {
    dbo.connectToServer(function(err) {
      if (err) reject(err);
      else resolve();
    });
  });
  const db = dbo.getDb();
  console.log('Migrating database:', process.env.MONGO_DB || '(from URI)');

  await renameSchoolsToTenants(db);
  await tenants.ensureIndexes(dbo);
  await groups.ensureIndexes(dbo);

  // ODI tenant first so leaderboard sessions never briefly point tenantId at a board id.
  const odiTenant = await ensureOdiTenant(db);

  await backfillTenantIds(db);
  await backfillAccountTenantIds(db);
  await backfillSchoolSessionTenantIds(db);

  await migrateLeaderboardsToGroups(db, odiTenant);

  console.log('Migration complete. ODI tenant id:', String(odiTenant._id));
  process.exit(0);
}

main().catch(function(error) {
  console.error(error);
  process.exit(1);
});
