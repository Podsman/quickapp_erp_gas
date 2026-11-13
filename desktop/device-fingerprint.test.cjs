const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createDeviceFingerprint,
  normalizeGuid,
  parseMachineGuid,
  parseSystemUuid
} = require('./device-fingerprint.cjs');

const SYSTEM_UUID = 'A1B2C3D4-1234-5678-9ABC-DEF012345678';
const MACHINE_GUID = '12345678-ABCD-4321-9876-1234567890AB';

test('hardware fingerprint is stable, normalized, and does not expose source identifiers', () => {
  const first = createDeviceFingerprint(SYSTEM_UUID, MACHINE_GUID);
  const normalized = createDeviceFingerprint(`{${SYSTEM_UUID.toLowerCase()}}`, MACHINE_GUID.toLowerCase());
  assert.equal(first, normalized);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, SYSTEM_UUID.toLowerCase());
  assert.notEqual(first, MACHINE_GUID.toLowerCase());
});

test('hardware fingerprint changes when either machine identifier changes', () => {
  const original = createDeviceFingerprint(SYSTEM_UUID, MACHINE_GUID);
  assert.notEqual(original, createDeviceFingerprint(SYSTEM_UUID, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'));
  assert.notEqual(original, createDeviceFingerprint('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', MACHINE_GUID));
});

test('missing, malformed, and default identifiers fail closed', () => {
  assert.throws(() => createDeviceFingerprint('', MACHINE_GUID), /both required/);
  assert.throws(() => createDeviceFingerprint(SYSTEM_UUID, 'not-a-guid'), /both required/);
  assert.throws(() => createDeviceFingerprint('00000000-0000-0000-0000-000000000000', MACHINE_GUID), /both required/);
  assert.equal(normalizeGuid('FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF'), null);
});

test('Windows command output is parsed without accepting arbitrary values', () => {
  assert.equal(parseMachineGuid('HKEY_LOCAL_MACHINE\\...\\Cryptography\n    MachineGuid    REG_SZ    12345678-abcd-4321-9876-1234567890ab\n'), MACHINE_GUID.toLowerCase());
  assert.equal(parseSystemUuid('\r\nA1B2C3D4-1234-5678-9ABC-DEF012345678\r\n'), SYSTEM_UUID);
  assert.equal(parseSystemUuid(''), '');
});
