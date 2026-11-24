import crypto from "crypto";

const DEV_ONLY_HR_ENCRYPTION_KEY = "dev-only-pgs-ims-hr-encryption-key-not-for-production";

function deriveAesKey(seed: string): Buffer {
  return crypto.createHash("sha256").update(seed).digest();
}

function getEncryptionKey(): Buffer {
  // Never fall back to SESSION_SECRET so rotating session secrets cannot break CNIC decryption
  const configured = process.env.HR_ENCRYPTION_KEY?.trim();
  if (configured) {
    return deriveAesKey(configured);
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("SECURITY CONFIG ERROR: HR_ENCRYPTION_KEY environment variable is required in production.");
  }
  return deriveAesKey(DEV_ONLY_HR_ENCRYPTION_KEY);
}

function decryptWithKey(ivHex: string, tagHex: string, dataHex: string, key: Buffer): string {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return formatCNIC(decrypted.toString("utf8"));
}

/**
 * Encrypts sensitive CNIC string using AES-256-GCM.
 */
export function encryptCNIC(plainCnic: string): string {
  const cleaned = plainCnic.replace(/[^0-9]/g, "");
  if (!cleaned) return "";

  const iv = crypto.randomBytes(12);
  const key = getEncryptionKey();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(cleaned, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts AES-256-GCM encrypted CNIC for authorized Admin/HR view.
 * Supports optional HR_ENCRYPTION_LEGACY_KEY for zero-downtime key rotation.
 */
export function decryptCNIC(encryptedPayload?: string): string {
  if (!encryptedPayload) return "";
  const parts = encryptedPayload.split(":");
  if (parts.length !== 3) return "";
  const [ivHex, tagHex, dataHex] = parts;

  try {
    return decryptWithKey(ivHex, tagHex, dataHex, getEncryptionKey());
  } catch {
    const legacySeed = process.env.HR_ENCRYPTION_LEGACY_KEY?.trim();
    if (legacySeed) {
      try {
        return decryptWithKey(ivHex, tagHex, dataHex, deriveAesKey(legacySeed));
      } catch {
        return "";
      }
    }
    return "";
  }
}

export function formatCNIC(digitsOnly: string): string {
  const d = digitsOnly.replace(/[^0-9]/g, "");
  if (d.length === 13) {
    return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
  }
  return digitsOnly;
}

/**
 * Creates a masked CNIC display string e.g. *****-****123-4
 */
export function maskCNIC(plainCnic: string): string {
  const d = plainCnic.replace(/[^0-9]/g, "");
  if (!d) return "";
  if (d.length >= 4) {
    const last4 = d.slice(-4);
    return `*****-****${last4.slice(0, 3)}-${last4.slice(3)}`;
  }
  return "*****-*******-*";
}

/**
 * Generates an unguessable random Card UID (not sequential).
 * Format: CRD-XXXXXXXX (8 random uppercase hex/alphanumeric characters)
 */
export function generateCardUid(): string {
  const randomHex = crypto.randomBytes(5).toString("hex").toUpperCase();
  return `CRD-${randomHex}`;
}

const PIN_CURRENT_ITERATIONS = 210000;
const PIN_LEGACY_ITERATIONS = 10000;

/**
 * Hashes a 4-digit backup PIN using PBKDF2-SHA256 (strong iteration count).
 * Format: v2:<iterations>:<salt>:<hexHash>
 */
export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .pbkdf2Sync(pin.trim(), salt, PIN_CURRENT_ITERATIONS, 32, "sha256")
    .toString("hex");
  return `v2:${PIN_CURRENT_ITERATIONS}:${salt}:${derived}`;
}

/**
 * Verifies a 4-digit backup PIN against stored hash (supports v2 and legacy 10k hashes) in constant time.
 */
export function verifyPin(pin: string, storedHash?: string): boolean {
  if (!storedHash || !pin) return false;
  const parts = storedHash.split(":");
  let iterations = PIN_LEGACY_ITERATIONS;
  let salt = "";
  let originalHex = "";

  if (parts.length === 4 && parts[0] === "v2") {
    iterations = parseInt(parts[1], 10);
    salt = parts[2];
    originalHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 2000000) {
      return false;
    }
  } else if (parts.length === 2) {
    [salt, originalHex] = parts;
  } else {
    return false;
  }

  if (!salt || !originalHex) return false;
  const derivedBuf = crypto.pbkdf2Sync(pin.trim(), salt, iterations, 32, "sha256");
  try {
    const originalBuf = Buffer.from(originalHex, "hex");
    if (originalBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(originalBuf, derivedBuf);
  } catch {
    return false;
  }
}

