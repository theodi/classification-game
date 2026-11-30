#!/usr/bin/env node
/**
 * Migrate toward the unified multi-tenant model.
 *
 * 1. Schools → Tenants identity fields (tenantId on Schools + accounts + Sessions)
 * 2. Upstream Leaderboards → Groups under an ODI tenant (default)
 * 3. Sessions get tenantId / groupId from schoolId / leaderboardId where possible
 *
 * Usage:
 *   node scripts/migrate-to-tenants.js
 *   ODI_TENANT_NAME="Open Data Institute" node scripts/migrate-to-tenants.js
 *
 * Safe to re-run (idempotent where possible).
 */
require('dotenv').config({ path: './config.env' });

const dbo = require('../db/conn');
const ObjectId = require('mongodb').ObjectID;
const groups = require('../lib/groups');
const tenants = require('../lib/tenants');

const ODI_TENANT_NAME = process.env.ODI_TENANT_NAME || 'Open Data Institute';
const ODI_TENANT_DOMAIN = process.env.ODI_TENANT_DOMAIN || 'theodi.org';

function asId(value) {
  return value === undefined || value === null ? '' : String(value);
}

async function ensureOdiTenant(db) {
  const existing = await db.collection('Schools').findOne({
    $or: [
      { domain: ODI_TENANT_DOMAIN },
      { name: ODI_TENANT_NAME }
    ]
  });
  if (existing) {
    await db.collection('Schools').updateOne(
      { _id: existing._id },
      { $set: { tenantId: String(existing._id) } }
    );
    return existing;
  }
  const doc = {
    name: ODI_TENANT_NAME,
    domain: ODI_TENANT_DOMAIN,
    type: 'organisation',
    cardset: ['1'],
    expiresAt: new Date(Date.UTC(2099, 11, 31, 23, 59, 59, 999)),
    createdBy: 'migration',
    createdAt: new Date()
  };
  const result = await db.collection('Schools').insertOne(doc);
  doc._id = result.insertedId;
  await db.collection('Schools').updateOne(
    { _id: doc._id },
    { $set: { tenantId: String(doc._id) } }
  );
  doc.tenantId = String(doc._id);
  console.log('Created ODI tenant', doc.tenantId);
  return doc;
}

async function backfillSchoolTenantIds(db) {
  const schools = await db.collection('Schools').find({}).toArray();
  let updated = 0;
  for (const school of schools) {
    const id = String(school._id);
    if (school.tenantId === id) {
      continue;
    }
    await db.collection('Schools').updateOne(
      { _id: school._id },
      { $set: { tenantId: id } }
    );
    updated += 1;
  }
  console.log('Backfilled tenantId on Schools:', updated);
}

async function backfillAccountTenantIds(db) {
  const rows = await db.collection('accounts').find({ schoolId: { $exists: true, $ne: null } }).toArray();
  let n = 0;
  for (const row of rows) {
    const tenantId = asId(row.tenantId || row.schoolId);
    if (asId(row.tenantId) === tenantId) continue;
    await db.collection('accounts').updateOne({ _id: row._id }, { $set: { tenantId: tenantId } });
    n += 1;
  }
  console.log('Backfilled tenantId on accounts:', n);
}

async function backfillSessionTenantIds(db) {
  const sessions = await db.collection('Sessions').find({}).toArray();
  let updated = 0;
  for (const session of sessions) {
    const tenantId = asId(session.tenantId || session.schoolId || session.leaderboardId);
    if (!tenantId) continue;
    const patch = {};
    if (asId(session.tenantId) !== tenantId) patch.tenantId = tenantId;
    if (!session.schoolId) patch.schoolId = tenantId;
    if (!session.leaderboardId) patch.leaderboardId = tenantId;
    if (!Object.keys(patch).length) continue;
    await db.collection('Sessions').updateOne({ _id: session._id }, { $set: patch });
    updated += 1;
  }
  console.log('Backfilled tenantId on Sessions:', updated);
}

async function migrateLeaderboardsToGroups(db, odiTenant) {
  let leaderboards = [];
  try {
    leaderboards = await db.collection('Leaderboards').find({}).toArray();
  } catch (err) {
    console.log('No Leaderboards collection (ok for school-only DBs)');
    return;
  }
  if (!leaderboards.length) {
    console.log('No Leaderboards to migrate');
    return;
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
            tenantId: odiId,
            schoolId: session.schoolId || odiId
          }
        }
      );
      linked += 1;
    }
  }
  console.log('Leaderboards → Groups created:', created, 'session links updated:', linked);
}

async function main() {
  await new Promise(function(resolve, reject) {
    dbo.connectToServer(function(err) {
      if (err) reject(err);
      else resolve();
    });
  });
  const db = dbo.getDb();
  await tenants.ensureIndexes(dbo);
  await groups.ensureIndexes(dbo);

  await backfillSchoolTenantIds(db);
  await backfillAccountTenantIds(db);
  await backfillSessionTenantIds(db);

  const odiTenant = await ensureOdiTenant(db);
  await migrateLeaderboardsToGroups(db, odiTenant);

  console.log('Migration complete. ODI tenant id:', String(odiTenant._id));
  process.exit(0);
}

main().catch(function(error) {
  console.error(error);
  process.exit(1);
});
