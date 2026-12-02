#!/usr/bin/env node
/**
 * Set every existing session to "not open for self submission" and leave any existing
 * startTime/endTime values untouched (older sessions already carry them).
 *
 * Sessions without the openSubmission field are already treated as not open by the app; this
 * script just makes it explicit. Not-open sessions can only be loaded and submitted to by
 * signed-in members of the owning organisation. Managers re-tick "Open for self submission"
 * (with a start and end) on any session that should be playable without signing in - this
 * includes ODI sessions that were previously public.
 *
 * Usage:
 *   node scripts/migrate-session-open-submission.js
 *   MONGO_DB=ClassificationGameMigrate node scripts/migrate-session-open-submission.js
 *
 * Idempotent: sessions that already have an openSubmission value are left untouched.
 */
require('dotenv').config({ path: './config.env' });

const dbo = require('../db/conn');

async function main() {
  await new Promise(function(resolve, reject) {
    dbo.connectToServer(function(err) {
      if (err) reject(err);
      else resolve();
    });
  });
  const sessions = dbo.getDb().collection('Sessions');
  console.log('Migrating database:', process.env.MONGO_DB || '(from URI)');
  const total = await sessions.countDocuments({});
  const result = await sessions.updateMany(
    { openSubmission: { $exists: false } },
    { $set: { openSubmission: false } }
  );
  const open = await sessions.countDocuments({ openSubmission: true });
  console.log('Sessions:', total, '| set to not open:', result.modifiedCount, '| already open:', open);
  process.exit(0);
}

main().catch(function(error) {
  console.error(error);
  process.exit(1);
});
