import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const ACCESS_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SCRYPT_KEY_BYTES = 64;
const SCRYPT_SALT_BYTES = 16;

export function hashAccessCode(accessCode) {
  if (typeof accessCode !== 'string' || accessCode.length === 0) {
    throw new TypeError('accessCode must be a non-empty string');
  }
  const saltHex = crypto.randomBytes(SCRYPT_SALT_BYTES).toString('hex');
  const derivedKeyHex = crypto
    .scryptSync(accessCode, saltHex, SCRYPT_KEY_BYTES)
    .toString('hex');
  return `scrypt$${saltHex}$${derivedKeyHex}`;
}

export async function verifyAccessCode(accessCode, storedHash) {
  if (typeof accessCode !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, saltHex, keyHex] = parts;
  if (!saltHex || !keyHex || keyHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(keyHex)) {
    return false;
  }

  try {
    const expectedKey = Buffer.from(keyHex, 'hex');
    if (expectedKey.length !== SCRYPT_KEY_BYTES) {
      return false;
    }
    const derivedKey = await scryptAsync(accessCode, saltHex, SCRYPT_KEY_BYTES);
    if (expectedKey.length !== derivedKey.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedKey, derivedKey);
  } catch {
    return false;
  }
}

export function hashSessionToken(token) {
  if (typeof token !== 'string' || token.length === 0) {
    throw new TypeError('token must be a non-empty string');
  }
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function timingSafeEqualHex(hexA, hexB) {
  if (typeof hexA !== 'string' || typeof hexB !== 'string') {
    return false;
  }
  try {
    const bufA = Buffer.from(hexA, 'hex');
    const bufB = Buffer.from(hexB, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) {
      return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function generateAccessCode(length = 10) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ACCESS_CODE_ALPHABET[crypto.randomInt(0, ACCESS_CODE_ALPHABET.length)];
  }
  return code;
}

export function parseEncryptionKey(rawKey) {
  if (typeof rawKey !== 'string' || !rawKey.trim()) {
    throw new Error('Missing GMAIL_TOKEN_ENCRYPTION_KEY');
  }

  const trimmed = rawKey.trim();
  let keyBuffer;
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    keyBuffer = Buffer.from(trimmed, 'hex');
  } else {
    keyBuffer = Buffer.from(trimmed, 'base64');
  }

  if (keyBuffer.length !== 32) {
    throw new Error('GMAIL_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64)');
  }

  return keyBuffer;
}

export function encryptSecret(plaintext, rawKey) {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new TypeError('plaintext must be a non-empty string');
  }
  const key = parseEncryptionKey(rawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `aes256gcm$${iv.toString('hex')}$${authTag.toString('hex')}$${encrypted.toString('hex')}`;
}

export function decryptSecret(payload, rawKey) {
  if (typeof payload !== 'string') {
    throw new Error('Invalid encrypted payload');
  }
  const parts = payload.split('$');
  if (parts.length !== 4 || parts[0] !== 'aes256gcm') {
    throw new Error('Unsupported encrypted payload format');
  }

  const [, ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Malformed encrypted payload');
  }

  const key = parseEncryptionKey(rawKey);
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const encrypted = Buffer.from(dataHex, 'hex');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Invalid AES-256-GCM parameters');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

