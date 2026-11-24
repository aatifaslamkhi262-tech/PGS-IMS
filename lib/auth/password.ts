import crypto from "crypto";

const CURRENT_ITERATIONS = 210000;
const LEGACY_ITERATIONS = 10000;
const KEY_LENGTH = 64;
const DIGEST = "sha512";

/**
 * Hash a password using PBKDF2-SHA512 (OWASP >= 210,000 iterations) with a unique salt.
 * Format: v2:<iterations>:<salt>:<hexHash>
 */
export function hashPassword(password: string, salt = crypto.randomBytes(16).toString("hex")): string {
  const hash = crypto
    .pbkdf2Sync(password, salt, CURRENT_ITERATIONS, KEY_LENGTH, DIGEST)
    .toString("hex");
  return `v2:${CURRENT_ITERATIONS}:${salt}:${hash}`;
}

/**
 * Check if a stored password hash uses legacy iteration count and should be upgraded on login.
 */
export function needsPasswordRehash(storedHash: string): boolean {
  return !storedHash.startsWith(`v2:${CURRENT_ITERATIONS}:`);
}

/**
 * Constant-time verification of a plaintext password against a stored PBKDF2 hash.
 * Supports both current (v2:iterations:salt:hash) and legacy (salt:hash @ 10k) formats.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    if (!password || !storedHash || typeof password !== "string" || typeof storedHash !== "string") {
      return false;
    }

    const parts = storedHash.split(":");
    let iterations = LEGACY_ITERATIONS;
    let salt = "";
    let expectedHex = "";

    if (parts.length === 4 && parts[0] === "v2") {
      iterations = parseInt(parts[1], 10);
      salt = parts[2];
      expectedHex = parts[3];
      if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 2000000) {
        return false;
      }
    } else if (parts.length === 2) {
      [salt, expectedHex] = parts;
    } else {
      return false;
    }

    if (!salt || !expectedHex) return false;

    const derivedBuf = crypto.pbkdf2Sync(password, salt, iterations, KEY_LENGTH, DIGEST);
    const expectedBuf = Buffer.from(expectedHex, "hex");
    if (derivedBuf.length !== expectedBuf.length) return false;

    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}
