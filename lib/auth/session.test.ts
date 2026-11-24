import crypto from "crypto";
import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, needsPasswordRehash } from "./password";
import { signToken, verifyToken, SessionPayload } from "./session";

describe("Password Cryptography", () => {
  it("should generate a secure v2 hash using PBKDF2 (>= 210,000 iterations)", () => {
    const password = "SuperSecretPassword123";
    const hashedPassword = hashPassword(password);

    // Hash format: v2:210000:salt:hash_hex
    const [version, iterations, salt, hash] = hashedPassword.split(":");
    expect(version).toBe("v2");
    expect(Number(iterations)).toBeGreaterThanOrEqual(210000);
    expect(salt).toHaveLength(32); // 16 bytes in hex = 32 chars
    expect(hash).toHaveLength(128); // 64 bytes in hex = 128 chars
    expect(needsPasswordRehash(hashedPassword)).toBe(false);
  });

  it("should verify legacy 10k PBKDF2 hashes for backward compatibility and flag rehash", () => {
    const salt = crypto.randomBytes(16).toString("hex");
    const legacyHash = `${salt}:${crypto.pbkdf2Sync("legacyPass", salt, 10000, 64, "sha512").toString("hex")}`;

    expect(verifyPassword("legacyPass", legacyHash)).toBe(true);
    expect(verifyPassword("wrongPass", legacyHash)).toBe(false);
    expect(needsPasswordRehash(legacyHash)).toBe(true);
  });

  it("should verify correct password", () => {
    const password = "myPassword";
    const hashedPassword = hashPassword(password);
    
    expect(verifyPassword(password, hashedPassword)).toBe(true);
    expect(verifyPassword("wrongPassword", hashedPassword)).toBe(false);
  });

  it("should fail gracefully on invalid stored formats", () => {
    expect(verifyPassword("password", "invalid-hash-string")).toBe(false);
    expect(verifyPassword("password", "")).toBe(false);
  });
});

describe("Cryptographic JWT Session Token", () => {
  const mockPayload: SessionPayload = {
    userId: "user-12345",
    username: "warehouse-staff",
    role: "Warehouse",
    expiresAt: Date.now() + 10000,
  };

  it("should sign and verify valid session token", async () => {
    const token = await signToken(mockPayload);
    expect(token).toContain(".");
    
    const verified = await verifyToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.userId).toBe(mockPayload.userId);
    expect(verified?.username).toBe(mockPayload.username);
    expect(verified?.role).toBe(mockPayload.role);
  });

  it("should reject tampered payload data", async () => {
    const token = await signToken(mockPayload);
    const parts = token.split(".");
    
    // Change first letter of payload Base64
    const originalPayload = parts[0];
    const tamperedPayload = "A" + originalPayload.substring(1);
    const tamperedToken = `${tamperedPayload}.${parts[1]}`;
    
    const verified = await verifyToken(tamperedToken);
    expect(verified).toBeNull();
  });

  it("should reject expired session tokens", async () => {
    const expiredPayload: SessionPayload = {
      ...mockPayload,
      expiresAt: Date.now() - 1000, // expired 1s ago
    };
    
    const token = await signToken(expiredPayload);
    const verified = await verifyToken(token);
    expect(verified).toBeNull();
  });
});
