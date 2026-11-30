#!/usr/bin/env node
/**
 * Verify ODI Leaderboards → Tenants/Groups migration on the current MONGO_DB.
 *
 * Expects a migrated ClassificationGameMigrate (or similar) with:
 *   - one ODI tenant
 *   - Groups count === Leaderboards count
 *   - every leaderboard session linked to matching group + ODI tenantId
 *   - all Results still reachable via sessionId
 *
 * Usage:
 *   MONGO_DB=ClassificationGameMigrate node scripts/verify-tenant-migration.js
 */
require('dotenv').config({ path: './config.env' });

const { MongoClient } = require('mongodb');

const ODI_TENANT_NAME = process.env.ODI_TENANT_NAME || 'Open Data Institute';
const ODI_TENANT_DOMAIN = process.env.ODI_TENANT_DOMAIN || 'theodi.org';

function asId(value) {
  return value === undefined || value === null ? '' : String(value);
}

function fail(errors, message) {
  errors.push(message);
  console.error('FAIL:', message);
}

async function main() {
  const uri = process.env.MONGO_URI || 'mongodb://localhost:27017/ClassificationGameMigrate';
  const dbName = process.env.MONGO_DB || 'ClassificationGameMigrate';
  const client = await MongoClient.connect(uri, { useUnifiedTopology: true });
  const db = client.db(dbName);
  const errors = [];

  console.log('Verifying database:', dbName);

  const leaderboards = await db.collection('Leaderboards').find({}).toArray().catch(function() {
    return [];
  });
  const groups = await db.collection('Groups').find({}).toArray().catch(function() {
    return [];
  });
  const sessions = await db.collection('Sessions').find({}).toArray();
  const results = await db.collection('Results').find({}).toArray();

  const odiMatches = await db.collection('Tenants').find({
    $or: [
      { domain: ODI_TENANT_DOMAIN },
      { name: ODI_TENANT_NAME }
    ]
  }).toArray().catch(function() {
    return [];
  });

  if (odiMatches.length !== 1) {
    fail(errors, 'Expected exactly 1 ODI tenant, found ' + odiMatches.length);
  }
  const odi = odiMatches[0];
  const odiId = odi ? asId(odi._id) : '';

  if (leaderboards.length) {
    if (groups.length !== leaderboards.length) {
      fail(errors, 'Groups count ' + groups.length + ' !== Leaderboards count ' + leaderboards.length);
    }
    const byLegacy = {};
    groups.forEach(function(g) {
      const key = asId(g.legacyLeaderboardId);
      if (!key) {
        fail(errors, 'Group ' + asId(g._id) + ' missing legacyLeaderboardId');
        return;
      }
      if (byLegacy[key]) {
        fail(errors, 'Duplicate Group for legacyLeaderboardId ' + key);
      }
      byLegacy[key] = g;
      if (asId(g.tenantId) !== odiId) {
        fail(errors, 'Group ' + (g.name || key) + ' tenantId ' + asId(g.tenantId) + ' !== ODI ' + odiId);
      }
    });
    leaderboards.forEach(function(board) {
      const legacyId = asId(board._id);
      if (!byLegacy[legacyId]) {
        fail(errors, 'No Group for Leaderboard ' + (board.name || legacyId));
      } else if ((byLegacy[legacyId].name || '') !== (board.name || '')) {
        console.warn('WARN: Group name "' + byLegacy[legacyId].name + '" vs Leaderboard "' + board.name + '"');
      }
    });
  }

  const sessionById = {};
  sessions.forEach(function(s) {
    sessionById[asId(s._id)] = s;
  });

  let lbSessions = 0;
  sessions.forEach(function(session) {
    const lbId = asId(session.leaderboardId);
    if (!lbId) {
      return;
    }
    lbSessions += 1;
    if (asId(session.tenantId) !== odiId) {
      fail(errors, 'Session ' + asId(session._id) + ' tenantId ' + asId(session.tenantId) + ' !== ODI ' + odiId);
    }
    const groupId = asId(session.groupId);
    if (!groupId) {
      fail(errors, 'Session ' + asId(session._id) + ' missing groupId');
      return;
    }
    const group = groups.find(function(g) {
      return asId(g._id) === groupId;
    });
    if (!group) {
      fail(errors, 'Session ' + asId(session._id) + ' groupId ' + groupId + ' not found');
      return;
    }
    if (asId(group.legacyLeaderboardId) !== lbId) {
      fail(errors, 'Session ' + asId(session._id) + ' group legacyLeaderboardId ' +
        asId(group.legacyLeaderboardId) + ' !== leaderboardId ' + lbId);
    }
  });

  let orphanResults = 0;
  results.forEach(function(row) {
    const sid = asId(row.sessionId);
    if (!sessionById[sid]) {
      orphanResults += 1;
    }
  });
  if (orphanResults) {
    fail(errors, orphanResults + ' Results reference missing Sessions');
  }

  console.log('Summary:');
  console.log('  ODI tenant:', odiId || '(missing)', odi ? odi.name : '');
  console.log('  Leaderboards:', leaderboards.length);
  console.log('  Groups:', groups.length);
  console.log('  Sessions:', sessions.length, '(with leaderboardId:', lbSessions + ')');
  console.log('  Results:', results.length, '(orphans:', orphanResults + ')');

  if (leaderboards.length) {
    console.log('  Per board:');
    for (const board of leaderboards) {
      const legacyId = asId(board._id);
      const group = groups.find(function(g) {
        return asId(g.legacyLeaderboardId) === legacyId;
      });
      const boardSessions = sessions.filter(function(s) {
        return asId(s.leaderboardId) === legacyId;
      });
      const ids = boardSessions.map(function(s) {
        return asId(s._id);
      });
      const boardResults = results.filter(function(r) {
        return ids.indexOf(asId(r.sessionId)) !== -1;
      });
      console.log('   -', board.name || legacyId,
        '| sessions=' + boardSessions.length,
        '| results=' + boardResults.length,
        '| group=' + (group ? asId(group._id) : 'MISSING'));
    }
  }

  await client.close();

  if (errors.length) {
    console.error('\nVerification failed with', errors.length, 'error(s).');
    process.exit(1);
  }
  console.log('\nVerification OK.');
  process.exit(0);
}

main().catch(function(error) {
  console.error(error);
  process.exit(1);
});
