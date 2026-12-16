import test from 'node:test';
import assert from 'node:assert/strict';
import { hashAccessCode, verifyAccessCode } from '../src/supabase/crypto.js';

test('verifyAccessCode accepts correct access code', async () => {
  const hash = hashAccessCode('MIND-TEST-99');
  const ok = await verifyAccessCode('MIND-TEST-99', hash);
  assert.equal(ok, true);
});

test('verifyAccessCode rejects incorrect access code', async () => {
  const hash = hashAccessCode('MIND-TEST-99');
  const ok = await verifyAccessCode('WRONG-CODE', hash);
  assert.equal(ok, false);
});

test('verifyAccessCode safely rejects invalid or malformed stored hashes', async () => {
  const malformed = [
    null,
    undefined,
    '',
    'plaintext',
    'bcrypt$abc$def',
    'scrypt$onlytwo',
    'scrypt$$abcd',
    'scrypt$salt$nothex!',
    'scrypt$salt$abcd', // wrong key length
  ];

  for (const bad of malformed) {
    const ok = await verifyAccessCode('ANY', bad);
    assert.equal(ok, false);
  }

  assert.equal(await verifyAccessCode(null, hashAccessCode('ABC')), false);
});

test('verifyAccessCode handles concurrent verifications accurately', async () => {
  const code = 'CONC-CODE-123';
  const hash = hashAccessCode(code);

  const checks = await Promise.all([
    ...Array.from({ length: 10 }, () => verifyAccessCode(code, hash)),
    ...Array.from({ length: 10 }, () => verifyAccessCode('BAD-CODE', hash)),
  ]);

  assert.deepEqual(checks.slice(0, 10), Array(10).fill(true));
  assert.deepEqual(checks.slice(10), Array(10).fill(false));
});

