const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth').OAuth2Strategy;
const accounts = require('../lib/accounts');
const csrf = require('../lib/csrf');
const mail = require('../lib/mail');

function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function emailAuthEnabled() {
  return mail.configured();
}

function googleCallbackUrl() {
  if (process.env.GOOGLE_CALLBACK_URL) {
    return process.env.GOOGLE_CALLBACK_URL;
  }
  const host = process.env.HOST || 'localhost';
  return 'http://' + host + '/auth/google/callback';
}

function register(app, deps) {
  const dbo = deps.dbo;
  const ObjectId = deps.ObjectId;

  function adminOnly(req, res, next) {
    const account = deps.currentAccount(req);
    if (account && account.type === 'admin') {
      return next();
    }
    if (deps.wantsJson(req)) {
      return res.status(401).json({ error: 'An admin sign-in is required' });
    }
    if (!account) {
      return res.redirect('/login');
    }
    res.locals.pageTitle = '401 Unauthorised';
    return res.status(401).render('errors/401');
  }

  app.use(passport.initialize());

  if (googleConfigured()) {
    passport.use(new GoogleStrategy({
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: googleCallbackUrl()
    }, function(accessToken, refreshToken, profile, done) {
      return done(null, profile);
    }));

    app.get('/auth/google',
      passport.authenticate('google', {
        scope: ['profile', 'email'],
        prompt: 'select_account',
        session: false
      })
    );

    app.get('/auth/google/callback',
      passport.authenticate('google', { failureRedirect: '/login?error=google', session: false }),
      async function(req, res) {
        try {
          const raw = req.user && req.user.emails && req.user.emails[0] && req.user.emails[0].value;
          const email = accounts.normalEmail(raw);
          if (!accounts.isOdiEmail(email)) {
            return res.redirect('/login?error=odi-only');
          }
          const account = await accounts.ensureOdiAdmin(dbo, email);
          if (!account || account.status !== 'active') {
            return res.redirect('/login?error=google');
          }
          req.session.regenerate(function(err) {
            if (err) {
              return res.redirect('/login?error=google');
            }
            req.session.account = accounts.sessionAccount(account);
            req.session.csrfToken = csrf.createToken();
            req.session.save(function(saveErr) {
              if (saveErr) {
                return res.redirect('/login?error=google');
              }
              return res.redirect('/');
            });
          });
        } catch (error) {
          console.error(error);
          return res.redirect('/login?error=google');
        }
      }
    );
  }

  app.get('/login', function(req, res) {
    if (deps.currentAccount(req)) {
      const next = typeof req.query.next === 'string' ? req.query.next : '';
      return res.redirect(/^\/(?![\/\\])/.test(next) ? next : '/');
    }
    res.locals.pageTitle = 'Sign in';
    res.locals.googleSignIn = googleConfigured();
    res.locals.emailAuth = emailAuthEnabled();
    res.locals.loginError = typeof req.query.error === 'string' ? req.query.error : '';
    res.render('pages/login');
  });

  app.get('/account-request', function(req, res) {
    if (!emailAuthEnabled()) {
      return res.redirect('/login');
    }
    res.locals.pageTitle = 'Request an account';
    res.render('pages/account-request');
  });

  app.post('/login-codes', async function(req, res) {
    if (!emailAuthEnabled()) {
      return res.status(503).json({ error: 'Email sign-in is not available' });
    }
    const email = accounts.normalEmail(req.body.email);
    if (!email) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }
    try {
      const result = await accounts.requestCode(dbo, email);
      return res.status(202).json(result);
    } catch (error) {
      if (error.code === 'NO_MAIL') {
        return res.status(503).json({ error: 'Email is not configured' });
      }
      console.error(error);
      return res.status(500).json({ error: 'The code could not be sent' });
    }
  });

  app.post('/sessions', async function(req, res) {
    const email = accounts.normalEmail(req.body.email);
    const code = typeof req.body.code === 'string' ? req.body.code.trim() : '';
    if (!email || !/^\d{6}$/.test(code)) {
      return res.status(401).json({ error: 'That code is not valid' });
    }
    let account;
    try {
      account = await accounts.checkCode(dbo, email, code);
    } catch (error) {
      if (error.code === 'TENANT_EXPIRED') {
        return res.status(403).json({ error: error.message });
      }
      throw error;
    }
    if (!account) {
      return res.status(401).json({ error: 'That code is not valid' });
    }
    req.session.regenerate(function(err) {
      if (err) {
        return res.status(500).json({ error: 'Could not start the session' });
      }
      req.session.account = accounts.sessionAccount(account);
      req.session.csrfToken = csrf.createToken();
      req.session.save(function(saveErr) {
        if (saveErr) {
          return res.status(500).json({ error: 'Could not start the session' });
        }
        return res.status(201).json({ type: account.type });
      });
    });
  });

  app.delete('/sessions', function(req, res) {
    req.session.destroy(function() {
      res.status(204).send();
    });
  });

  app.post('/account-requests', async function(req, res) {
    if (!emailAuthEnabled()) {
      return res.status(503).json({ error: 'Account requests are not available without email' });
    }
    const email = accounts.normalEmail(req.body.email);
    const requestedType = req.body.requestedType === 'teacher' ? 'teacher' : 'selfpaced';
    const note = typeof req.body.note === 'string' ? req.body.note.slice(0, 500) : '';
    if (!email) {
      return res.status(400).json({ error: 'Enter a valid email address' });
    }
    if (req.body.requestedType !== 'teacher' && req.body.requestedType !== 'selfpaced') {
      return res.status(400).json({ error: 'Choose teacher or self-paced' });
    }
    await accounts.requestAccount(dbo, email, requestedType, note);
    return res.status(202).json({
      message: 'If this email is new, an admin will review the request. You can sign in once it is approved.'
    });
  });

  app.get('/account-requests', adminOnly, async function(req, res) {
    if (!deps.wantsJson(req)) {
      return res.redirect('/tenants');
    }
    // Unassigned only — tenant-scoped requests live under /tenants/:id/requests
    const pending = await dbo.getDb().collection('accounts').find({
      status: 'pending',
      $and: [
        { $or: [{ schoolId: { $exists: false } }, { schoolId: null }, { schoolId: '' }] },
        { $or: [{ tenantId: { $exists: false } }, { tenantId: null }, { tenantId: '' }] }
      ]
    }).sort({ createdAt: 1 }).toArray();
    res.json(pending.map(accounts.publicAccount));
  });

  app.get('/accounts', adminOnly, function(req, res) {
    return res.redirect('/tenants');
  });
}

module.exports = { register: register };
