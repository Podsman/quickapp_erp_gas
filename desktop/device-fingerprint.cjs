const crypto = require('node:crypto');

const EMPTY_IDENTIFIERS = new Set([
  '00000000000000000000000000000000',
  'ffffffffffffffffffffffffffffffff'
]);

function normalizeGuid(value) {
  const normalized = String(value || '').trim().replace(/^\{|\}$/g, '').toLowerCase();
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(normalized)) {
    return null;
  }
  const compact = normalized.replace(/-/g, '');
  return EMPTY_IDENTIFIERS.has(compact) ? null : compact;
}

function createDeviceFingerprint(systemUuid, machineGuid) {
  const normalizedSystemUuid = normalizeGuid(systemUuid);
  const normalizedMachineGuid = normalizeGuid(machineGuid);
  if (!normalizedSystemUuid || !normalizedMachineGuid) {
    throw new Error('Windows SMBIOS UUID and MachineGuid are both required.');
  }
  return crypto.createHash('sha256')
    .update('quickapp-hardware-id:v1\0', 'utf8')
    .update(normalizedSystemUuid, 'ascii')
    .update('\0', 'utf8')
    .update(normalizedMachineGuid, 'ascii')
    .digest('hex');
}

function parseMachineGuid(output) {
  const match = String(output || '').match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
  return match ? match[1].trim() : '';
}

function parseSystemUuid(output) {
  return String(output || '').trim().split(/\r?\n/).map(line => line.trim()).find(Boolean) || '';
}

module.exports = {
  createDeviceFingerprint,
  normalizeGuid,
  parseMachineGuid,
  parseSystemUuid
};
