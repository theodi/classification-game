# Multi-tenant model

Single app on `main`: one game UI, one management stack.

## Concepts

| Concept | Description | Storage |
|---------|-------------|---------|
| **Tenant** | Org (school, ODI, education partner) | `Tenants` (`tenantId` === `String(_id)`; legacy `Schools` dual-read until migrate) |
| **Group** | Optional joint board (year group / **ODI client leaderboard**) | `Groups` (`tenantId`, optional `legacyLeaderboardId`) |
| **Session** | One class play | `Sessions` (`tenantId`, optional `groupId`; legacy `leaderboardId` kept for dual-read) |
| **Result** | Score for a team attempt | `Results` (`sessionId`) |

ODI live data is **one tenant** with **many Groups**: each former `Leaderboards` document becomes a Group under the ODI tenant. Client boards are not separate tenants.

### ODI special rules

- Identified by `domain` (`theodi.org`) and/or `protectedKey: 'odi'` — **not** by Mongo `_id` (wipe→migrate assigns a new id each time).
- Cannot be deleted; domain cannot be changed away from `theodi.org`.
- Visible only to accounts whose email is `@theodi.org` (including platform admins). Other tenant admins never see it in `/tenants`.

## Roles

| Role | `account.type` | Access |
|------|----------------|--------|
| Platform admin | `admin` | All tenants; may also belong to ODI tenant |
| Tenant manager / teacher | `teacher` | Own tenant via `tenantId` / `schoolId` |
| Player | `selfpaced` or anonymous link | Play via `/game/:sessionId` |

## API surface

Canonical:

- `/tenants`, `/tenants/:id`
- `/tenants/:id/members`
- `/tenants/:id/groups`, `/tenants/:id/groups/:groupId`
- `/tenants/:id/sessions`, `/sessions/:sessionId/results`
- `/tenants/:id/results`, `/groups/:groupId/results`, `/public/results`

Legacy `/leaderboard/...` URLs redirect into `/tenants/...`.

## Game UI config

`window.GAME_API` is injected by `gameView()` in `mlgame.js`:

- `sessionResults`, `organisationResults`, `publicResults`
- `sessionMeta`, `manageSession`, `newGroupEntry`, `postResult`

## Local DBs

| Env / DB | Role |
|----------|------|
| `MONGO_URI` / `MONGO_DB` (default `ClassificationGameSchool`) | Day-to-day local app / school testing — **do not wipe for ODI migrate tests** |
| `LIVE_MONGO_URI` / `LIVE_MONGO_DB` (`ClassificationGame`) | Production ODI leaderboard DB — **read-only** (dump only) |
| `ClassificationGameMigrate` | Local restore target for migrate rehearsals |

## Migration

Wipe → restore → migrate → verify (non-incremental). Prefer re-running from a fresh restore rather than patching a half-migrated DB.

```bash
# Dump live (once), drop+restore ClassificationGameMigrate, migrate, verify
npm run migrate:from-live

# Re-dump from live, then migrate + verify
./scripts/restore-live-backup.sh --force-dump --migrate

# Restore only (reuse ./tmp/live-dump; still drops ClassificationGameMigrate)
./scripts/restore-live-backup.sh

# Manual against migrate DB
MONGO_URI=mongodb://localhost:27017/ClassificationGameMigrate \
MONGO_DB=ClassificationGameMigrate \
  npm run migrate:tenants

MONGO_URI=mongodb://localhost:27017/ClassificationGameMigrate \
MONGO_DB=ClassificationGameMigrate \
  npm run migrate:verify
```

The helper drops `ClassificationGameMigrate` entirely before restore so leftover `Tenants`/`Groups` from a previous attempt cannot linger (`mongorestore --drop` only clears collections present in the dump).

What migrate does:

1. `Schools` → `Tenants` (no-op if absent — ODI live dump has no Schools)
2. Creates/finds ODI tenant (`ODI_TENANT_NAME` / `ODI_TENANT_DOMAIN`, defaults Open Data Institute / `theodi.org`)
3. Backfills `tenantId` on Tenants and accounts; school sessions from `schoolId` only (**never** sets `tenantId` from `leaderboardId`)
4. Migrates `Leaderboards` → `Groups` under ODI and sets each matching session’s `tenantId` + `groupId`
5. Leaves `leaderboardId` and the `Leaderboards` collection in place for dual-read/debug until you choose to archive them

Verify asserts: one ODI tenant, Groups === Leaderboards, every leaderboard session linked correctly, all Results still resolve to Sessions.
