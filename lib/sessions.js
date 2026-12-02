/**
 * Session access rules.
 *
 * A session is either:
 *  - open for self submission (openSubmission === true): anyone, signed in or not, can load the
 *    game and submit results between startTime and endTime. Non-ODI sessions must have an end at
 *    most MAX_WINDOW_MS after the start. Only ODI sessions may have no end (open perpetually).
 *  - not open (default, including legacy sessions without the field): only signed-in members of
 *    the owning organisation (and platform admins) can load the game and submit results.
 *
 * Signed-in members of the owning organisation can always play their organisation's sessions, so the
 * window only restricts anonymous access.
 */
const tenants = require('./tenants');

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_WINDOW_MS = 24 * HOUR_MS;
const MAX_WINDOW_MS = 72 * HOUR_MS;

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function truthy(value) {
  return value === true || value === 'true' || value === 'on' || value === '1' || value === 1;
}

function parseDate(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw validationError('Enter a valid ' + label);
  }
  return date;
}

function isOpenSubmission(session) {
  return !!(session && session.openSubmission === true);
}

/**
 * Validate and normalise the access settings for a create or update.
 *
 * @param {object} body - request body (openSubmission, startTime, endTime)
 * @param {{isOdi: boolean, now?: Date, existing?: object}} options
 * @returns {{openSubmission: boolean, startTime: Date|null, endTime: Date|null}}
 */
function parseSessionAccess(body, options) {
  body = body || {};
  options = options || {};
  const now = options.now || new Date();
  const existing = options.existing || null;
  const isOdi = !!options.isOdi;

  const open = body.openSubmission !== undefined
    ? truthy(body.openSubmission)
    : isOpenSubmission(existing);

  if (!open) {
    return { openSubmission: false, startTime: null, endTime: null };
  }

  const existingOpen = isOpenSubmission(existing);

  let startTime;
  if (hasValue(body.startTime)) {
    startTime = parseDate(body.startTime, 'start time');
  } else if (existingOpen && existing.startTime) {
    startTime = parseDate(existing.startTime, 'start time');
  } else {
    startTime = now;
  }

  let endTime;
  if (body.endTime !== undefined) {
    // Explicitly supplied: a blank value means "no end", which only ODI sessions may have.
    endTime = hasValue(body.endTime) ? parseDate(body.endTime, 'end time') : null;
  } else if (existingOpen && existing.endTime !== undefined) {
    endTime = existing.endTime ? parseDate(existing.endTime, 'end time') : null;
  } else {
    endTime = new Date(startTime.getTime() + DEFAULT_WINDOW_MS);
  }

  if (!endTime) {
    if (!isOdi) {
      throw validationError('Sessions open for self submission need an end time');
    }
    return { openSubmission: true, startTime: startTime, endTime: null };
  }

  if (endTime.getTime() <= startTime.getTime()) {
    throw validationError('The end time must be after the start time');
  }
  if (!isOdi && endTime.getTime() - startTime.getTime() > MAX_WINDOW_MS) {
    throw validationError('Sessions open for self submission can run for at most 72 hours');
  }
  return { openSubmission: true, startTime: startTime, endTime: endTime };
}

/**
 * Where a session sits in its self submission window.
 * @returns {'not_open'|'not_started'|'open_window'|'ended'}
 */
function sessionWindowState(session, now) {
  if (!isOpenSubmission(session)) {
    return 'not_open';
  }
  const at = (now || new Date()).getTime();
  if (session.startTime && at < new Date(session.startTime).getTime()) {
    return 'not_started';
  }
  if (session.endTime && at > new Date(session.endTime).getTime()) {
    return 'ended';
  }
  return 'open_window';
}

function isOrganisationMember(account, tenant) {
  if (!account || !tenant) {
    return false;
  }
  if (tenants.canUseTenant(account, tenant)) {
    return true;
  }
  return account.type !== 'admin' && tenants.accountTenantId(account) === String(tenant._id);
}

/**
 * Can this request load the session game or submit a result to it?
 *
 * @param {{session: object, tenant: object|null, account: object|null, now?: Date}} args
 * @returns {{ok: boolean, status?: number, reason?: string, message?: string, state: string}}
 */
function canAccessSession(args) {
  const session = args.session;
  const tenant = args.tenant;
  const account = args.account || null;
  const state = sessionWindowState(session, args.now);

  if (!tenant || tenants.isExpired(tenant)) {
    return { ok: false, status: 403, reason: 'tenant_expired', message: tenants.EXPIRED_MESSAGE, state: state };
  }
  // Only ODI sessions may be open without an end; anything else is treated as closed.
  const missingEnd = state === 'open_window' && !session.endTime && !tenants.isOdiTenant(tenant);
  if (state === 'open_window' && !missingEnd) {
    return { ok: true, state: state };
  }
  if (isOrganisationMember(account, tenant)) {
    return { ok: true, state: state };
  }
  if (missingEnd) {
    return { ok: false, status: 403, reason: 'ended', message: 'This session has closed', state: 'ended' };
  }
  if (state === 'not_started') {
    return { ok: false, status: 403, reason: 'not_started', message: 'This session has not opened yet', state: state };
  }
  if (state === 'ended') {
    return { ok: false, status: 403, reason: 'ended', message: 'This session has closed', state: state };
  }
  if (!account) {
    return { ok: false, status: 401, reason: 'login_required', message: 'Sign in to join this session', state: state };
  }
  return { ok: false, status: 403, reason: 'wrong_tenant', message: 'This session belongs to a different organisation', state: state };
}

module.exports = {
  DEFAULT_WINDOW_MS: DEFAULT_WINDOW_MS,
  MAX_WINDOW_MS: MAX_WINDOW_MS,
  isOpenSubmission: isOpenSubmission,
  parseSessionAccess: parseSessionAccess,
  sessionWindowState: sessionWindowState,
  canAccessSession: canAccessSession
};
