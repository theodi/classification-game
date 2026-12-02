const test = require('node:test');
const assert = require('node:assert');
const sessions = require('../lib/sessions');

const HOUR = 60 * 60 * 1000;
const now = new Date('2026-12-02T12:00:00Z');
const at = function(hours) { return new Date(now.getTime() + hours * HOUR); };

const tenant = { _id: 'T1', domain: 'school.org', expiresAt: new Date('2099-01-01T00:00:00Z') };
const expiredTenant = { _id: 'T1', domain: 'school.org', expiresAt: new Date('2020-01-01T00:00:00Z') };
const manager = { id: 'a1', type: 'teacher', tenantId: 'T1' };
const player = { id: 'a2', type: 'selfpaced', tenantId: 'T1' };
const outsider = { id: 'a3', type: 'teacher', tenantId: 'T2' };
const admin = { id: 'a4', type: 'admin', email: 'root@theodi.org' };

test('parse: open session defaults to now and +24h', function() {
  const r = sessions.parseSessionAccess({ openSubmission: true }, { isOdi: false, now: now });
  assert.strictEqual(r.openSubmission, true);
  assert.strictEqual(r.startTime.getTime(), now.getTime());
  assert.strictEqual(r.endTime.getTime(), at(24).getTime());
});

test('parse: accepts tick box string values', function() {
  const r = sessions.parseSessionAccess({ openSubmission: 'on' }, { isOdi: false, now: now });
  assert.strictEqual(r.openSubmission, true);
});

test('parse: not open ignores and clears dates', function() {
  const r = sessions.parseSessionAccess({ openSubmission: false, startTime: now.toISOString(), endTime: at(5).toISOString() }, { isOdi: false, now: now });
  assert.deepStrictEqual(r, { openSubmission: false, startTime: null, endTime: null });
});

test('parse: missing flag with no existing means not open', function() {
  const r = sessions.parseSessionAccess({}, { isOdi: false, now: now });
  assert.strictEqual(r.openSubmission, false);
});

test('parse: exactly 72h accepted, 72h plus 1s rejected', function() {
  const ok = sessions.parseSessionAccess({ openSubmission: true, startTime: now.toISOString(), endTime: at(72).toISOString() }, { isOdi: false, now: now });
  assert.strictEqual(ok.endTime.getTime(), at(72).getTime());
  assert.throws(function() {
    sessions.parseSessionAccess({ openSubmission: true, startTime: now.toISOString(), endTime: new Date(at(72).getTime() + 1000).toISOString() }, { isOdi: false, now: now });
  }, /72 hours/);
});

test('parse: end must be after start', function() {
  assert.throws(function() {
    sessions.parseSessionAccess({ openSubmission: true, startTime: at(2).toISOString(), endTime: at(1).toISOString() }, { isOdi: false, now: now });
  }, /after the start/);
});

test('parse: invalid date rejected', function() {
  assert.throws(function() {
    sessions.parseSessionAccess({ openSubmission: true, startTime: 'nonsense' }, { isOdi: false, now: now });
  }, /valid start time/);
});

test('parse: blank end rejected for non-ODI, accepted for ODI', function() {
  assert.throws(function() {
    sessions.parseSessionAccess({ openSubmission: true, endTime: '' }, { isOdi: false, now: now });
  }, /need an end time/);
  const r = sessions.parseSessionAccess({ openSubmission: true, endTime: '' }, { isOdi: true, now: now });
  assert.strictEqual(r.endTime, null);
  assert.strictEqual(r.startTime.getTime(), now.getTime());
});

test('parse: ODI end beyond 72h allowed', function() {
  const r = sessions.parseSessionAccess({ openSubmission: true, endTime: at(24 * 30).toISOString() }, { isOdi: true, now: now });
  assert.strictEqual(r.endTime.getTime(), at(24 * 30).getTime());
});

test('parse: update re-validates the merged window', function() {
  const existing = { openSubmission: true, startTime: now, endTime: at(48) };
  assert.throws(function() {
    sessions.parseSessionAccess({ endTime: at(80).toISOString() }, { isOdi: false, now: now, existing: existing });
  }, /72 hours/);
  const kept = sessions.parseSessionAccess({ name: 'x' }, { isOdi: false, now: now, existing: existing });
  assert.strictEqual(kept.endTime.getTime(), at(48).getTime());
});

test('parse: opening an existing closed session defaults to now and +24h', function() {
  const r = sessions.parseSessionAccess({ openSubmission: true }, { isOdi: false, now: now, existing: { name: 'old' } });
  assert.strictEqual(r.startTime.getTime(), now.getTime());
  assert.strictEqual(r.endTime.getTime(), at(24).getTime());
});

test('state: window states', function() {
  const base = { openSubmission: true, startTime: at(1), endTime: at(5) };
  assert.strictEqual(sessions.sessionWindowState({}, now), 'not_open');
  assert.strictEqual(sessions.sessionWindowState(base, now), 'not_started');
  assert.strictEqual(sessions.sessionWindowState(base, at(2)), 'open_window');
  assert.strictEqual(sessions.sessionWindowState(base, at(6)), 'ended');
  assert.strictEqual(sessions.sessionWindowState({ openSubmission: true, startTime: at(-1) }, at(500)), 'open_window');
});

test('access: open session inside window lets anonymous users in', function() {
  const session = { openSubmission: true, startTime: at(-1), endTime: at(5) };
  assert.strictEqual(sessions.canAccessSession({ session: session, tenant: tenant, account: null, now: now }).ok, true);
});

test('access: open session before start and after end blocks anonymous and other tenants', function() {
  const early = { openSubmission: true, startTime: at(1), endTime: at(5) };
  const late = { openSubmission: true, startTime: at(-9), endTime: at(-1) };
  assert.strictEqual(sessions.canAccessSession({ session: early, tenant: tenant, account: null, now: now }).reason, 'not_started');
  assert.strictEqual(sessions.canAccessSession({ session: late, tenant: tenant, account: null, now: now }).reason, 'ended');
  assert.strictEqual(sessions.canAccessSession({ session: late, tenant: tenant, account: outsider, now: now }).ok, false);
});

test('access: members and managers can still use a closed window', function() {
  const late = { openSubmission: true, startTime: at(-9), endTime: at(-1) };
  assert.strictEqual(sessions.canAccessSession({ session: late, tenant: tenant, account: manager, now: now }).ok, true);
  assert.strictEqual(sessions.canAccessSession({ session: late, tenant: tenant, account: player, now: now }).ok, true);
});

test('access: not-open session needs login and the right tenant', function() {
  const session = {};
  const anon = sessions.canAccessSession({ session: session, tenant: tenant, account: null, now: now });
  assert.strictEqual(anon.ok, false);
  assert.strictEqual(anon.status, 401);
  assert.strictEqual(anon.reason, 'login_required');
  assert.strictEqual(sessions.canAccessSession({ session: session, tenant: tenant, account: player, now: now }).ok, true);
  assert.strictEqual(sessions.canAccessSession({ session: session, tenant: tenant, account: manager, now: now }).ok, true);
  const other = sessions.canAccessSession({ session: session, tenant: tenant, account: outsider, now: now });
  assert.strictEqual(other.ok, false);
  assert.strictEqual(other.status, 403);
  assert.strictEqual(other.reason, 'wrong_tenant');
  assert.strictEqual(sessions.canAccessSession({ session: session, tenant: tenant, account: admin, now: now }).ok, true);
});

test('access: expired organisation always blocks', function() {
  const session = { openSubmission: true, startTime: at(-1), endTime: at(5) };
  const r = sessions.canAccessSession({ session: session, tenant: expiredTenant, account: null, now: now });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'tenant_expired');
  assert.strictEqual(sessions.canAccessSession({ session: session, tenant: null, account: manager, now: now }).ok, false);
});

test('access: perpetual session stays open for ODI only', function() {
  const session = { openSubmission: true, startTime: at(-1000) };
  const odi = { _id: 'ODI', domain: 'theodi.org', protectedKey: 'odi', expiresAt: new Date('2099-01-01T00:00:00Z') };
  assert.strictEqual(sessions.canAccessSession({ session: session, tenant: odi, account: null, now: at(100000) }).ok, true);
  const blocked = sessions.canAccessSession({ session: session, tenant: tenant, account: null, now: at(100000) });
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(blocked.reason, 'ended');
});
