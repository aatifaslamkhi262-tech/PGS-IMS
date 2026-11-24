import crypto from "crypto";
import { IdempotencyKey } from "@/models/IdempotencyKey";

export interface IdempotencyCheckResult {
  isDuplicate: boolean;
  statusCode?: number;
  responseBody?: any;
  error?: string;
}

const STALE_LOCK_MS = 2 * 60 * 1000; // Recover crashed PROCESSING locks after 2 minutes

export function computePayloadHash(payload: any): string {
  const str = typeof payload === "string" ? payload : JSON.stringify(payload || {});
  return crypto.createHash("sha256").update(str).digest("hex");
}

export function buildScopedIdempotencyKey(
  key: string,
  endpoint?: string,
  scopeUserId?: string
): string {
  const cleanKey = key.trim();
  const cleanEndpoint = endpoint?.trim();
  const cleanUser = scopeUserId?.trim();
  if (cleanEndpoint && cleanUser) {
    return `${cleanEndpoint}::${cleanUser}::${cleanKey}`;
  }
  if (cleanEndpoint) {
    return `${cleanEndpoint}::${cleanKey}`;
  }
  return cleanKey;
}

function isDuplicateKeyError(err: any): boolean {
  return err?.code === 11000 || /E11000/i.test(String(err?.message || ""));
}

/**
 * Atomically acquires an idempotency lock via unique insert (zero TOCTOU race).
 * Scoped by (endpoint, userId, key) and automatically recovers stale PROCESSING locks.
 */
export async function lockIdempotencyKey(
  key: string,
  requestPayload: any,
  endpoint: string,
  ttlHours: number = 24,
  scopeUserId?: string
): Promise<IdempotencyCheckResult> {
  if (!key || !key.trim()) {
    return { isDuplicate: false };
  }

  const cleanKey = key.trim();
  const scopedKey = buildScopedIdempotencyKey(cleanKey, endpoint, scopeUserId);
  const requestHash = computePayloadHash(requestPayload);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);
  const staleCutoff = new Date(now.getTime() - STALE_LOCK_MS);

  // 1. Atomic insert: MongoDB unique index on `key` guarantees only ONE concurrent worker wins
  try {
    await IdempotencyKey.create({
      key: scopedKey,
      rawKey: cleanKey,
      userId: scopeUserId?.trim() || undefined,
      requestHash,
      endpoint,
      status: "PROCESSING",
      startedAt: now,
      expiresAt,
    });
    return { isDuplicate: false };
  } catch (err: any) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
  }

  // 2. Key already exists — inspect existing lock state
  const existing = await IdempotencyKey.findOne({ key: scopedKey });
  if (!existing) {
    return {
      isDuplicate: true,
      statusCode: 409,
      error: "Concurrent request conflict detected. Please retry.",
    };
  }

  if (existing.requestHash !== requestHash) {
    return {
      isDuplicate: true,
      statusCode: 409,
      error: "Idempotency key payload mismatch. The same key cannot be used with different request parameters.",
    };
  }

  if (existing.status === "COMPLETED") {
    return {
      isDuplicate: true,
      statusCode: existing.statusCode || 200,
      responseBody: existing.responseBody,
    };
  }

  const startedAtMs = existing.startedAt ? new Date(existing.startedAt).getTime() : now.getTime();
  const isStaleProcessing =
    existing.status === "PROCESSING" && now.getTime() - startedAtMs > STALE_LOCK_MS;

  if (existing.status === "FAILED" || isStaleProcessing) {
    // Atomically reclaim FAILED or stale PROCESSING lock
    const reclaimed = await IdempotencyKey.findOneAndUpdate(
      {
        key: scopedKey,
        $or: [
          { status: "FAILED" },
          { status: "PROCESSING", startedAt: { $lt: staleCutoff } },
        ],
      },
      {
        $set: {
          status: "PROCESSING",
          requestHash,
          endpoint,
          startedAt: now,
          expiresAt,
        },
        $unset: { completedAt: "" },
      },
      { returnDocument: "after" }
    );

    if (reclaimed) {
      return { isDuplicate: false };
    }
  }

  return {
    isDuplicate: true,
    statusCode: 409,
    error: "A request with this idempotency key is currently processing. Please wait for completion.",
  };
}

/**
 * Saves completed response against an idempotency key.
 */
export async function completeIdempotencyKey(
  key: string,
  statusCode: number,
  responseBody: any,
  endpoint?: string,
  scopeUserId?: string
) {
  if (!key || !key.trim()) return;

  const cleanKey = key.trim();
  const filter = endpoint
    ? { key: buildScopedIdempotencyKey(cleanKey, endpoint, scopeUserId) }
    : { $or: [{ key: cleanKey }, { rawKey: cleanKey }] };

  await IdempotencyKey.findOneAndUpdate(filter, {
    status: "COMPLETED",
    statusCode,
    responseBody,
    completedAt: new Date(),
  });
}

/**
 * Releases or marks idempotency key as FAILED if execution encountered an error.
 */
export async function failIdempotencyKey(
  key: string,
  endpoint?: string,
  scopeUserId?: string
) {
  if (!key || !key.trim()) return;

  const cleanKey = key.trim();
  const filter = endpoint
    ? { key: buildScopedIdempotencyKey(cleanKey, endpoint, scopeUserId) }
    : { $or: [{ key: cleanKey }, { rawKey: cleanKey }] };

  await IdempotencyKey.findOneAndUpdate(filter, {
    status: "FAILED",
    completedAt: new Date(),
  });
}
