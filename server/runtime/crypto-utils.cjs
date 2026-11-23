const crypto = require('node:crypto');

const SECRET_PREFIX = 'v1:';
const DEV_FALLBACK_SECRET = 'xpods-minierp-dev-only-master-key-change-in-production';
let warnedMissingMasterKey = false;

function deriveMasterKey(secret) {
  const raw = String(secret || '').trim();
  if (!raw) {
    if (!warnedMissingMasterKey && process.env.NODE_ENV !== 'test') {
      warnedMissingMasterKey = true;
      console.warn('[xPods-Cloud] WARNING: CLOUD_MASTER_KEY is not set; using development fallback key.');
    }
    return crypto.createHash('sha256').update(DEV_FALLBACK_SECRET, 'utf8').digest();
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function isSecretPropertyKey(key) {
  return /^(SYSCFG_SECRET_|USER_ACCESS_TOTP_)/.test(String(key || ''));
}

function encryptSecret(plaintext, masterKey) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plaintext == null ? '' : plaintext), 'utf8'),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  return `${SECRET_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(payload, masterKey) {
  const text = String(payload == null ? '' : payload);
  if (!text.startsWith(SECRET_PREFIX)) return text;
  const parts = text.slice(SECRET_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Encrypted secret format is invalid.');
  }
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const ciphertext = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function hashJoinSecret(code) {
  const normalized = String(code || '').trim();
  if (!normalized) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyJoinSecret(code, storedHash) {
  const stored = String(storedHash || '').trim();
  if (!stored) return true;
  const supplied = String(code || '').trim();
  if (!supplied) return false;
  const match = stored.match(/^scrypt\$([a-f0-9]+)\$([a-f0-9]+)$/i);
  if (!match) return false;
  const expected = Buffer.from(match[2], 'hex');
  const actual = crypto.scryptSync(supplied, match[1], expected.length);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function isDateLike(value) {
  return value instanceof Date ||
    (value !== null && typeof value === 'object' && Object.prototype.toString.call(value) === '[object Date]');
}

function serializeCellValue(value) {
  if (value === undefined || value === null) return '';
  if (isDateLike(value)) {
    return {
      __erpType: 'Date',
      iso: Number.isFinite(value.getTime()) ? value.toISOString() : ''
    };
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(serializeCellValue);
  }
  if (typeof value === 'object') {
    if (value.__erpType === 'Date') return value;
    return String(value);
  }
  return String(value);
}

function deserializeCellValue(value, DateCtor = Date) {
  if (value === null || value === undefined) return '';
  if (value && typeof value === 'object' && !Array.isArray(value) && value.__erpType === 'Date') {
    if (!value.iso) return '';
    const d = new DateCtor(value.iso);
    return Number.isFinite(d.getTime()) ? d : '';
  }
  if (Array.isArray(value)) {
    return value.map(v => deserializeCellValue(v, DateCtor));
  }
  return value;
}

function serializeRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(row => Array.isArray(row) ? row.map(serializeCellValue) : []);
}

function deserializeRows(rows, DateCtor = Date) {
  if (!Array.isArray(rows)) return [];
  return rows.map(row => Array.isArray(row) ? row.map(cell => deserializeCellValue(cell, DateCtor)) : []);
}

module.exports = {
  decryptSecret,
  deriveMasterKey,
  deserializeCellValue,
  deserializeRows,
  encryptSecret,
  hashJoinSecret,
  isDateLike,
  isSecretPropertyKey,
  serializeCellValue,
  serializeRows,
  verifyJoinSecret
};
