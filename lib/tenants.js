/**
 * Multi-tenant core.
 *
 * Tenant ≈ organisation (ODI, client, education partner). Stored in the Tenants collection
 * (legacy Schools dual-read until migrate runs). Documents set tenantId === String(_id).
 *
 * Roles:
 * - platform admin (account.type === 'admin'): all tenants
 * - tenant manager / teacher: own tenant via tenantId
 * - player / selfpaced: play via session links; optional domain auto-join
 */
const accounts = require('./accounts');

const COLLECTION = 'Tenants';
const LEGACY_COLLECTION = 'Schools';
const EXPIRED_MESSAGE = 'Your organisation access has expired';
/** Stable ODI identity — use domain/protectedKey, never hard-code Mongo _id (remigrate assigns a new id). */
const ODI_DOMAIN = (process.env.ODI_TENANT_DOMAIN || 'theodi.org').toLowerCase();
const ODI_PROTECTED_KEY = 'odi';

let loggedLegacyRead = false;

function collection(dbo) {
  return dbo.getDb().collection(COLLECTION);
}

function legacyCollection(dbo) {
  return dbo.getDb().collection(LEGACY_COLLECTION);
}

async function withLegacyFallback(dbo, queryFn) {
  let result = await queryFn(collection(dbo));
  if (result && (!Array.isArray(result) || result.length)) {
    return result;
  }
  try {
    const legacy = await queryFn(legacyCollection(dbo));
    if (legacy && (!Array.isArray(legacy) || legacy.length)) {
      if (!loggedLegacyRead) {
        loggedLegacyRead = true;
        console.warn('Reading legacy Schools collection; run npm run migrate:tenants');
      }
      return legacy;
    }
  } catch (err) {
    // Legacy collection may not exist
  }
  return result;
}

function normalDomain(value) {
  if (typeof value !== 'string') {
    return null;
  }
  let domain = value.trim().toLowerCase();
  domain = domain.replace(/^@/, '').replace(/^https?:\/\//, '').split('/')[0];
  if (!domain || domain.length > 200 || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(domain)) {
    return null;
  }
  return domain;
}

function emailDomain(email) {
  if (typeof email !== 'string' || email.indexOf('@') < 0) {
    return null;
  }
  return normalDomain(email.split('@').pop());
}

function parseExpiresAt(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(Date.UTC(
      value.getUTCFullYear(),
      value.getUTCMonth(),
      value.getUTCDate(),
      23, 59, 59, 999
    ));
  }
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return parseExpiresAt(parsed);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const expiresAt = new Date(Date.UTC(year, month, day, 23, 59, 59, 999));
  if (
    expiresAt.getUTCFullYear() !== year ||
    expiresAt.getUTCMonth() !== month ||
    expiresAt.getUTCDate() !== day
  ) {
    return null;
  }
  return expiresAt;
}

function formatExpiresAtDate(expiresAt) {
  if (!expiresAt) {
    return '';
  }
  const date = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toISOString().slice(0, 10);
}

function accountTenantId(account) {
  if (!account) {
    return '';
  }
  return String(account.tenantId || account.schoolId || '');
}

function sessionTenantId(session) {
  if (!session) {
    return '';
  }
  return String(session.tenantId || session.schoolId || session.leaderboardId || '');
}

function isExpired(tenant) {
  if (!tenant || !tenant.expiresAt) {
    return true;
  }
  const expiresAt = tenant.expiresAt instanceof Date ? tenant.expiresAt : new Date(tenant.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) {
    return true;
  }
  return Date.now() > expiresAt.getTime();
}

function isOdiTenant(tenant) {
  if (!tenant) {
    return false;
  }
  if (tenant.protectedKey === ODI_PROTECTED_KEY || tenant.isOdi === true) {
    return true;
  }
  return normalDomain(tenant.domain) === ODI_DOMAIN;
}

function accountHasOdiEmail(account) {
  return emailDomain(account && account.email) === ODI_DOMAIN;
}

function publicTenant(tenant) {
  if (!tenant) {
    return null;
  }
  const id = String(tenant._id);
  const odi = isOdiTenant(tenant);
  return {
    id: id,
    tenantId: id,
    name: tenant.name,
    domain: tenant.domain,
    type: tenant.type || 'organisation',
    cardset: tenant.cardset || ['1'],
    createdBy: tenant.createdBy || null,
    createdAt: tenant.createdAt || null,
    expiresAt: tenant.expiresAt || null,
    expiresOn: formatExpiresAtDate(tenant.expiresAt),
    expired: isExpired(tenant),
    isOdi: odi,
    deletable: !odi
  };
}

function isPlatformAdmin(account) {
  return !!(account && account.type === 'admin');
}

function isTenantManager(account) {
  return !!(account && (account.type === 'admin' || account.type === 'teacher'));
}

/**
 * @param {object} account
 * @param {object|string} tenantOrId - prefer full tenant doc so ODI visibility can be enforced
 */
function canAccessTenant(account, tenantOrId) {
  if (!account || tenantOrId == null || tenantOrId === '') {
    return false;
  }
  const tenantDoc = typeof tenantOrId === 'object' && tenantOrId._id ? tenantOrId : null;
  const tenantId = tenantDoc ? String(tenantDoc._id) : String(tenantOrId);

  // ODI is visible only to @theodi.org emails (including platform admins).
  if (tenantDoc && isOdiTenant(tenantDoc) && !accountHasOdiEmail(account)) {
    return false;
  }

  if (account.type === 'admin') {
    return true;
  }
  const id = accountTenantId(account);
  if (account.type === 'teacher' && id && id === tenantId) {
    return true;
  }
  return false;
}

function canUseTenant(account, tenant) {
  if (!account || !tenant) {
    return false;
  }
  if (!canAccessTenant(account, tenant)) {
    return false;
  }
  if (account.type === 'admin') {
    return true;
  }
  return !isExpired(tenant);
}

function canManageMembers(account, tenantOrId) {
  return canAccessTenant(account, tenantOrId) && (account.type === 'admin' || account.type === 'teacher');
}

function tenantAccountMatch(tenantId) {
  const id = String(tenantId);
  return {
    $or: [{ tenantId: id }, { schoolId: id }]
  };
}

async function findById(dbo, id) {
  const ObjectId = require('mongodb').ObjectId;
  if (!ObjectId.isValid(String(id))) {
    return null;
  }
  const oid = new ObjectId(String(id));
  return withLegacyFallback(dbo, function(col) {
    return col.findOne({ _id: oid });
  });
}

async function findByDomain(dbo, domain) {
  const normalized = normalDomain(domain);
  if (!normalized) {
    return null;
  }
  return withLegacyFallback(dbo, function(col) {
    return col.findOne({ domain: normalized });
  });
}

async function tenantForEmailDomain(dbo, email) {
  const domain = emailDomain(email);
  if (!domain) {
    return null;
  }
  return findByDomain(dbo, domain);
}

async function listTenants(dbo, account) {
  if (account.type === 'admin') {
    const rows = await withLegacyFallback(dbo, function(col) {
      return col.find({}).sort({ name: 1 }).toArray();
    }) || [];
    if (accountHasOdiEmail(account)) {
      return rows;
    }
    return rows.filter(function(tenant) {
      return !isOdiTenant(tenant);
    });
  }
  const tenantId = accountTenantId(account);
  if (account.type === 'teacher' && tenantId) {
    const tenant = await findById(dbo, tenantId);
    if (!tenant || !canAccessTenant(account, tenant)) {
      return [];
    }
    return [tenant];
  }
  return [];
}

async function listPendingForTenant(dbo, tenant) {
  const id = String(tenant._id);
  const domain = normalDomain(tenant.domain);
  const clauses = [
    { tenantId: id },
    { schoolId: id }
  ];
  if (domain) {
    clauses.push({ email: { $regex: '@' + domain.replace(/\./g, '\\.') + '$', $options: 'i' } });
  }
  return dbo.getDb().collection('accounts').find({
    status: 'pending',
    $or: clauses
  }).sort({ createdAt: 1 }).toArray();
}

async function countPendingForTenant(dbo, tenant) {
  const rows = await listPendingForTenant(dbo, tenant);
  return rows.length;
}

async function listTenantsWithStats(dbo, account) {
  const rows = await listTenants(dbo, account);
  const db = dbo.getDb();
  return Promise.all(rows.map(async function(tenant) {
    const id = String(tenant._id);
    const sessionCount = await db.collection('Sessions').countDocuments({
      $or: [{ tenantId: id }, { schoolId: id }, { leaderboardId: id }]
    });
    const memberCount = await db.collection('accounts').countDocuments({
      status: { $ne: 'pending' },
      ...tenantAccountMatch(id)
    });
    const pendingRequestCount = await countPendingForTenant(dbo, tenant);
    const public = publicTenant(tenant);
    public.sessionCount = sessionCount;
    public.memberCount = memberCount;
    public.pendingRequestCount = pendingRequestCount;
    return public;
  }));
}

async function createTenant(dbo, { name, domain, createdBy, expiresAt }) {
  const normalized = normalDomain(domain);
  if (!name || typeof name !== 'string' || !name.trim()) {
    const error = new Error('Enter an organisation name');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  if (!normalized) {
    const error = new Error('Enter a valid email domain');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  const parsedExpiry = parseExpiresAt(expiresAt);
  if (!parsedExpiry) {
    const error = new Error('Enter a valid expiry date');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  const existing = await findByDomain(dbo, normalized);
  if (existing) {
    const error = new Error('An organisation already uses that domain');
    error.code = 'CONFLICT';
    throw error;
  }
  const doc = {
    name: name.trim().slice(0, 200),
    domain: normalized,
    type: 'organisation',
    cardset: ['1'],
    expiresAt: parsedExpiry,
    createdBy: createdBy || null,
    createdAt: new Date()
  };
  const result = await collection(dbo).insertOne(doc);
  doc._id = result.insertedId;
  const tenantId = String(doc._id);
  await collection(dbo).updateOne({ _id: doc._id }, { $set: { tenantId: tenantId } });
  doc.tenantId = tenantId;
  return doc;
}

async function updateTenant(dbo, id, fields) {
  const ObjectId = require('mongodb').ObjectId;
  const existingTenant = await findById(dbo, id);
  const update = {};
  if (typeof fields.name === 'string' && fields.name.trim()) {
    update.name = fields.name.trim().slice(0, 200);
  }
  if (fields.domain !== undefined) {
    const normalized = normalDomain(fields.domain);
    if (!normalized) {
      const error = new Error('Enter a valid email domain');
      error.code = 'BAD_REQUEST';
      throw error;
    }
    if (existingTenant && isOdiTenant(existingTenant) && normalized !== ODI_DOMAIN) {
      const error = new Error('The Open Data Institute organisation domain cannot be changed');
      error.code = 'FORBIDDEN';
      throw error;
    }
    const clash = await collection(dbo).findOne({
      domain: normalized,
      _id: { $ne: new ObjectId(String(id)) }
    });
    if (clash) {
      const error = new Error('An organisation already uses that domain');
      error.code = 'CONFLICT';
      throw error;
    }
    update.domain = normalized;
  }
  if (fields.expiresAt !== undefined) {
    const parsedExpiry = parseExpiresAt(fields.expiresAt);
    if (!parsedExpiry) {
      const error = new Error('Enter a valid expiry date');
      error.code = 'BAD_REQUEST';
      throw error;
    }
    update.expiresAt = parsedExpiry;
  }
  if (!Object.keys(update).length) {
    const error = new Error('Nothing to change');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  update.updatedAt = new Date();
  const oid = new ObjectId(String(id));
  let result = await collection(dbo).updateOne({ _id: oid }, { $set: update });
  if (!result.matchedCount) {
    result = await legacyCollection(dbo).updateOne({ _id: oid }, { $set: update });
  }
  if (!result.matchedCount) {
    return null;
  }
  return findById(dbo, id);
}

async function deleteTenant(dbo, id) {
  const ObjectId = require('mongodb').ObjectId;
  const tenant = await findById(dbo, id);
  if (tenant && isOdiTenant(tenant)) {
    const error = new Error('The Open Data Institute organisation cannot be deleted');
    error.code = 'FORBIDDEN';
    throw error;
  }
  const sessions = await dbo.getDb().collection('Sessions').countDocuments({
    $or: [{ tenantId: String(id) }, { schoolId: String(id) }, { leaderboardId: String(id) }]
  });
  if (sessions > 0) {
    const error = new Error('Cannot delete an organisation that has sessions');
    error.code = 'CONFLICT';
    throw error;
  }
  const members = await dbo.getDb().collection('accounts').countDocuments({
    status: 'active',
    type: { $ne: 'admin' },
    ...tenantAccountMatch(id)
  });
  if (members > 0) {
    const error = new Error('Remove users before deleting the organisation');
    error.code = 'CONFLICT';
    throw error;
  }
  const oid = new ObjectId(String(id));
  let result = await collection(dbo).deleteOne({ _id: oid });
  if (!result.deletedCount) {
    result = await legacyCollection(dbo).deleteOne({ _id: oid });
  }
  return result.deletedCount > 0;
}

async function listMembers(dbo, tenantId) {
  return dbo.getDb().collection('accounts').find({
    status: { $ne: 'pending' },
    ...tenantAccountMatch(tenantId)
  }).sort({ email: 1 }).toArray();
}

async function listPendingRequests(dbo, tenant) {
  return listPendingForTenant(dbo, tenant);
}

async function addMember(dbo, tenant, email, decidedBy) {
  const normalized = accounts.normalEmail(email);
  if (!normalized) {
    const error = new Error('Enter a valid email address');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  const domain = emailDomain(normalized);
  if (!domain || domain !== tenant.domain) {
    const error = new Error('Email must use the organisation domain (@' + tenant.domain + ')');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  if (accounts.isOdiEmail(normalized)) {
    const error = new Error('ODI staff are platform admins, not organisation members');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  const accountsCol = dbo.getDb().collection('accounts');
  const existing = await accountsCol.findOne({ email: normalized });
  const now = new Date();
  const tenantId = String(tenant._id);
  if (existing) {
    if (existing.type === 'admin') {
      const error = new Error('That account is a platform admin');
      error.code = 'CONFLICT';
      throw error;
    }
    const existingTenant = accountTenantId(existing);
    if (existingTenant && existingTenant !== tenantId) {
      const error = new Error('That email already belongs to another organisation');
      error.code = 'CONFLICT';
      throw error;
    }
    await accountsCol.updateOne({ email: normalized }, {
      $set: {
        type: 'teacher',
        status: 'active',
        tenantId: tenantId,
        requestedType: 'teacher',
        decidedAt: now,
        decidedBy: decidedBy || 'system'
      },
      $unset: { schoolId: '' }
    });
    return accountsCol.findOne({ email: normalized });
  }
  const doc = {
    email: normalized,
    type: 'teacher',
    status: 'active',
    tenantId: tenantId,
    note: 'Added as organisation member',
    requestedType: 'teacher',
    createdAt: now,
    decidedAt: now,
    decidedBy: decidedBy || 'system'
  };
  const result = await accountsCol.insertOne(doc);
  doc._id = result.insertedId;
  return doc;
}

async function removeMember(dbo, tenantId, accountId) {
  const ObjectId = require('mongodb').ObjectId;
  if (!ObjectId.isValid(String(accountId))) {
    return null;
  }
  const accountsCol = dbo.getDb().collection('accounts');
  const account = await accountsCol.findOne({ _id: new ObjectId(String(accountId)) });
  const id = account ? accountTenantId(account) : '';
  if (!account || id !== String(tenantId) || account.type === 'admin') {
    return null;
  }
  await accountsCol.updateOne({ _id: account._id }, {
    $set: {
      status: 'disabled',
      decidedAt: new Date(),
      decidedBy: 'system'
    },
    $unset: { schoolId: '', tenantId: '' }
  });
  return true;
}

async function ensureDomainStudent(dbo, email) {
  const tenant = await tenantForEmailDomain(dbo, email);
  if (!tenant || isExpired(tenant)) {
    return null;
  }
  const accountsCol = dbo.getDb().collection('accounts');
  const existing = await accountsCol.findOne({ email: email });
  if (existing) {
    return existing.status === 'active' ? existing : null;
  }
  const now = new Date();
  const tenantId = String(tenant._id);
  const doc = {
    email: email,
    type: 'selfpaced',
    status: 'active',
    tenantId: tenantId,
    note: 'Auto student for @' + tenant.domain,
    requestedType: 'selfpaced',
    createdAt: now,
    decidedAt: now,
    decidedBy: 'system'
  };
  const result = await accountsCol.insertOne(doc);
  doc._id = result.insertedId;
  return doc;
}

async function tenantExpiredForAccount(dbo, account) {
  const tenantId = accountTenantId(account);
  if (!account || !tenantId || account.type === 'admin') {
    return false;
  }
  const tenant = await findById(dbo, tenantId);
  return isExpired(tenant);
}

async function ensureIndexes(dbo) {
  try {
    await collection(dbo).createIndex({ domain: 1 }, { unique: true });
    await collection(dbo).createIndex({ tenantId: 1 }, { sparse: true });
  } catch (err) {}
}

module.exports = {
  COLLECTION: COLLECTION,
  LEGACY_COLLECTION: LEGACY_COLLECTION,
  EXPIRED_MESSAGE: EXPIRED_MESSAGE,
  ODI_DOMAIN: ODI_DOMAIN,
  ODI_PROTECTED_KEY: ODI_PROTECTED_KEY,
  accountTenantId: accountTenantId,
  sessionTenantId: sessionTenantId,
  publicTenant: publicTenant,
  isOdiTenant: isOdiTenant,
  accountHasOdiEmail: accountHasOdiEmail,
  canAccessTenant: canAccessTenant,
  canUseTenant: canUseTenant,
  canManageMembers: canManageMembers,
  isPlatformAdmin: isPlatformAdmin,
  isTenantManager: isTenantManager,
  findById: findById,
  findByDomain: findByDomain,
  tenantForEmailDomain: tenantForEmailDomain,
  listTenants: listTenants,
  listTenantsWithStats: listTenantsWithStats,
  createTenant: createTenant,
  updateTenant: updateTenant,
  deleteTenant: deleteTenant,
  listMembers: listMembers,
  listPendingRequests: listPendingRequests,
  addMember: addMember,
  removeMember: removeMember,
  ensureDomainStudent: ensureDomainStudent,
  tenantExpiredForAccount: tenantExpiredForAccount,
  ensureIndexes: ensureIndexes,
  normalDomain: normalDomain,
  emailDomain: emailDomain,
  parseExpiresAt: parseExpiresAt,
  formatExpiresAtDate: formatExpiresAtDate,
  isExpired: isExpired
};
