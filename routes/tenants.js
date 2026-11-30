/**
 * Unified multi-tenant route surface.
 *
 * Canonical paths:
 *   /tenants
 *   /tenants/:id
 *   /tenants/:id/members
 *   /tenants/:id/groups
 *   /tenants/:id/groups/:groupId
 *   /tenants/:id/sessions
 *   /tenants/:id/sessions/:sessionId
 *   /tenants/:id/results
 *   /groups/:groupId/results
 *
 * Browser HTML still uses the existing school/session views via redirect
 * so the management UI stays stable while the API unifies.
 */
const accounts = require('../lib/accounts');
const tenants = require('../lib/tenants');
const groups = require('../lib/groups');
const schools = require('../lib/schools');
const mail = require('../lib/mail');

const EVAL_SET_IDS = Array.from({ length: 20 }, function(_, index) {
  return 'E' + String(index + 1).padStart(2, '0');
});

function register(app, deps) {
  const dbo = deps.dbo;
  const ObjectId = deps.ObjectId;

  function wantsJson(req) {
    return deps.wantsJson(req);
  }

  function currentAccount(req) {
    return deps.currentAccount(req);
  }

  function requireManager(req, res, next) {
    const account = currentAccount(req);
    if (tenants.isTenantManager(account)) {
      return next();
    }
    if (wantsJson(req)) {
      return res.status(401).json({ error: 'Sign in as a teacher or admin required' });
    }
    if (!account) {
      return res.redirect('/login');
    }
    res.locals.pageTitle = '401 Unauthorised';
    return res.status(401).render('errors/401');
  }

  function requireAdmin(req, res, next) {
    const account = currentAccount(req);
    if (tenants.isPlatformAdmin(account)) {
      return next();
    }
    if (wantsJson(req)) {
      return res.status(401).json({ error: 'An admin sign-in is required' });
    }
    if (!account) {
      return res.redirect('/login');
    }
    res.locals.pageTitle = '401 Unauthorised';
    return res.status(401).render('errors/401');
  }

  function expiredResponse(req, res) {
    if (wantsJson(req)) {
      return res.status(403).json({ error: tenants.EXPIRED_MESSAGE });
    }
    res.locals.pageTitle = 'Access expired';
    return res.status(403).render('pages/school/expired');
  }

  async function loadTenantAccess(req, res, next) {
    try {
      const tenant = await tenants.findById(dbo, req.params.id);
      if (!tenant) {
        if (wantsJson(req)) {
          return res.status(404).json({ error: 'Tenant not found' });
        }
        res.locals.pageTitle = '404 Not Found';
        return res.status(404).render('errors/404');
      }
      const account = currentAccount(req);
      if (!tenants.canAccessTenant(account, String(tenant._id))) {
        if (wantsJson(req)) {
          return res.status(403).json({ error: 'You cannot access this tenant' });
        }
        res.locals.pageTitle = '401 Unauthorised';
        return res.status(401).render('errors/401');
      }
      if (!tenants.canUseTenant(account, tenant)) {
        return expiredResponse(req, res);
      }
      req.tenant = tenant;
      req.school = tenant; // school views still expect req.school during transition
      res.locals.tenantId = String(tenant._id);
      res.locals.schoolId = String(tenant._id);
      res.locals.schoolName = tenant.name;
      res.locals.tenantName = tenant.name;
      res.locals.schoolExpired = tenants.isExpired(tenant);
      return next();
    } catch (error) {
      console.error(error);
      if (wantsJson(req)) {
        return res.status(500).json({ error: 'Could not load tenant' });
      }
      return res.status(500).send('Could not load tenant');
    }
  }

  function sessionBelongsToTenant(session, tenantId) {
    return tenants.sessionTenantId(session) === String(tenantId);
  }

  // --- Tenants ---

  app.get('/tenants', requireManager, async function(req, res) {
    if (!wantsJson(req)) {
      return res.redirect('/schools');
    }
    return res.json(await tenants.listTenantsWithStats(dbo, currentAccount(req)));
  });

  app.get('/tenants/new', requireAdmin, function(req, res) {
    return res.redirect('/schools/new');
  });

  app.post('/tenants', requireAdmin, async function(req, res) {
    try {
      const tenant = await tenants.createTenant(dbo, {
        name: req.body.name,
        domain: req.body.domain,
        expiresAt: req.body.expiresAt,
        createdBy: currentAccount(req).id
      });
      if (wantsJson(req)) {
        return res.status(201).json(tenants.publicTenant(tenant));
      }
      return res.redirect('/schools/' + tenant._id);
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not create tenant' });
    }
  });

  app.get('/tenants/:id', requireManager, loadTenantAccess, async function(req, res) {
    if (wantsJson(req)) {
      return res.json(tenants.publicTenant(req.tenant));
    }
    return res.redirect('/schools/' + req.params.id);
  });

  app.patch('/tenants/:id', requireAdmin, loadTenantAccess, async function(req, res) {
    try {
      const tenant = await tenants.updateTenant(dbo, req.params.id, {
        name: req.body.name,
        domain: req.body.domain,
        expiresAt: req.body.expiresAt
      });
      if (!tenant) {
        return res.status(404).json({ error: 'Tenant not found' });
      }
      return res.json(tenants.publicTenant(tenant));
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not update tenant' });
    }
  });

  app.delete('/tenants/:id', requireAdmin, loadTenantAccess, async function(req, res) {
    try {
      await tenants.deleteTenant(dbo, req.params.id);
      if (wantsJson(req)) {
        return res.status(204).send();
      }
      return res.redirect('/schools');
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : 500;
      return res.status(status).json({ error: error.message || 'Could not delete tenant' });
    }
  });

  // --- Members (teachers) ---

  app.get('/tenants/:id/members', requireManager, loadTenantAccess, async function(req, res) {
    const rows = await tenants.listMembers(dbo, req.params.id);
    if (wantsJson(req)) {
      return res.json(rows.map(accounts.publicAccount));
    }
    return res.redirect('/schools/' + req.params.id);
  });

  app.post('/tenants/:id/members', requireManager, loadTenantAccess, async function(req, res) {
    if (!tenants.canManageMembers(currentAccount(req), req.params.id)) {
      return res.status(403).json({ error: 'You cannot add members to this tenant' });
    }
    try {
      const member = await tenants.addMember(dbo, req.tenant, req.body.email, currentAccount(req).email);
      if (wantsJson(req)) {
        return res.status(201).json(accounts.publicAccount(member));
      }
      return res.redirect('/schools/' + req.params.id);
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not add member' });
    }
  });

  app.delete('/tenants/:id/members/:accountId', requireManager, loadTenantAccess, async function(req, res) {
    if (!tenants.canManageMembers(currentAccount(req), req.params.id)) {
      return res.status(403).json({ error: 'You cannot remove members from this tenant' });
    }
    const removed = await tenants.removeMember(dbo, req.params.id, req.params.accountId);
    if (!removed) {
      return res.status(404).json({ error: 'Member not found' });
    }
    if (wantsJson(req)) {
      return res.status(204).send();
    }
    return res.redirect('/schools/' + req.params.id);
  });

  // --- Groups ---

  app.get('/tenants/:id/groups', requireManager, loadTenantAccess, async function(req, res) {
    const rows = await groups.listForTenant(dbo, req.params.id);
    if (wantsJson(req)) {
      return res.json(rows.map(groups.publicGroup));
    }
    return res.redirect('/schools/' + req.params.id);
  });

  app.post('/tenants/:id/groups', requireManager, loadTenantAccess, async function(req, res) {
    try {
      const group = await groups.createGroup(dbo, {
        tenantId: req.params.id,
        name: req.body.name,
        createdBy: currentAccount(req).id
      });
      if (wantsJson(req)) {
        return res.status(201).json(groups.publicGroup(group));
      }
      return res.redirect('/schools/' + req.params.id);
    } catch (error) {
      const status = error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not create group' });
    }
  });

  app.get('/tenants/:id/groups/:groupId', requireManager, loadTenantAccess, async function(req, res) {
    const group = await groups.findById(dbo, req.params.groupId);
    if (!group || String(group.tenantId) !== String(req.params.id)) {
      return res.status(404).json({ error: 'Group not found' });
    }
    if (wantsJson(req)) {
      return res.json(groups.publicGroup(group));
    }
    return res.redirect('/schools/' + req.params.id);
  });

  app.patch('/tenants/:id/groups/:groupId', requireManager, loadTenantAccess, async function(req, res) {
    const existing = await groups.findById(dbo, req.params.groupId);
    if (!existing || String(existing.tenantId) !== String(req.params.id)) {
      return res.status(404).json({ error: 'Group not found' });
    }
    try {
      const group = await groups.updateGroup(dbo, req.params.groupId, { name: req.body.name });
      return res.json(groups.publicGroup(group));
    } catch (error) {
      const status = error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not update group' });
    }
  });

  app.delete('/tenants/:id/groups/:groupId', requireManager, loadTenantAccess, async function(req, res) {
    const existing = await groups.findById(dbo, req.params.groupId);
    if (!existing || String(existing.tenantId) !== String(req.params.id)) {
      return res.status(404).json({ error: 'Group not found' });
    }
    try {
      await groups.deleteGroup(dbo, req.params.groupId);
      if (wantsJson(req)) {
        return res.status(204).send();
      }
      return res.redirect('/schools/' + req.params.id);
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : 500;
      return res.status(status).json({ error: error.message || 'Could not delete group' });
    }
  });

  app.get('/tenants/:id/groups/:groupId/results', requireManager, loadTenantAccess, async function(req, res) {
    const group = await groups.findById(dbo, req.params.groupId);
    if (!group || String(group.tenantId) !== String(req.params.id)) {
      return res.status(404).json({ error: 'Group not found' });
    }
    const sessionIds = await groups.listSessionIdsForGroup(dbo, req.params.groupId);
    const output = await dbo.getDb().collection('Results').find({
      sessionId: { $in: sessionIds }
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  app.get('/groups/:groupId/results', requireManager, async function(req, res) {
    const group = await groups.findById(dbo, req.params.groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found' });
    }
    const account = currentAccount(req);
    if (!tenants.canAccessTenant(account, String(group.tenantId))) {
      return res.status(403).json({ error: 'You cannot access this group' });
    }
    const sessionIds = await groups.listSessionIdsForGroup(dbo, req.params.groupId);
    const output = await dbo.getDb().collection('Results').find({
      sessionId: { $in: sessionIds }
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  // --- Sessions ---

  app.get('/tenants/:id/sessions', requireManager, loadTenantAccess, async function(req, res) {
    if (!wantsJson(req)) {
      return res.redirect('/schools/' + req.params.id);
    }
    const rows = await dbo.getDb().collection('Sessions').find({
      $or: [
        { tenantId: String(req.params.id) },
        { schoolId: String(req.params.id) },
        { leaderboardId: String(req.params.id) }
      ]
    }).sort({ createdAt: -1, name: 1 }).toArray();
    return res.json(rows);
  });

  app.post('/tenants/:id/sessions', requireManager, loadTenantAccess, async function(req, res) {
    try {
      const evalSetId = await accounts.nextEvalSetId(dbo, EVAL_SET_IDS);
      const tenantId = String(req.params.id);
      const groupId = req.body.groupId ? String(req.body.groupId).trim() : '';
      if (groupId) {
        const group = await groups.findById(dbo, groupId);
        if (!group || String(group.tenantId) !== tenantId) {
          return res.status(400).json({ error: 'groupId must belong to this tenant' });
        }
      }
      const data = {
        name: String(req.body.name || '').trim().slice(0, 200),
        tenantId: tenantId,
        schoolId: tenantId,
        leaderboardId: tenantId,
        hidePublic: req.body.hidePublic === 'on' ? 'on' : 'off',
        evalSetId: evalSetId,
        packId: req.body.packId || 'group1',
        createdBy: currentAccount(req).id,
        createdAt: new Date()
      };
      if (groupId) {
        data.groupId = groupId;
      }
      if (!data.name) {
        return res.status(400).json({ error: 'Enter a session name' });
      }
      const result = await dbo.getDb().collection('Sessions').insertOne(data);
      data._id = result.insertedId;
      if (wantsJson(req)) {
        return res.status(201).json(data);
      }
      return res.redirect('/schools/' + tenantId);
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: 'Could not create session' });
    }
  });

  app.get('/tenants/:id/sessions/:sessionId', requireManager, loadTenantAccess, async function(req, res) {
    if (!ObjectId.isValid(req.params.sessionId)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const session = await dbo.getDb().collection('Sessions').findOne({
      _id: new ObjectId(req.params.sessionId)
    });
    if (!session || !sessionBelongsToTenant(session, req.params.id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    if (wantsJson(req)) {
      return res.json(session);
    }
    return res.redirect('/schools/' + req.params.id + '/sessions/' + req.params.sessionId);
  });

  app.get('/tenants/:id/sessions/:sessionId/results', requireManager, loadTenantAccess, async function(req, res) {
    if (!wantsJson(req)) {
      return res.redirect('/schools/' + req.params.id + '/sessions/' + req.params.sessionId);
    }
    const session = await dbo.getDb().collection('Sessions').findOne({
      _id: new ObjectId(req.params.sessionId)
    });
    if (!session || !sessionBelongsToTenant(session, req.params.id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const output = await dbo.getDb().collection('Results').find({
      sessionId: String(req.params.sessionId)
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  app.get('/sessions/:sessionId/results', requireManager, async function(req, res) {
    if (!ObjectId.isValid(req.params.sessionId)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const session = await dbo.getDb().collection('Sessions').findOne({
      _id: new ObjectId(req.params.sessionId)
    });
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const tenantId = tenants.sessionTenantId(session);
    const account = currentAccount(req);
    if (!tenants.canAccessTenant(account, tenantId)) {
      return res.status(403).json({ error: 'You cannot access this session' });
    }
    const output = await dbo.getDb().collection('Results').find({
      sessionId: String(req.params.sessionId)
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  app.get('/tenants/:id/results', requireManager, loadTenantAccess, async function(req, res) {
    if (!wantsJson(req)) {
      return res.redirect('/schools/' + req.params.id + '/results');
    }
    const sessionDocs = await dbo.getDb().collection('Sessions').find({
      $or: [
        { tenantId: String(req.params.id) },
        { schoolId: String(req.params.id) },
        { leaderboardId: String(req.params.id) }
      ]
    }).toArray();
    const sessionIds = sessionDocs.map(function(row) { return String(row._id); });
    const output = await dbo.getDb().collection('Results').find({
      sessionId: { $in: sessionIds }
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  app.get('/public/results', requireManager, async function(req, res) {
    const account = currentAccount(req);
    let tenantId = tenants.accountTenantId(account);
    if (tenants.isPlatformAdmin(account) && req.query.tenantId) {
      tenantId = String(req.query.tenantId);
    }
    if (!tenantId) {
      return res.status(400).json({ error: 'tenantId required' });
    }
    if (!tenants.canAccessTenant(account, tenantId)) {
      return res.status(403).json({ error: 'You cannot access this tenant' });
    }
    const sessionDocs = await dbo.getDb().collection('Sessions').find({
      hidePublic: 'off',
      $or: [
        { tenantId: tenantId },
        { schoolId: tenantId },
        { leaderboardId: tenantId }
      ]
    }).toArray();
    const sessionIds = sessionDocs.map(function(row) { return String(row._id); });
    const output = await dbo.getDb().collection('Results').find({
      sessionId: { $in: sessionIds }
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  app.post('/tenants/:id/sessions/:sessionId/invites', requireManager, loadTenantAccess, async function(req, res) {
    if (!ObjectId.isValid(req.params.sessionId)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const session = await dbo.getDb().collection('Sessions').findOne({
      _id: new ObjectId(req.params.sessionId)
    });
    if (!session || !sessionBelongsToTenant(session, req.params.id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const rawEmails = Array.isArray(req.body.emails)
      ? req.body.emails
      : String(req.body.emails || req.body.email || '').split(/[\s,;]+/);
    const emails = [];
    const seen = {};
    rawEmails.forEach(function(value) {
      const email = accounts.normalEmail(value);
      if (email && !seen[email]) {
        seen[email] = true;
        emails.push(email);
      }
    });
    if (!emails.length) {
      return res.status(400).json({ error: 'Enter at least one valid email address' });
    }
    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('x-forwarded-host') || req.get('host');
    const url = proto + '://' + host + '/game/' + req.params.sessionId;
    try {
      for (let i = 0; i < emails.length; i++) {
        await mail.sendSessionLink(emails[i], {
          sessionName: session.name || 'class session',
          url: url
        });
      }
      const label = emails.length === 1 ? 'Link sent to 1 address' : 'Link sent to ' + emails.length + ' addresses';
      return res.status(202).json({ ok: true, message: label, sent: emails.length });
    } catch (error) {
      if (error.code === 'NO_MAIL') {
        return res.status(503).json({ error: 'Email is not configured' });
      }
      console.error(error);
      return res.status(500).json({ error: 'Could not send the link' });
    }
  });
}

module.exports = {
  register: register,
  EVAL_SET_IDS: EVAL_SET_IDS
};
