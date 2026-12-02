'use strict';

const MAX_PLAYER_NAME = 80;
const MAX_RESULT_ID = 80;
const MAX_TREE_KEYS = 40;
const MAX_STRING = 120;
const MAX_OBJECT_KEYS = 32;
const MAX_SCORE = 100000;
const MIN_SCORE = -100000;

const RESULT_ID_RE = /^[a-fA-F0-9]{8,64}$/;
const EVAL_SET_RE = /^E\d{1,4}$/;
const FEATURE_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const FACTOR_KEY_RE = /^_$|^[lr]{1,3}$/;
const BOUNDARY_KEY_RE = /^a$|^[lr]{1,3}a$/;
const PREDICTION_KEY_RE = /^[lr]{1,3}$/;
const CITY_RE = /^(New York|San Francisco|\?)$/;
// Allow letters/numbers/punctuation used in team names; reject HTML/script metacharacters.
const SAFE_NAME_RE = /^[^\u0000-\u001F\u007F<>`\\&"]+$/;

function invalid(message) {
  const error = new Error(message || 'Result not accepted');
  error.code = 'INVALID_RESULT';
  return error;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertSafeKeys(obj, keyRe, maxKeys, label) {
  const keys = Object.getOwnPropertyNames(obj);
  if (keys.length > maxKeys) {
    throw invalid('Invalid ' + label);
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw invalid('Invalid ' + label);
    }
    if (keyRe && !keyRe.test(key)) {
      throw invalid('Invalid ' + label);
    }
  }
  return keys;
}

function assertSafeString(value, label, maxLen) {
  if (typeof value !== 'string') {
    throw invalid('Invalid ' + label);
  }
  if (value.length > (maxLen || MAX_STRING)) {
    throw invalid('Invalid ' + label);
  }
  if (/[\u0000-\u001F\u007F<>`]/.test(value)) {
    throw invalid('Invalid ' + label);
  }
  return value;
}

function assertFiniteNumber(value, label, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalid('Invalid ' + label);
  }
  if (min !== undefined && value < min) {
    throw invalid('Invalid ' + label);
  }
  if (max !== undefined && value > max) {
    throw invalid('Invalid ' + label);
  }
  return value;
}

function sanitizePlayerName(raw) {
  const nameError = 'Invalid characters in team name. Permitted characters include A–Z, numbers, and spaces.';
  if (typeof raw !== 'string') {
    throw invalid(nameError);
  }
  const name = raw.trim();
  if (!name || name.length > MAX_PLAYER_NAME) {
    throw invalid(nameError);
  }
  if (!SAFE_NAME_RE.test(name)) {
    throw invalid(nameError);
  }
  if (/javascript:|data:|vbscript:/i.test(name)) {
    throw invalid(nameError);
  }
  return name;
}

function normalizePrediction(value) {
  if (typeof value === 'string') {
    const city = assertSafeString(value, 'prediction', 40);
    if (!CITY_RE.test(city)) {
      throw invalid('Invalid prediction');
    }
    return { prediction: city };
  }
  if (!isPlainObject(value)) {
    throw invalid('Invalid prediction');
  }
  assertSafeKeys(value, /^(prediction)$/, 2, 'prediction');
  const city = assertSafeString(value.prediction, 'prediction', 40);
  if (!CITY_RE.test(city)) {
    throw invalid('Invalid prediction');
  }
  return { prediction: city };
}

function normalizeTree(tree) {
  if (!isPlainObject(tree)) {
    throw invalid('Invalid tree');
  }
  assertSafeKeys(tree, /^(factors|boundaries|predictions)$/, 3, 'tree');
  if (!isPlainObject(tree.factors) || !isPlainObject(tree.boundaries) || !isPlainObject(tree.predictions)) {
    throw invalid('Invalid tree');
  }

  const factors = {};
  const factorKeys = assertSafeKeys(tree.factors, FACTOR_KEY_RE, MAX_TREE_KEYS, 'tree factors');
  for (let i = 0; i < factorKeys.length; i++) {
    const key = factorKeys[i];
    const feature = assertSafeString(tree.factors[key], 'feature', 64);
    if (!FEATURE_RE.test(feature)) {
      throw invalid('Invalid feature');
    }
    factors[key] = feature;
  }
  if (!factors._) {
    throw invalid('Invalid tree');
  }

  const boundaries = {};
  const boundaryKeys = assertSafeKeys(tree.boundaries, BOUNDARY_KEY_RE, MAX_TREE_KEYS, 'tree boundaries');
  for (let i = 0; i < boundaryKeys.length; i++) {
    const key = boundaryKeys[i];
    const raw = tree.boundaries[key];
    const asString = raw === undefined || raw === null ? '' : String(raw);
    if (!asString || asString.length > 32) {
      throw invalid('Invalid threshold');
    }
    if (!/^-?\d+(\.\d+)?$/.test(asString)) {
      throw invalid('Invalid threshold');
    }
    boundaries[key] = asString;
  }
  if (boundaries.a === undefined) {
    throw invalid('Invalid tree');
  }

  const predictions = {};
  const predictionKeys = assertSafeKeys(tree.predictions, PREDICTION_KEY_RE, MAX_TREE_KEYS, 'tree predictions');
  if (!predictionKeys.length) {
    throw invalid('Invalid tree');
  }
  for (let i = 0; i < predictionKeys.length; i++) {
    const key = predictionKeys[i];
    predictions[key] = normalizePrediction(tree.predictions[key]);
  }

  return { factors: factors, boundaries: boundaries, predictions: predictions };
}

function normalizeNumberMap(obj, label, allowedKeyRe, dropUnknown) {
  if (!isPlainObject(obj)) {
    throw invalid('Invalid ' + label);
  }
  const out = {};
  let keys;
  if (dropUnknown) {
    // The browser attaches display-only extras to each run (e.g. HTML score
    // labels). Keep only the known numeric fields instead of rejecting.
    const all = Object.getOwnPropertyNames(obj);
    if (all.length > MAX_OBJECT_KEYS) {
      throw invalid('Invalid ' + label);
    }
    keys = all.filter(function(key) {
      return key !== '__proto__' && key !== 'constructor' && key !== 'prototype' &&
        allowedKeyRe.test(key);
    });
  } else {
    keys = assertSafeKeys(obj, allowedKeyRe || /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/, MAX_OBJECT_KEYS, label);
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = obj[key];
    if (value === null || value === undefined) {
      out[key] = null;
      continue;
    }
    out[key] = assertFiniteNumber(value, label, MIN_SCORE, MAX_SCORE);
  }
  return out;
}

function normalizeRunMap(obj) {
  if (!isPlainObject(obj)) {
    throw invalid('Invalid result');
  }
  const out = {};
  const keys = assertSafeKeys(obj, /^[1-4]$/, 4, 'result');
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const run = obj[key];
    if (!isPlainObject(run)) {
      throw invalid('Invalid result');
    }
    out[key] = normalizeNumberMap(run, 'result run', /^(player|playerDiff|score|hybrid|machine)$/, true);
  }
  return out;
}

function normalizeOptionalNumber(value, label) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  return assertFiniteNumber(Number(value), label, -1000, 1000);
}

/**
 * Validate and normalize a POST /result body.
 * Throws Error with code INVALID_RESULT on any injection/shape failure.
 */
function normalizeResultPayload(body) {
  if (!isPlainObject(body)) {
    throw invalid('Result not accepted');
  }
  assertSafeKeys(body, null, 24, 'result payload');

  const playerName = sanitizePlayerName(body.playerName);
  const score = assertFiniteNumber(body.score, 'score', MIN_SCORE, MAX_SCORE);
  const id = assertSafeString(body.id, 'id', MAX_RESULT_ID);
  if (!RESULT_ID_RE.test(id)) {
    throw invalid('Invalid id');
  }

  let sessionId = body.sessionId;
  if (sessionId !== 'selfpaced') {
    sessionId = assertSafeString(String(sessionId || ''), 'sessionId', 40);
  }

  let evalSetId = body.evalSetId || null;
  if (evalSetId !== null && evalSetId !== undefined && evalSetId !== '') {
    evalSetId = assertSafeString(String(evalSetId), 'evalSetId', 16);
    if (!EVAL_SET_RE.test(evalSetId)) {
      throw invalid('Invalid eval set');
    }
  } else {
    evalSetId = null;
  }

  const attempt = Math.floor(Number(body.attempt) || 1);
  if (!Number.isFinite(attempt) || attempt < 1 || attempt > 100) {
    throw invalid('Invalid attempt');
  }

  return {
    id: id,
    playerName: playerName,
    date: Date.now(),
    cardSet: 'group1',
    sessionId: sessionId,
    evalSetId: evalSetId,
    tree: normalizeTree(body.tree),
    confidences: normalizeNumberMap(body.confidences || {}, 'confidences', /^(player|machine|hybrid|written)$/),
    result: normalizeRunMap(body.result || {}),
    score: score,
    vsHybrid: normalizeNumberMap(body.vsHybrid || {}, 'vsHybrid', /^(win|draw|lost)$/),
    vsMachine: normalizeNumberMap(body.vsMachine || {}, 'vsMachine', /^(win|draw|lost)$/),
    attempt: attempt,
    writtenConfidence: normalizeOptionalNumber(body.writtenConfidence, 'writtenConfidence')
  };
}

module.exports = {
  sanitizePlayerName: sanitizePlayerName,
  normalizeResultPayload: normalizeResultPayload,
  invalid: invalid
};
