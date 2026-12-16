import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkRateLimitBucket,
  evaluateLoginRateLimit,
  getClientIp,
  resetLoginRateLimiter,
} from '../src/supabase/routes/auth.js';

test('allows 120 different teams sharing one public NAT IP', () => {
  resetLoginRateLimiter();
  const sharedIp = '203.0.113.10';
  const now = 1_700_000_000_000;

  for (let i = 1; i <= 120; i += 1) {
    const teamCode = `MIND-${String(i).padStart(3, '0')}`;
    const result = evaluateLoginRateLimit({ ipAddress: sharedIp, teamCode, now });
    assert.equal(result.allowed, true, `Expected team ${teamCode} to be allowed`);
  }
});

test('blocks repeated failed attempts for a single team with Retry-After', () => {
  resetLoginRateLimiter();
  const now = 1_700_000_000_000;

  for (let i = 1; i <= 10; i += 1) {
    const res = evaluateLoginRateLimit({ ipAddress: '203.0.113.10', teamCode: 'MIND-001', now });
    assert.equal(res.allowed, true);
  }

  const blocked = evaluateLoginRateLimit({ ipAddress: '203.0.113.10', teamCode: 'MIND-001', now });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1 && blocked.retryAfterSeconds <= 60);
});

test('blocks excessive requests from one IP above 250', () => {
  resetLoginRateLimiter();
  const floodIp = '198.51.100.77';
  const now = 1_700_000_000_000;

  for (let i = 1; i <= 250; i += 1) {
    const res = evaluateLoginRateLimit({
      ipAddress: floodIp,
      teamCode: `TEAM-${i}`,
      now,
    });
    assert.equal(res.allowed, true);
  }

  const blocked = evaluateLoginRateLimit({
    ipAddress: floodIp,
    teamCode: 'TEAM-251',
    now,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
});

test('isolates rate-limit buckets across different IPs and ignores untrusted X-Forwarded-For', () => {
  resetLoginRateLimiter();
  const prevTrust = process.env.TRUST_PROXY;

  try {
    delete process.env.TRUST_PROXY;
    const spoofedReq = {
      headers: { 'x-forwarded-for': '198.51.100.99' },
      socket: { remoteAddress: '192.0.2.5' },
    };
    assert.equal(getClientIp(spoofedReq), '192.0.2.5');

    process.env.TRUST_PROXY = 'true';
    assert.equal(getClientIp(spoofedReq), '198.51.100.99');

    const now = 1_700_000_000_000;
    for (let i = 1; i <= 250; i += 1) {
      evaluateLoginRateLimit({ ipAddress: '192.0.2.5', teamCode: `A-${i}`, now });
    }
    const ip1Blocked = evaluateLoginRateLimit({ ipAddress: '192.0.2.5', teamCode: 'A-251', now });
    const ip2Allowed = evaluateLoginRateLimit({ ipAddress: '192.0.2.6', teamCode: 'B-1', now });

    assert.equal(ip1Blocked.allowed, false);
    assert.equal(ip2Allowed.allowed, true);
  } finally {
    if (prevTrust === undefined) {
      delete process.env.TRUST_PROXY;
    } else {
      process.env.TRUST_PROXY = prevTrust;
    }
  }
});

test('resets rate-limit bucket after window expires', () => {
  resetLoginRateLimiter();
  const start = 1_700_000_000_000;

  for (let i = 1; i <= 10; i += 1) {
    assert.equal(checkRateLimitBucket('team:MIND-001', 10, start, 60_000).allowed, true);
  }
  assert.equal(checkRateLimitBucket('team:MIND-001', 10, start + 5_000, 60_000).allowed, false);
  assert.equal(checkRateLimitBucket('team:MIND-001', 10, start + 60_000, 60_000).allowed, true);
});

