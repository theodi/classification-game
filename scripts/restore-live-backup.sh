#!/usr/bin/env bash
# Dump live ODI DB (read-only) and restore into local ClassificationGameMigrate,
# then optionally migrate + verify. Does NOT touch ClassificationGameSchool.
#
# Usage:
#   ./scripts/restore-live-backup.sh              # dump (if needed) + restore
#   ./scripts/restore-live-backup.sh --force-dump # re-dump from live
#   ./scripts/restore-live-backup.sh --migrate    # restore + migrate + verify
#   ./scripts/restore-live-backup.sh --force-dump --migrate
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ -f ./config.env ]]; then
  set -a
  # shellcheck disable=SC1091
  source ./config.env
  set +a
fi

LIVE_URI="${LIVE_MONGO_URI:?Set LIVE_MONGO_URI in config.env}"
LIVE_DB="${LIVE_MONGO_DB:-ClassificationGame}"
LOCAL_URI="${MIGRATE_MONGO_URI:-mongodb://localhost:27017}"
MIGRATE_DB="${MIGRATE_MONGO_DB:-ClassificationGameMigrate}"
DUMP_ROOT="${DUMP_ROOT:-./tmp/live-dump}"
DUMP_DIR="${DUMP_ROOT}/${LIVE_DB}"

FORCE_DUMP=0
DO_MIGRATE=0
for arg in "$@"; do
  case "$arg" in
    --force-dump) FORCE_DUMP=1 ;;
    --migrate) DO_MIGRATE=1 ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

mkdir -p "$DUMP_ROOT"

if [[ "$FORCE_DUMP" -eq 1 || ! -d "$DUMP_DIR" ]]; then
  echo "==> Dumping live ${LIVE_DB} (read-only) → ${DUMP_ROOT}"
  rm -rf "$DUMP_DIR"
  mongodump --uri="$LIVE_URI" --db="$LIVE_DB" --out="$DUMP_ROOT"
else
  echo "==> Reusing existing dump at ${DUMP_DIR} (pass --force-dump to refresh)"
fi

if [[ ! -d "$DUMP_DIR" ]]; then
  echo "Dump directory missing: $DUMP_DIR" >&2
  exit 1
fi

echo "==> Dropping local ${MIGRATE_DB} for a clean restore (not ClassificationGameSchool)"
# --drop on mongorestore only drops collections present in the dump; wipe the
# whole migrate DB so leftover Tenants/Groups from prior migrate runs go away.
if command -v mongosh >/dev/null 2>&1; then
  mongosh --quiet "${LOCAL_URI%/}/${MIGRATE_DB}" --eval 'db.dropDatabase()'
else
  mongo --quiet "${LOCAL_URI%/}/${MIGRATE_DB}" --eval 'db.dropDatabase()'
fi

echo "==> Restoring dump into ${MIGRATE_DB}"
# Point URI at the migrate DB so collection *.bson files restore there (nsFrom/nsTo
# against a bare dump directory is skipped by mongorestore 100.x).
mongorestore \
  --uri="${LOCAL_URI%/}/${MIGRATE_DB}" \
  --dir="$DUMP_DIR"

echo "==> Restore complete: ${MIGRATE_DB}"

if [[ "$DO_MIGRATE" -eq 1 ]]; then
  echo "==> Migrating ${MIGRATE_DB}"
  MONGO_URI="${LOCAL_URI%/}/${MIGRATE_DB}" \
  MONGO_DB="$MIGRATE_DB" \
    node scripts/migrate-to-tenants.js

  echo "==> Verifying ${MIGRATE_DB}"
  MONGO_URI="${LOCAL_URI%/}/${MIGRATE_DB}" \
  MONGO_DB="$MIGRATE_DB" \
    node scripts/verify-tenant-migration.js
fi

echo "Done. Day-to-day app DB ClassificationGameSchool was not modified."
