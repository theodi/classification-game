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

## Session access (self submission)

Rules live in `lib/sessions.js` and are enforced on `GET /game/:id` and `POST /result`.

| Session setting | Who can load the game and submit |
|-----------------|----------------------------------|
| `openSubmission: false` (default; missing field counts as false) | Signed-in members of the owning tenant (and platform admins). Anonymous users get 401 / a redirect to `/login?next=...`; other tenants get 403. |
| `openSubmission: true` | Anyone, without signing in, between `startTime` and `endTime`. Outside the window only signed-in members of the tenant can use it; anonymous users get 403 and a "closed / not open yet" page. |

- **Open sessions need a start and an end.** Defaults when creating: start = now, end = now + 24h.
- **Non-ODI tenants:** the end must be after the start and at most **72 hours** after it.
- **ODI tenant only:** the end may be left blank, so the session is open permanently (no login).
- Not-open sessions store no dates. Unticking the box clears them.
- Expired tenants are always blocked.
- `PUT /tenants/:id/sessions/:sessionId` accepts `openSubmission`, `startTime`, `endTime` (ISO UTC) and re-validates the merged window, so one field cannot be edited past the 72h cap. Session JSON includes a computed `state`: `not_open`, `not_started`, `open_window` or `ended`.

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

### Session open submission

```bash
npm run migrate:sessions   # sets openSubmission=false on every session that has no value yet (existing dates are kept; optional, as a missing value already means not open)
```

Run it once when deploying the self submission window. **All existing sessions, including ODI ones, become not open**, so previously public ODI game links will require sign-in until a manager ticks "Open for self submission" (with a start, and optionally no end for ODI) on the sessions that should stay public.

Verify asserts: one ODI tenant, Groups === Leaderboards, every leaderboard session linked correctly, all Results still resolve to Sessions.
