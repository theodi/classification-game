//Loads the config fomr config.env to process.env (turn off prior to deployment)
require("dotenv").config({ path: "./config.env" });
// index.js

/*  EXPRESS */

const express = require('express');
const app = express();
const session = require('express-session');
const fs = require('fs');
const http = require('http');
const https = require('https');
const dbo = require("./db/conn");
const cors = require('cors');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
var ObjectId = require('mongodb').ObjectID;
const accounts = require('./lib/accounts');
const tenants = require('./lib/tenants');
const groups = require('./lib/groups');
const results = require('./lib/results');
const sessionRules = require('./lib/sessions');
const csrf = require('./lib/csrf');
const access = require('./routes/access');
const tenantRoutes = require('./routes/tenants');

app.set('trust proxy', 1);
app.use(cors());


if (process.env.SSLKEY) {
  var privateKey  = fs.readFileSync(process.env.SSLKEY, 'utf8');
  var certificate = fs.readFileSync(process.env.SSLCERT, 'utf8');
  var credentials = {key: privateKey, cert: certificate};
}

app.set('view engine', 'ejs');

app.use(session({
  resave: false,
  saveUninitialized: false,
  secret: process.env.SESSION_SECRET || 'development-only-secret',
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  }
}));

app.use(csrf.ensureCsrfToken);
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(csrf.requireCsrfToken);

function currentAccount(req) {
  return req.session && req.session.account;
}

function isTeacher(req) {
  const account = currentAccount(req);
  return account && (account.type === 'teacher' || account.type === 'admin');
}

function wantsJson(req) {
  const accept = (req.headers.accept || '').split(',')[0];
  return accept === 'application/json';
}

app.use(function(req, res, next) {
  res.locals.user = currentAccount(req) || null;
  res.locals.pageLink = req.path;
  next();
});

app.use(express.static(__dirname + '/public'));

function ensureAuthenticated(req, res, next) {
  if (currentAccount(req)) {
    return next();
  }
  return unauthorised(res);
}

function unauthorised(res) {
  res.locals.pageTitle = "401 Unauthorised";
  return res.status(401).render("errors/401");
}

function organisationExpired(res) {
  res.locals.pageTitle = 'Organisation access expired';
  return res.status(403).render('pages/tenant/expired');
}

async function loadUsableTenant(account, tenantId) {
  if (!tenantId) {
    return null;
  }
  const tenant = await tenants.findById(dbo, tenantId);
  if (!tenant || !tenants.canUseTenant(account, tenant)) {
    return null;
  }
  return tenant;
}

function buildGameApi(options) {
  const tenantId = String(options.leaderboardId || options.schoolId || options.tenantId || '');
  const sessionId = String(options.sessionId || '');
  const selfpaced = !sessionId || sessionId === 'selfpaced' || !tenantId;
  const manageSession = selfpaced
    ? '/tenants'
    : '/tenants/' + tenantId + '/sessions/' + sessionId;
  return {
    tenantId: tenantId,
    sessionId: sessionId === 'selfpaced' ? '' : sessionId,
    sessionResults: selfpaced ? '' : '/tenants/' + tenantId + '/sessions/' + sessionId + '/results',
    organisationResults: selfpaced ? '' : '/tenants/' + tenantId + '/results',
    publicResults: selfpaced ? '' : '/public/results?tenantId=' + encodeURIComponent(tenantId),
    sessionMeta: selfpaced ? '' : '/tenants/' + tenantId + '/sessions/' + sessionId,
    manageSession: manageSession,
    postResult: '/result',
    newGroupEntry: selfpaced ? '' : '/game/' + sessionId + '?entry=1&resetEval=1'
  };
}

function gameView(options) {
  const leaderboardId = options.leaderboardId || options.schoolId || options.tenantId || '';
  return {
    session: options.sessionId,
    leaderboardId: leaderboardId,
    tenantId: leaderboardId,
    set: options.set || 1,
    evalSetId: options.evalSetId || '',
    resultId: options.resultId || '',
    isTutor: !!options.isTutor,
    requireEvaluationPin: !!options.requireEvaluationPin,
    entryMode: !!options.entryMode,
    replayOnly: !!options.replayOnly,
    teamName: options.teamName || '',
    sessionName: options.sessionName ? String(options.sessionName) : '',
    gameApi: buildGameApi({
      sessionId: options.sessionId,
      leaderboardId: leaderboardId,
      tenantId: leaderboardId
    })
  };
}

function renderGame(req, res, data, options) {
  options = options || {};
  const entryMode = !!options.entryMode;
  const isTutor = !!options.isTutor;
  const tenantId = tenants.sessionTenantId(data) || tenants.sessionTenantId(data);
  res.render('pages/game', gameView({
    sessionId: data._id,
    leaderboardId: tenantId,
    tenantId: tenantId,
    evalSetId: data.evalSetId || '',
    set: options.set || data.chosenSet || 1,
    isTutor: isTutor,
    requireEvaluationPin: false,
    entryMode: entryMode,
    teamName: options.teamName || '',
    sessionName: data.name || ''
  }));
}

/**
 * Decide whether this request may load or submit to a session (open window, or a signed-in
 * member of the owning organisation). Returns { tenant, access }.
 */
async function sessionAccessFor(req, sessionDoc) {
  const tenantId = tenants.sessionTenantId(sessionDoc);
  const tenant = tenantId ? await tenants.findById(dbo, tenantId) : null;
  const access = sessionRules.canAccessSession({
    session: sessionDoc,
    tenant: tenant,
    account: currentAccount(req)
  });
  return { tenant: tenant, access: access };
}

function sessionAccessDenied(req, res, sessionDoc, access) {
  if (access.reason === 'tenant_expired') {
    return wantsJson(req)
      ? res.status(403).json({ error: access.message })
      : organisationExpired(res);
  }
  if (wantsJson(req)) {
    return res.status(access.status || 403).json({ error: access.message });
  }
  if (access.reason === 'login_required') {
    return res.redirect('/login?next=' + encodeURIComponent('/game/' + sessionDoc._id));
  }
  res.locals.pageTitle = 'Session unavailable';
  return res.status(access.status || 403).render('pages/session/closed', {
    reason: access.reason,
    returnTo: '/game/' + sessionDoc._id,
    message: access.message,
    sessionName: sessionDoc.name || '',
    startTime: sessionDoc.startTime || null,
    endTime: sessionDoc.endTime || null
  });
}

app.get('/', async function(req, res) {
  const account = currentAccount(req);
  if (!account) {
    return res.redirect('/login');
  }
  if (account.type === 'admin') {
    return res.redirect('/tenants');
  }
  if (account.type === 'teacher') {
    const tenantId = tenants.accountTenantId(account);
    if (tenantId) {
      const tenant = await tenants.findById(dbo, tenantId);
      if (!tenant || tenants.isExpired(tenant)) {
        return organisationExpired(res);
      }
      return res.redirect('/tenants/' + tenantId);
    }
    return res.redirect('/tenants');
  }
  const tenantId = tenants.accountTenantId(account);
  if (tenantId) {
    const tenant = await tenants.findById(dbo, tenantId);
    if (!tenant || tenants.isExpired(tenant)) {
      return organisationExpired(res);
    }
  }
  return res.redirect('/play');
});

access.register(app, { dbo: dbo, ObjectId: ObjectId, currentAccount: currentAccount, wantsJson: wantsJson });
tenantRoutes.register(app, { dbo: dbo, ObjectId: ObjectId, currentAccount: currentAccount, wantsJson: wantsJson });

app.use('/private', ensureAuthenticated);
app.use('/private', express.static(__dirname + '/private'));

/**
 * Methods to allow users to play the game
 *
 */

app.get('/play', async function(req, res) {
  const account = currentAccount(req);
  if (!account) {
    return res.redirect('/login');
  }
  if (tenants.accountTenantId(account) && account.type !== 'admin') {
    const tenant = await tenants.findById(dbo, tenants.accountTenantId(account));
    if (!tenant || tenants.isExpired(tenant)) {
      return organisationExpired(res);
    }
  }
  res.render('pages/game', gameView({
    sessionId: 'selfpaced',
    leaderboardId: '',
    evalSetId: '',
    isTutor: false,
    entryMode: false,
    replayOnly: false
  }));
});

app.get('/game/:id', async function(req, res) {
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(404).render('errors/404');
  }
  const entryMode = req.query.entry === '1';
  if (entryMode && !isTeacher(req)) {
    return res.redirect('/login');
  }
  try {
    const data = await dbo.getDb().collection('Sessions').findOne({ _id: new ObjectId(req.params.id) });
    if (!data) {
      return res.status(404).render('errors/404');
    }
    const gate = await sessionAccessFor(req, data);
    if (!gate.access.ok) {
      return sessionAccessDenied(req, res, data, gate.access);
    }
    const tenant = gate.tenant;
    if (entryMode) {
      const account = currentAccount(req);
      if (!tenants.canUseTenant(account, tenant)) {
        return unauthorised(res);
      }
    }
    return renderGame(req, res, data, {
      entryMode: entryMode,
      isTutor: isTeacher(req),
      teamName: req.query.team || ''
    });
  } catch (error) {
    console.error(error);
    return res.status(500).send('Could not load game');
  }
});

app.get('/game/:id/result', async function(req, res) {
  if (!isTeacher(req)) {
    return res.status(401).json({ error: 'Sign in as a teacher required' });
  }
  const playerName = req.query.userId;
  if (!req.query.userId) {
    res.locals.pageTitle = '400 Bad request';
    return res.status(400).render('errors/400');
  }
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(404).json({ error: 'Not found' });
  }
  const sessionDoc = await dbo.getDb().collection('Sessions').findOne({ _id: new ObjectId(req.params.id) });
  if (!sessionDoc) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const tenant = await loadUsableTenant(currentAccount(req), tenants.sessionTenantId(sessionDoc));
  if (!tenant) {
    return res.status(403).json({ error: tenants.EXPIRED_MESSAGE });
  }
  const data = await dbo.getDb().collection('Results').findOne({
    sessionId: req.params.id,
    attempt: 1,
    playerName: playerName
  });
  return res.json(data);
});

app.get('/browse', function(req, res) {
  res.render('pages/browse', { embed: req.query.embed === '1' || req.query.embed === 'true' });
});


/* Legacy leaderboard URLs → tenants */
app.get('/leaderboards', function(req, res) {
  return res.redirect('/tenants');
});
app.get('/leaderboard/create', function(req, res) {
  return res.redirect('/tenants/new');
});
app.get('/leaderboard/all/results', function(req, res) {
  const account = currentAccount(req);
  if (account && tenants.accountTenantId(account)) {
    return res.redirect(307, '/public/results?tenantId=' + encodeURIComponent(tenants.accountTenantId(account)));
  }
  return res.status(404).json({ error: 'No organisation context' });
});
app.get('/leaderboard/:id/results', function(req, res) {
  return res.redirect(307, '/tenants/' + req.params.id + '/results');
});
app.get('/leaderboard/:id/:sessionId/results', function(req, res) {
  return res.redirect(307, '/tenants/' + req.params.id + '/sessions/' + req.params.sessionId + '/results');
});
app.get('/leaderboard/:id/sessions', function(req, res) {
  return res.redirect('/tenants/' + req.params.id + '/sessions');
});
app.get('/leaderboard/:id/session/create', function(req, res) {
  return res.redirect('/tenants/' + req.params.id + '/sessions/new');
});
app.get('/leaderboard/:id/:sessionId/board', function(req, res) {
  return res.redirect('/tenants/' + req.params.id + '/sessions/' + req.params.sessionId + '/board');
});
app.get('/leaderboard/:id/:sessionId/edit', function(req, res) {
  return res.redirect('/tenants/' + req.params.id + '/sessions/' + req.params.sessionId + '/edit');
});
app.get('/leaderboard/:id/:sessionId', function(req, res) {
  return res.redirect('/tenants/' + req.params.id + '/sessions/' + req.params.sessionId);
});
app.get('/leaderboard/:id/edit', function(req, res) {
  return res.redirect('/tenants/' + req.params.id + '/edit');
});
app.get('/leaderboard/:id', function(req, res) {
  return res.redirect('/tenants/' + req.params.id);
});

app.get('/result/:resultId', function(req, res) {
  if (!isTeacher(req)) {
    res.locals.pageTitle ="401 Unauthorised";
    return res.status(401).render("errors/401");
  } else {
    var dbConnect = dbo.getDb();
    dbConnect
      .collection('Results')
      .findOne({"id" : req.params.resultId}, function(err,data) {
        res.set('Content-Type', 'application/json');
        res.send(JSON.stringify(data, null, 4));
      });
  }
});

app.get('/result/:resultId/tree', function(req, res) {
  if (!isTeacher(req)) {
    res.locals.pageTitle ="401 Unauthorised";
    return res.status(401).render("errors/401");
  } else {
    var dbConnect = dbo.getDb();
    dbConnect
      .collection('Results')
      .findOne({"id" : req.params.resultId}, function(err,data) {
        if (!data) {
          res.locals.pageTitle = "404 Not Found";
          return res.status(404).render("errors/404");
        }
        function renderReplay(lbdata) {
          var tenantId = lbdata
            ? (tenants.sessionTenantId(lbdata) || tenants.sessionTenantId(lbdata))
            : '';
          res.render('pages/game', gameView({
            sessionId: data.sessionId,
            leaderboardId: tenantId,
            tenantId: tenantId,
            evalSetId: data.evalSetId || (lbdata && lbdata.evalSetId) || '',
            resultId: req.params.resultId,
            isTutor: true,
            requireEvaluationPin: false,
            entryMode: false,
            replayOnly: true,
            teamName: data.playerName || '',
            sessionName: (lbdata && lbdata.name) || ''
          }));
        }
        if (!data.sessionId || !ObjectId.isValid(data.sessionId)) {
          return renderReplay(null);
        }
        dbConnect
          .collection('Sessions')
          .findOne({"_id": new ObjectId(data.sessionId)}, function(err, lbdata) {
            renderReplay(lbdata);
          });
      });
  }
});

app.get('/evaluationPin', function(req, res) {
  if (!isTeacher(req)) {
    res.locals.pageTitle ="401 Unauthorised";
    return res.status(401).render("errors/401");
  } else {
    res.locals.pageTitle ="Evaluation pin";
    res.render('pages/pin', {})
  }
});


// Anonymous players: per-IP cap, sized for a classroom of teams sharing one
// school/NAT address (each team may submit several attempts). Signed-in
// teachers/users: higher per-account cap.
const resultSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: function(req) {
    return currentAccount(req) ? 120 : 90;
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many results submitted. Please try again later.',
  keyGenerator: function(req) {
    const account = currentAccount(req);
    if (account && account.id) {
      return 'acct:' + String(account.id);
    }
    return ipKeyGenerator(req.ip);
  }
});

app.post('/result', resultSubmitLimiter, async function(req, res) {
  const account = currentAccount(req);
  let result;
  try {
    result = results.normalizeResultPayload(req.body || {});
  } catch (error) {
    return res.status(400).send(error && error.message ? error.message : 'Result not accepted');
  }
  const selfPaced = result.sessionId === 'selfpaced';
  if (selfPaced) {
    if (!account) {
      return res.status(401).send("Sign in required");
    }
    if (tenants.accountTenantId(account) && account.type !== 'admin') {
      const tenant = await tenants.findById(dbo, tenants.accountTenantId(account));
      if (!tenant || tenants.isExpired(tenant)) {
        return res.status(403).send(tenants.EXPIRED_MESSAGE);
      }
    }
  } else {
    if (!ObjectId.isValid(String(result.sessionId || ''))) {
      return res.status(403).send("Result not accepted");
    }
    const sessionDoc = await dbo.getDb().collection('Sessions').findOne({ _id: new ObjectId(result.sessionId) });
    if (!sessionDoc) {
      return res.status(403).send("Result not accepted");
    }
    const gate = await sessionAccessFor(req, sessionDoc);
    if (!gate.access.ok) {
      return res.status(gate.access.status || 403).send(gate.access.message);
    }
  }
  result.accountId = account ? String(account.id) : null;
  var dbConnect = dbo.getDb();
  dbConnect
    .collection('Results')
    .updateOne({"id": result.id}, { $set: result }, { upsert: true },
    function(err) {
      if (err) {
        return res.status(500).send("Result not accepted");
      }
      return res.status(201).json({ ok: true });
    });
});

app.get('/profile', async function(req, res) {
  const account = currentAccount(req);
  if (!account) {
    return res.redirect('/login');
  }
  if (account.type === 'teacher') {
    const tenantId = tenants.accountTenantId(account);
    if (tenantId) {
      return res.redirect('/tenants/' + tenantId + '/details');
    }
  }
  res.locals.pageTitle = 'Profile';
  res.locals.tenant = null;
  if (tenants.accountTenantId(account)) {
    const tenant = await tenants.findById(dbo, tenants.accountTenantId(account));
    res.locals.tenant = tenant ? tenants.publicTenant(tenant) : null;
  }
  res.render('pages/profile');
});

app.get('*', function(req, res) {
  res.locals.pageTitle = '404 Not Found';
  return res.status(404).render('errors/404');
});

dbo.connectToServer(function(err) {
  if (err) {
    console.error(err);
    process.exit();
  }

  Promise.all([
    tenants.ensureIndexes(dbo),
    groups.ensureIndexes(dbo)
  ]).catch(function(error) {
    console.error(error);
  });
  accounts.ensureAdmin(dbo).catch(function(error) {
    console.error(error);
  });
  accounts.expireOldResults(dbo).catch(function(error) {
    console.error(error);
  });

  const port = process.env.PORT || 80;
  var httpServer = http.createServer(app);
  httpServer.listen(port, function() {
    console.log('Server is running on port: ' + port);
  });
  if (process.env.SSLKEY) {
    const securePort = process.env.SECUREPORT || 443;
    var httpsServer = https.createServer(credentials, app);
    httpsServer.listen(securePort, function() {
      console.log('Server is running on port: ' + securePort);
    });
  }
});
