/**
 * Optional Group under a Tenant.
 *
 * Mirrors upstream "Leaderboard" (client / workshop series) and organisation
 * "year group" joint boards. Sessions may set groupId to join a group board.
 *
 * Collection: Groups
 * Doc shape:
 *   { _id, tenantId, name, createdBy, createdAt [, legacyLeaderboardId] }
 */
const ObjectId = require('mongodb').ObjectID;

const COLLECTION = 'Groups';

function publicGroup(group) {
  if (!group) {
    return null;
  }
  return {
    id: String(group._id),
    tenantId: String(group.tenantId || ''),
    name: group.name || '',
    createdBy: group.createdBy || null,
    createdAt: group.createdAt || null,
    legacyLeaderboardId: group.legacyLeaderboardId ? String(group.legacyLeaderboardId) : null
  };
}

async function findById(dbo, id) {
  if (!ObjectId.isValid(String(id))) {
    return null;
  }
  return dbo.getDb().collection(COLLECTION).findOne({ _id: new ObjectId(String(id)) });
}

async function listForTenant(dbo, tenantId) {
  return dbo.getDb().collection(COLLECTION)
    .find({ tenantId: String(tenantId) })
    .sort({ name: 1 })
    .toArray();
}

async function createGroup(dbo, { tenantId, name, createdBy, legacyLeaderboardId }) {
  if (!tenantId) {
    const error = new Error('tenantId is required');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  if (!name || typeof name !== 'string' || !name.trim()) {
    const error = new Error('Enter a group name');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  const doc = {
    tenantId: String(tenantId),
    name: name.trim().slice(0, 200),
    createdBy: createdBy || null,
    createdAt: new Date()
  };
  if (legacyLeaderboardId) {
    doc.legacyLeaderboardId = String(legacyLeaderboardId);
  }
  const result = await dbo.getDb().collection(COLLECTION).insertOne(doc);
  doc._id = result.insertedId;
  return doc;
}

async function updateGroup(dbo, id, fields) {
  if (!ObjectId.isValid(String(id))) {
    return null;
  }
  const update = {};
  if (typeof fields.name === 'string' && fields.name.trim()) {
    update.name = fields.name.trim().slice(0, 200);
  }
  if (!Object.keys(update).length) {
    const error = new Error('Nothing to change');
    error.code = 'BAD_REQUEST';
    throw error;
  }
  update.updatedAt = new Date();
  const result = await dbo.getDb().collection(COLLECTION).updateOne(
    { _id: new ObjectId(String(id)) },
    { $set: update }
  );
  if (!result.matchedCount) {
    return null;
  }
  return findById(dbo, id);
}

async function deleteGroup(dbo, id) {
  if (!ObjectId.isValid(String(id))) {
    return false;
  }
  const sessions = await dbo.getDb().collection('Sessions').countDocuments({
    groupId: String(id)
  });
  if (sessions > 0) {
    const error = new Error('Cannot delete a group that has sessions');
    error.code = 'CONFLICT';
    throw error;
  }
  const result = await dbo.getDb().collection(COLLECTION).deleteOne({
    _id: new ObjectId(String(id))
  });
  return result.deletedCount > 0;
}

function sessionFilterForGroup(groupId) {
  return { groupId: String(groupId) };
}

async function listSessionIdsForGroup(dbo, groupId) {
  const sessions = await dbo.getDb().collection('Sessions')
    .find(sessionFilterForGroup(groupId), { projection: { _id: 1 } })
    .toArray();
  return sessions.map(function(row) { return String(row._id); });
}

async function ensureIndexes(dbo) {
  await dbo.getDb().collection(COLLECTION).createIndex({ tenantId: 1, name: 1 });
  await dbo.getDb().collection(COLLECTION).createIndex(
    { legacyLeaderboardId: 1 },
    { unique: true, sparse: true }
  );
  try {
    await dbo.getDb().collection('Sessions').createIndex({ groupId: 1 }, { sparse: true });
    await dbo.getDb().collection('Sessions').createIndex({ tenantId: 1 }, { sparse: true });
  } catch (err) {}
}

module.exports = {
  COLLECTION: COLLECTION,
  publicGroup: publicGroup,
  findById: findById,
  listForTenant: listForTenant,
  createGroup: createGroup,
  updateGroup: updateGroup,
  deleteGroup: deleteGroup,
  sessionFilterForGroup: sessionFilterForGroup,
  listSessionIdsForGroup: listSessionIdsForGroup,
  ensureIndexes: ensureIndexes
};
