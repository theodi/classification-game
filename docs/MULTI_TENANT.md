# Multi-tenant model

Single app on `main`: one game UI, one management stack.

## Concepts

| Concept | Description | Storage |
|---------|-------------|---------|
| **Tenant** | Org (school, ODI, client) | `Schools` collection (`tenantId` dual-written) |
| **Group** | Optional joint board (year group / client series) | `Groups` |
| **Session** | One class play | `Sessions` (`tenantId`, optional `groupId`) |
| **Result** | Score for a team attempt | `Results` (`sessionId`) |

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

Compatibility (still registered):

- `/schools/...` — existing school UI and JSON
- `/leaderboard/...` — redirects into schools/tenants

## Game UI config

`window.GAME_API` is injected by `gameView()` in `mlgame.js` so the client never hardcodes `/schools` vs `/tenants`:

- `sessionResults`, `organisationResults`, `publicResults`
- `sessionMeta`, `manageSession`, `newGroupEntry`, `postResult`

## Migration

```bash
node scripts/migrate-to-tenants.js
```

- Backfills `tenantId` on Schools, accounts, Sessions
- Creates/finds ODI tenant (`ODI_TENANT_NAME` / `ODI_TENANT_DOMAIN`)
- Migrates `Leaderboards` → `Groups` under ODI and links sessions via `groupId`
