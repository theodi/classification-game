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
 * HTML uses organisation/tenant templates under /tenants paths.
 */
const accounts = require('../lib/accounts');
const tenants = require('../lib/tenants');
const groups = require('../lib/groups');
const sessionRules = require('../lib/sessions');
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
    res.locals.pageTitle = 'Organisation access expired';
    return res.status(403).render('pages/tenant/expired');
  }

  async function loadTenantAccess(req, res, next) {
    try {
      const tenant = await tenants.findById(dbo, req.params.id);
      if (!tenant) {
        if (wantsJson(req)) {
          return res.status(404).json({ error: 'Organisation not found' });
        }
        res.locals.pageTitle = '404 Not Found';
        return res.status(404).render('errors/404');
      }
      const account = currentAccount(req);
      if (!tenants.canAccessTenant(account, tenant)) {
        if (wantsJson(req)) {
          return res.status(403).json({ error: 'You cannot access this organisation' });
        }
        res.locals.pageTitle = '401 Unauthorised';
        return res.status(401).render('errors/401');
      }
      if (!tenants.canUseTenant(account, tenant)) {
        return expiredResponse(req, res);
      }
      req.tenant = tenant;
      res.locals.tenantId = String(tenant._id);
      res.locals.tenantName = tenant.name;
      res.locals.organisationExpired = tenants.isExpired(tenant);
      return next();
    } catch (error) {
      console.error(error);
      if (wantsJson(req)) {
        return res.status(500).json({ error: 'Could not load organisation' });
      }
      return res.status(500).send('Could not load organisation');
    }
  }

  function sessionBelongsToTenant(session, tenantId) {
    return tenants.sessionTenantId(session) === String(tenantId);
  }

  /** Session document plus its computed self submission state (not_open, not_started, open_window, ended). */
  function withSessionState(session) {
    return Object.assign({}, session, {
      openSubmission: sessionRules.isOpenSubmission(session),
      state: sessionRules.sessionWindowState(session)
    });
  }

  // --- Tenants ---

  app.get('/tenants', requireManager, async function(req, res) {
    const account = currentAccount(req);
    if (account.type === 'teacher') {
      const tenantId = tenants.accountTenantId(account);
      if (!tenantId) {
        if (wantsJson(req)) {
          return res.status(403).json({ error: 'You are not assigned to an organisation' });
        }
        res.locals.pageTitle = 'No organisation assigned';
        return res.render('pages/tenant/unassigned');
      }
      const tenant = await tenants.findById(dbo, tenantId);
      if (!tenant || tenants.isExpired(tenant)) {
        return expiredResponse(req, res);
      }
      if (!wantsJson(req)) {
        return res.redirect('/tenants/' + tenantId);
      }
    }
    if (wantsJson(req)) {
      return res.json(await tenants.listTenantsWithStats(dbo, account));
    }
    res.locals.pageTitle = 'Organisations';
    return res.render('pages/tenant/list');
  });

  app.get('/tenants/new', requireAdmin, function(req, res) {
    res.locals.pageTitle = 'Create organisation';
    return res.render('pages/tenant/create');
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
      return res.redirect('/tenants/' + tenant._id);
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not create tenant' });
    }
  });

  app.get('/tenants/:id', requireManager, loadTenantAccess, async function(req, res) {
    if (wantsJson(req)) {
      return res.json(tenants.publicTenant(req.tenant));
    }
    res.locals.pageTitle = req.tenant.name;
    res.locals.evalSetIds = EVAL_SET_IDS;
    return res.render('pages/tenant/home');
  });

  app.get('/tenants/:id/users', requireManager, loadTenantAccess, function(req, res) {
    if (wantsJson(req)) {
      return res.redirect(307, '/tenants/' + req.params.id + '/members');
    }
    res.locals.pageTitle = 'Users — ' + req.tenant.name;
    return res.render('pages/tenant/users');
  });

  app.get('/tenants/:id/details', requireManager, loadTenantAccess, function(req, res) {
    if (wantsJson(req)) {
      return res.json(tenants.publicTenant(req.tenant));
    }
    res.locals.pageTitle = 'Organisation — ' + req.tenant.name;
    return res.render('pages/tenant/details');
  });

  app.get('/tenants/:id/edit', requireAdmin, loadTenantAccess, function(req, res) {
    return res.redirect('/tenants/' + req.params.id + '/details');
  });

  app.post('/tenants/:id', requireAdmin, loadTenantAccess, async function(req, res) {
    try {
      const tenant = await tenants.updateTenant(dbo, req.params.id, {
        name: req.body.name,
        domain: req.body.domain,
        expiresAt: req.body.expiresAt
      });
      if (!tenant) {
        return res.status(404).json({ error: 'Organisation not found' });
      }
      if (wantsJson(req)) {
        return res.json(tenants.publicTenant(tenant));
      }
      return res.redirect('/tenants/' + req.params.id);
    } catch (error) {
      const status = error.code === 'FORBIDDEN' ? 403
        : error.code === 'CONFLICT' ? 409
        : error.code === 'BAD_REQUEST' ? 400
        : 500;
      return res.status(status).json({ error: error.message || 'Could not update tenant' });
    }
  });

  app.patch('/tenants/:id', requireAdmin, loadTenantAccess, async function(req, res) {
    try {
      const tenant = await tenants.updateTenant(dbo, req.params.id, {
        name: req.body.name,
        domain: req.body.domain,
        expiresAt: req.body.expiresAt
      });
      if (!tenant) {
        return res.status(404).json({ error: 'Organisation not found' });
      }
      return res.json(tenants.publicTenant(tenant));
    } catch (error) {
      const status = error.code === 'FORBIDDEN' ? 403
        : error.code === 'CONFLICT' ? 409
        : error.code === 'BAD_REQUEST' ? 400
        : 500;
      return res.status(status).json({ error: error.message || 'Could not update tenant' });
    }
  });

  app.delete('/tenants/:id', requireAdmin, loadTenantAccess, async function(req, res) {
    try {
      await tenants.deleteTenant(dbo, req.params.id);
      if (wantsJson(req)) {
        return res.status(204).send();
      }
      return res.redirect('/tenants');
    } catch (error) {
      const status = error.code === 'FORBIDDEN' ? 403
        : error.code === 'CONFLICT' ? 409
        : 500;
      return res.status(status).json({ error: error.message || 'Could not delete tenant' });
    }
  });

  // --- Members (teachers) ---

  app.get('/tenants/:id/members', requireManager, loadTenantAccess, async function(req, res) {
    const rows = await tenants.listMembers(dbo, req.params.id);
    if (wantsJson(req)) {
      return res.json(rows.map(accounts.publicAccount));
    }
    return res.redirect('/tenants/' + req.params.id + '/users');
  });

  app.post('/tenants/:id/members', requireManager, loadTenantAccess, async function(req, res) {
    if (!tenants.canManageMembers(currentAccount(req), req.params.id)) {
      return res.status(403).json({ error: 'You cannot add members to this organisation' });
    }
    try {
      const member = await tenants.addMember(dbo, req.tenant, req.body.email, currentAccount(req).email);
      if (wantsJson(req)) {
        return res.status(201).json(accounts.publicAccount(member));
      }
      return res.redirect('/tenants/' + req.params.id);
    } catch (error) {
      const status = error.code === 'CONFLICT' ? 409 : error.code === 'BAD_REQUEST' ? 400 : 500;
      return res.status(status).json({ error: error.message || 'Could not add member' });
    }
  });

  app.delete('/tenants/:id/members/:accountId', requireManager, loadTenantAccess, async function(req, res) {
    if (!tenants.canManageMembers(currentAccount(req), req.params.id)) {
      return res.status(403).json({ error: 'You cannot remove members from this organisation' });
    }
    const removed = await tenants.removeMember(dbo, req.params.id, req.params.accountId);
    if (!removed) {
      return res.status(404).json({ error: 'Member not found' });
    }
    if (wantsJson(req)) {
      return res.status(204).send();
    }
    return res.redirect('/tenants/' + req.params.id);
  });

  app.patch('/tenants/:id/members/:accountId', requireManager, loadTenantAccess, async function(req, res) {
    if (!tenants.canManageMembers(currentAccount(req), req.params.id)) {
      return res.status(403).json({ error: 'You cannot update members for this organisation' });
    }
    if (!ObjectId.isValid(req.params.accountId)) {
      return res.status(404).json({ error: 'Member not found' });
    }
    const account = await dbo.getDb().collection('accounts').findOne({
      _id: new ObjectId(req.params.accountId)
    });
    const accountTenantId = account ? String(account.tenantId || account.schoolId || '') : '';
    if (!account || accountTenantId !== String(req.params.id) || account.status === 'pending') {
      return res.status(404).json({ error: 'Member not found' });
    }
    if (account.type === 'admin' && !tenants.isPlatformAdmin(currentAccount(req))) {
      return res.status(403).json({ error: 'You cannot change platform admins' });
    }
    const update = {};
    if (req.body.type === 'teacher' || req.body.type === 'selfpaced') {
      update.type = req.body.type;
    }
    if (tenants.isPlatformAdmin(currentAccount(req)) && req.body.type === 'admin') {
      update.type = 'admin';
    }
    if (req.body.status === 'active' || req.body.status === 'disabled') {
      update.status = req.body.status;
    }
    if (!Object.keys(update).length) {
      return res.status(400).json({ error: 'Nothing to change' });
    }
    update.decidedAt = new Date();
    update.decidedBy = currentAccount(req).email;
    await dbo.getDb().collection('accounts').updateOne(
      { _id: account._id },
      { $set: update }
    );
    const updated = await dbo.getDb().collection('accounts').findOne({ _id: account._id });
    return res.json(accounts.publicAccount(updated));
  });

  app.get('/tenants/:id/requests', requireManager, loadTenantAccess, async function(req, res) {
    if (!wantsJson(req)) {
      return res.redirect('/tenants/' + req.params.id + '#users-section');
    }
    const rows = await tenants.listPendingRequests(dbo, req.tenant);
    return res.json(rows.map(accounts.publicAccount));
  });

  app.patch('/tenants/:id/requests/:accountId', requireManager, loadTenantAccess, async function(req, res) {
    if (!tenants.canManageMembers(currentAccount(req), req.params.id)) {
      return res.status(403).json({ error: 'You cannot review requests for this organisation' });
    }
    if (!ObjectId.isValid(req.params.accountId)) {
      return res.status(404).json({ error: 'Request not found' });
    }
    const decision = req.body.decision;
    const type = req.body.type === 'teacher' || req.body.type === 'selfpaced' ? req.body.type : null;
    if (decision !== 'approve' && decision !== 'reject') {
      return res.status(400).json({ error: 'Choose approve or reject' });
    }
    if (decision === 'approve' && !type) {
      return res.status(400).json({ error: 'Choose an account type' });
    }
    const pending = await dbo.getDb().collection('accounts').findOne({
      _id: new ObjectId(req.params.accountId),
      status: 'pending'
    });
    if (!pending) {
      return res.status(404).json({ error: 'Request not found' });
    }
    const pendingRows = await tenants.listPendingRequests(dbo, req.tenant);
    const allowed = pendingRows.some(function(row) {
      return String(row._id) === String(pending._id);
    });
    if (!allowed) {
      return res.status(404).json({ error: 'Request not found' });
    }
    const tenantId = String(req.params.id);
    const update = {
      status: decision === 'approve' ? 'active' : 'disabled',
      decidedAt: new Date(),
      decidedBy: currentAccount(req).email
    };
    if (decision === 'approve') {
      update.type = type;
      update.tenantId = tenantId;
    }
    await dbo.getDb().collection('accounts').updateOne(
      { _id: pending._id },
      { $set: update }
    );
    return res.json({ ok: true });
  });

  // --- Groups ---

  app.get('/tenants/:id/groups', requireManager, loadTenantAccess, async function(req, res) {
    const rows = await groups.listForTenant(dbo, req.params.id);
    if (wantsJson(req)) {
      return res.json(rows.map(groups.publicGroup));
    }
    return res.redirect('/tenants/' + req.params.id);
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
      return res.redirect('/tenants/' + req.params.id);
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
    return res.redirect('/tenants/' + req.params.id);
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
      return res.redirect('/tenants/' + req.params.id);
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
    const tenant = await tenants.findById(dbo, group.tenantId);
    if (!tenant || !tenants.canAccessTenant(account, tenant)) {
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
      res.locals.pageTitle = 'Sessions — ' + req.tenant.name;
      res.locals.id = req.params.id;
      return res.render('pages/tenant/sessions');
    }
    const rows = await dbo.getDb().collection('Sessions').find({
      $or: [
        { tenantId: String(req.params.id) },
        { schoolId: String(req.params.id) },
        { leaderboardId: String(req.params.id) }
      ]
    }).sort({ createdAt: -1, name: 1 }).toArray();
    return res.json(rows.map(withSessionState));
  });

  app.post('/tenants/:id/sessions', requireManager, loadTenantAccess, async function(req, res) {
    try {
      const evalSetId = await accounts.nextEvalSetId(dbo, EVAL_SET_IDS);
      const tenantId = String(req.params.id);
      let groupId = req.body.groupId ? String(req.body.groupId).trim() : '';
      const newGroupName = String(req.body.groupName || '').trim();
      if (groupId === '__new__') {
        groupId = '';
      }
      if (!groupId && newGroupName) {
        const created = await groups.createGroup(dbo, {
          tenantId: tenantId,
          name: newGroupName,
          createdBy: currentAccount(req).id
        });
        groupId = String(created._id);
      } else if (groupId) {
        const group = await groups.findById(dbo, groupId);
        if (!group || String(group.tenantId) !== tenantId) {
          return res.status(400).json({ error: 'groupId must belong to this organisation' });
        }
      }
      let access;
      try {
        access = sessionRules.parseSessionAccess(req.body, { isOdi: tenants.isOdiTenant(req.tenant) });
      } catch (validation) {
        return res.status(validation.statusCode || 400).json({ error: validation.message });
      }
      const data = {
        name: String(req.body.name || '').trim().slice(0, 200),
        tenantId: tenantId,
        leaderboardId: tenantId,
        hidePublic: req.body.hidePublic === 'on' ? 'on' : 'off',
        evalSetId: evalSetId,
        packId: req.body.packId || 'group1',
        openSubmission: access.openSubmission,
        createdBy: currentAccount(req).id,
        createdAt: new Date()
      };
      if (access.openSubmission) {
        data.startTime = access.startTime;
        if (access.endTime) {
          data.endTime = access.endTime;
        }
      }
      if (groupId) {
        data.groupId = groupId;
      }
      if (!data.name) {
        return res.status(400).json({ error: 'Enter a session name' });
      }
      const result = await dbo.getDb().collection('Sessions').insertOne(data);
      data._id = result.insertedId;
      if (wantsJson(req)) {
        return res.status(201).json(withSessionState(data));
      }
      return res.redirect('/tenants/' + tenantId + '/sessions/' + data._id);
    } catch (error) {
      console.error(error);
      return res.status(500).json({ error: 'Could not create session' });
    }
  });

  app.get('/tenants/:id/sessions/new', requireManager, loadTenantAccess, function(req, res) {
    return res.redirect('/tenants/' + req.params.id + '/sessions');
  });

  app.get('/tenants/:id/sessions/:sessionId/submit', requireManager, loadTenantAccess, function(req, res) {
    return res.redirect('/tenants/' + req.params.id + '/sessions/' + req.params.sessionId);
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
      return res.json(withSessionState(session));
    }
    res.locals.pageTitle = session.name || 'Session';
    res.locals.id = req.params.id;
    res.locals.sessionId = req.params.sessionId;
    return res.render('pages/session/view');
  });

  app.get('/tenants/:id/sessions/:sessionId/edit', requireManager, loadTenantAccess, async function(req, res) {
    res.locals.pageTitle = 'Edit session';
    res.locals.id = req.params.id;
    res.locals.sessionId = req.params.sessionId;
    res.locals.evalSetIds = EVAL_SET_IDS;
    return res.render('pages/session/edit');
  });

  app.get('/tenants/:id/sessions/:sessionId/board', requireManager, loadTenantAccess, function(req, res) {
    if (wantsJson(req)) {
      return res.redirect(307, '/tenants/' + req.params.id + '/sessions/' + req.params.sessionId + '/results');
    }
    res.locals.pageTitle = 'Class board';
    res.locals.id = req.params.id;
    res.locals.sessionId = req.params.sessionId;
    return res.render('pages/session/board');
  });

  app.put('/tenants/:id/sessions/:sessionId', requireManager, loadTenantAccess, async function(req, res) {
    if (!ObjectId.isValid(req.params.sessionId)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const existing = await dbo.getDb().collection('Sessions').findOne({ _id: new ObjectId(req.params.sessionId) });
    if (!existing || !sessionBelongsToTenant(existing, req.params.id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const update = {};
    const unset = {};
    if (typeof req.body.name === 'string' && req.body.name.trim()) {
      update.name = req.body.name.trim().slice(0, 200);
    }
    if (req.body.groupId !== undefined) {
      const groupId = String(req.body.groupId || '').trim();
      if (groupId) {
        const group = await groups.findById(dbo, groupId);
        if (!group || String(group.tenantId) !== String(req.params.id)) {
          return res.status(400).json({ error: 'groupId must belong to this organisation' });
        }
        update.groupId = groupId;
      } else {
        unset.groupId = '';
      }
    }
    const touchesAccess = req.body.openSubmission !== undefined ||
      req.body.startTime !== undefined ||
      req.body.endTime !== undefined;
    if (touchesAccess) {
      let access;
      try {
        access = sessionRules.parseSessionAccess(req.body, {
          isOdi: tenants.isOdiTenant(req.tenant),
          existing: existing
        });
      } catch (validation) {
        return res.status(validation.statusCode || 400).json({ error: validation.message });
      }
      update.openSubmission = access.openSubmission;
      if (access.openSubmission) {
        update.startTime = access.startTime;
        if (access.endTime) {
          update.endTime = access.endTime;
        } else {
          unset.endTime = '';
        }
      } else {
        unset.startTime = '';
        unset.endTime = '';
      }
    }
    if (!Object.keys(update).length && !Object.keys(unset).length) {
      return res.status(400).json({ error: 'Nothing to change' });
    }
    const ops = {};
    if (Object.keys(update).length) {
      ops.$set = update;
    }
    if (Object.keys(unset).length) {
      ops.$unset = unset;
    }
    await dbo.getDb().collection('Sessions').updateOne(
      { _id: new ObjectId(req.params.sessionId) },
      ops
    );
    return res.status(200).json({ message: 'Session updated' });
  });

  app.delete('/tenants/:id/sessions/:sessionId', requireManager, loadTenantAccess, async function(req, res) {
    if (!ObjectId.isValid(req.params.sessionId)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    const results = await dbo.getDb().collection('Results').countDocuments({ sessionId: String(req.params.sessionId) });
    if (results > 0) {
      return res.status(409).json({ error: 'Cannot delete a session that has results' });
    }
    const existing = await dbo.getDb().collection('Sessions').findOne({ _id: new ObjectId(req.params.sessionId) });
    if (!existing || !sessionBelongsToTenant(existing, req.params.id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    await dbo.getDb().collection('Sessions').deleteOne({ _id: new ObjectId(req.params.sessionId) });
    if (wantsJson(req)) {
      return res.status(204).send();
    }
    return res.redirect('/tenants/' + req.params.id + '#sessions-section');
  });

  app.get('/tenants/:id/sessions/:sessionId/results', requireManager, loadTenantAccess, async function(req, res) {
    if (!wantsJson(req)) {
      return res.redirect('/tenants/' + req.params.id + '/sessions/' + req.params.sessionId);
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
    const tenant = tenantId ? await tenants.findById(dbo, tenantId) : null;
    if (!tenant || !tenants.canAccessTenant(account, tenant)) {
      return res.status(403).json({ error: 'You cannot access this session' });
    }
    const output = await dbo.getDb().collection('Results').find({
      sessionId: String(req.params.sessionId)
    }).sort({ score: -1 }).toArray();
    return res.json(output);
  });

  app.get('/tenants/:id/results', requireManager, loadTenantAccess, async function(req, res) {
    if (!wantsJson(req)) {
      res.locals.pageTitle = 'Organisation leaderboard — ' + req.tenant.name;
      res.locals.id = req.params.id;
      return res.render('pages/tenant/board');
    }
    const tenantId = String(req.params.id);
    const filterGroupId = req.query.groupId ? String(req.query.groupId).trim() : '';
    const sessionQuery = {
      $or: [
        { tenantId: tenantId },
        { schoolId: tenantId },
        { leaderboardId: tenantId }
      ]
    };
    if (filterGroupId) {
      const group = await groups.findById(dbo, filterGroupId);
      if (!group || String(group.tenantId) !== tenantId) {
        return res.status(400).json({ error: 'groupId must belong to this organisation' });
      }
      sessionQuery.groupId = filterGroupId;
    }
    const sessionDocs = await dbo.getDb().collection('Sessions').find(sessionQuery).toArray();
    const sessionIds = sessionDocs.map(function(row) { return String(row._id); });
    const sessionNames = {};
    const sessionGroups = {};
    sessionDocs.forEach(function(row) {
      sessionNames[String(row._id)] = row.name || String(row._id);
      sessionGroups[String(row._id)] = row.groupId ? String(row.groupId) : '';
    });
    const groupDocs = await groups.listForTenant(dbo, tenantId);
    const groupNames = {};
    groupDocs.forEach(function(row) {
      groupNames[String(row._id)] = row.name || String(row._id);
    });
    const output = await dbo.getDb().collection('Results').find({
      sessionId: { $in: sessionIds }
    }).sort({ score: -1 }).toArray();
    return res.json(output.map(function(row) {
      const sid = String(row.sessionId || '');
      const gid = sessionGroups[sid] || '';
      return Object.assign({}, row, {
        sessionName: sessionNames[sid] || row.sessionId || '',
        groupId: gid,
        groupName: groupNames[gid] || ''
      });
    }));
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
    const tenant = await tenants.findById(dbo, tenantId);
    if (!tenant || !tenants.canAccessTenant(account, tenant)) {
      return res.status(403).json({ error: 'You cannot access this organisation' });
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

  // --- Teacher short aliases (own organisation) ---

  async function resolveOwnTenant(req, res) {
    const account = currentAccount(req);
    const tenantId = tenants.accountTenantId(account);
    if (!tenantId) {
      if (wantsJson(req)) {
        return null;
      }
      res.locals.pageTitle = 'No organisation assigned';
      res.render('pages/tenant/unassigned');
      return null;
    }
    return tenantId;
  }

  app.get('/users', requireManager, async function(req, res) {
    if (tenants.isPlatformAdmin(currentAccount(req))) {
      return res.redirect('/tenants');
    }
    const tenantId = await resolveOwnTenant(req, res);
    if (!tenantId) {
      return;
    }
    return res.redirect('/tenants/' + tenantId + '/users');
  });

  app.get('/sessions', requireManager, async function(req, res) {
    if (tenants.isPlatformAdmin(currentAccount(req))) {
      return res.redirect('/tenants');
    }
    const tenantId = await resolveOwnTenant(req, res);
    if (!tenantId) {
      return;
    }
    return res.redirect('/tenants/' + tenantId + '/sessions');
  });

  app.get('/leaderboard', requireManager, async function(req, res) {
    if (tenants.isPlatformAdmin(currentAccount(req))) {
      return res.redirect('/tenants');
    }
    const tenantId = await resolveOwnTenant(req, res);
    if (!tenantId) {
      return;
    }
    return res.redirect('/tenants/' + tenantId + '/results');
  });
}

module.exports = {
  register: register,
  EVAL_SET_IDS: EVAL_SET_IDS
};
