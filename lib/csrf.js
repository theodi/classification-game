'use strict';

const crypto = require('crypto');

const SAFE_METHODS = { GET: true, HEAD: true, OPTIONS: true };

function createToken() {
  return crypto.randomBytes(24).toString('hex');
}

function ensureCsrfToken(req, res, next) {
  if (!req.session) {
    return next();
  }
  if (!req.session.csrfToken) {
    req.session.csrfToken = createToken();
  }
  res.locals.csrfToken = req.session.csrfToken;
  return next();
}

function isAnonymousResultPost(req) {
  return req.method === 'POST' && (req.path === '/result' || req.url === '/result') &&
    !(req.session && req.session.account);
}

function requireCsrfToken(req, res, next) {
  if (SAFE_METHODS[req.method]) {
    return next();
  }
  // Public game submits are rate-limited; players often have no session yet.
  if (isAnonymousResultPost(req)) {
    return next();
  }

  const expected = req.session && req.session.csrfToken;
  const provided = req.get('x-csrf-token') ||
    (req.body && typeof req.body === 'object' ? req.body._csrf : '') ||
    '';

  if (!expected || !provided || provided !== expected) {
    const wantsJson = (req.headers.accept || '').indexOf('application/json') !== -1 ||
      (req.get('content-type') || '').indexOf('application/json') !== -1;
    if (wantsJson) {
      return res.status(403).json({ error: 'Invalid CSRF token' });
    }
    res.locals.pageTitle = '403 Forbidden';
    return res.status(403).send('Invalid CSRF token');
  }
  return next();
}

module.exports = {
  createToken: createToken,
  ensureCsrfToken: ensureCsrfToken,
  requireCsrfToken: requireCsrfToken
};
