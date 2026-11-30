/**
 * Multi-tenant core.
 *
 * Tenant ≈ org (school, ODI, client). Stored in the Schools collection for
 * compatibility; documents may also set tenantId === String(_id).
 *
 * Roles:
 * - platform admin (account.type === 'admin'): all tenants
 * - tenant admin / teacher (account.type === 'teacher'): own tenant via schoolId/tenantId
 * - player / selfpaced: play via session links; optional domain auto-join
 */
const accounts = require('./accounts');
const schools = require('./schools');

const COLLECTION = 'Schools';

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

function publicTenant(tenant) {
  const base = schools.publicSchool(tenant);
  if (!base) {
    return null;
  }
  base.tenantId = base.id;
  return base;
}

function canAccessTenant(account, tenantId) {
  return schools.canAccessSchool(account, tenantId);
}

function canUseTenant(account, tenant) {
  return schools.canUseSchool(account, tenant);
}

function canManageMembers(account, tenantId) {
  return schools.canManageTeachers(account, tenantId);
}

function isPlatformAdmin(account) {
  return !!(account && account.type === 'admin');
}

function isTenantManager(account) {
  return !!(account && (account.type === 'admin' || account.type === 'teacher'));
}

async function findById(dbo, id) {
  return schools.findById(dbo, id);
}

async function findByDomain(dbo, domain) {
  return schools.findByDomain(dbo, domain);
}

async function listTenants(dbo, account) {
  return schools.listSchools(dbo, account);
}

async function listTenantsWithStats(dbo, account) {
  const rows = await schools.listSchoolsWithStats(dbo, account);
  return rows.map(function(row) {
    row.tenantId = row.id;
    return row;
  });
}

async function createTenant(dbo, fields) {
  const doc = await schools.createSchool(dbo, fields);
  // Dual-write identity fields used by the unified model.
  try {
    await dbo.getDb().collection(COLLECTION).updateOne(
      { _id: doc._id },
      { $set: { tenantId: String(doc._id) } }
    );
    doc.tenantId = String(doc._id);
  } catch (err) {}
  return doc;
}

async function updateTenant(dbo, id, fields) {
  return schools.updateSchool(dbo, id, fields);
}

async function deleteTenant(dbo, id) {
  return schools.deleteSchool(dbo, id);
}

async function listMembers(dbo, tenantId) {
  return schools.listTeachers(dbo, tenantId);
}

async function addMember(dbo, tenant, email, decidedBy) {
  const member = await schools.addTeacher(dbo, tenant, email, decidedBy);
  if (member && member._id) {
    try {
      await dbo.getDb().collection('accounts').updateOne(
        { _id: member._id },
        { $set: { tenantId: String(tenant._id), schoolId: String(tenant._id) } }
      );
      member.tenantId = String(tenant._id);
    } catch (err) {}
  }
  return member;
}

async function removeMember(dbo, tenantId, accountId) {
  return schools.removeTeacher(dbo, tenantId, accountId);
}

async function ensureIndexes(dbo) {
  await schools.ensureIndexes(dbo);
  try {
    await dbo.getDb().collection(COLLECTION).createIndex({ tenantId: 1 }, { sparse: true });
  } catch (err) {}
}

module.exports = {
  COLLECTION: COLLECTION,
  accountTenantId: accountTenantId,
  sessionTenantId: sessionTenantId,
  publicTenant: publicTenant,
  canAccessTenant: canAccessTenant,
  canUseTenant: canUseTenant,
  canManageMembers: canManageMembers,
  isPlatformAdmin: isPlatformAdmin,
  isTenantManager: isTenantManager,
  findById: findById,
  findByDomain: findByDomain,
  listTenants: listTenants,
  listTenantsWithStats: listTenantsWithStats,
  createTenant: createTenant,
  updateTenant: updateTenant,
  deleteTenant: deleteTenant,
  listMembers: listMembers,
  addMember: addMember,
  removeMember: removeMember,
  ensureIndexes: ensureIndexes,
  // Re-export helpers still used by schools-era code
  normalDomain: schools.normalDomain,
  emailDomain: schools.emailDomain,
  parseExpiresAt: schools.parseExpiresAt,
  formatExpiresAtDate: schools.formatExpiresAtDate,
  isExpired: schools.isSchoolExpired,
  EXPIRED_MESSAGE: 'Tenant access has expired'
};
