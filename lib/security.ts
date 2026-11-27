/**
 * Shared application security utilities:
 * - Regex escaping & length capping (ReDoS prevention)
 * - HTML & JS string escaping (XSS prevention)
 * - Image magic-byte validation (MIME spoofing / SVG XSS prevention)
 * - Safe pagination clamping
 * - Client-safe 500 error sanitization
 * - Login rate limiting (Upstash Redis with in-memory fallback)
 */

export function escapeRegex(input: string, maxLen = 100): string {
  const trimmed = String(input || "").trim().slice(0, maxLen);
  return trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildSafeRegex(input: string, flags = "i", maxLen = 100): RegExp {
  return new RegExp(escapeRegex(input, maxLen), flags);
}

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeJsString(input: unknown): string {
  return JSON.stringify(String(input ?? "")).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

export function sanitizeImageUrl(url: unknown): string {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw)) return raw;
  return "";
}

export function validateImageMagicBytes(
  buffer: Buffer
): { valid: boolean; mime?: "image/png" | "image/jpeg" | "image/webp" } {
  if (!buffer || buffer.length < 12) return { valid: false };

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { valid: true, mime: "image/png" };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, mime: "image/jpeg" };
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { valid: true, mime: "image/webp" };
  }

  return { valid: false };
}

export function clampPagination(
  pageRaw: string | null | undefined,
  limitRaw: string | null | undefined,
  defaultLimit = 50,
  maxLimit = 100
): { page: number; limit: number; skip: number } {
  const parsedPage = parseInt(String(pageRaw || "1"), 10);
  const parsedLimit = parseInt(String(limitRaw || String(defaultLimit)), 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(maxLimit, parsedLimit)
      : Math.min(maxLimit, defaultLimit);
  return { page, limit, skip: (page - 1) * limit };
}

export function safeServerError(context: string, error: unknown, fallbackMessage: string): string {
  console.error(`[${context}]`, error);
  return fallbackMessage;
}

// --- Sliding-Window Login Rate Limiter (Upstash Redis + in-memory fallback) ---
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_MAX_ATTEMPTS = 10;

interface RateEntry {
  count: number;
  resetAt: number;
}
const memoryLoginAttempts = new Map<string, RateEntry>();

export async function checkLoginRateLimit(
  key: string
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const windowSec = Math.ceil(LOGIN_WINDOW_MS / 1000);
  const redisKey = `pgs:rl:login:${key}`;

  if (redisUrl && redisToken) {
    try {
      const res = await fetch(`${redisUrl}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          ["INCR", redisKey],
          ["EXPIRE", redisKey, windowSec, "NX"],
          ["TTL", redisKey],
        ]),
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const data = (await res.json()) as Array<{ result: number }>;
        const count = Number(data?.[0]?.result || 0);
        const ttl = Number(data?.[2]?.result || windowSec);
        if (count > LOGIN_MAX_ATTEMPTS) {
          return { allowed: false, retryAfterSec: Math.max(1, ttl) };
        }
        return { allowed: true, retryAfterSec: 0 };
      }
    } catch {
      // Fall through to in-memory limiter if Redis is unavailable
    }
  }

  const now = Date.now();
  // Prune expired entries on long-running Node processes to prevent unbounded Map growth
  if (memoryLoginAttempts.size > 1000) {
    for (const [k, entry] of memoryLoginAttempts.entries()) {
      if (now > entry.resetAt) {
        memoryLoginAttempts.delete(k);
      }
    }
  }
  const existing = memoryLoginAttempts.get(key);
  if (!existing || now > existing.resetAt) {
    memoryLoginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }

  existing.count += 1;
  if (existing.count > LOGIN_MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export async function clearLoginRateLimit(key: string): Promise<void> {
  memoryLoginAttempts.delete(key);
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl && redisToken) {
    try {
      await fetch(`${redisUrl}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([["DEL", `pgs:rl:login:${key}`]]),
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      // Ignore cleanup failures
    }
  }
}
