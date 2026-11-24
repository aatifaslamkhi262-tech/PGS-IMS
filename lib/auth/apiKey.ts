import crypto from "crypto";
import { NextRequest } from "next/server";

function constantTimeKeyMatch(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

export function verifyApiKey(req: NextRequest): { authorized: boolean; error?: string } {
  const configuredApiKey = process.env.ECOMMERCE_API_KEY?.trim();
  if (!configuredApiKey) {
    return {
      authorized: false,
      error: "Server configuration error: ECOMMERCE_API_KEY is not configured.",
    };
  }

  const rawHeader = req.headers.get("x-api-key") || req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const reqApiKey = rawHeader?.trim();

  if (!reqApiKey || !constantTimeKeyMatch(reqApiKey, configuredApiKey)) {
    return {
      authorized: false,
      error: "Unauthorized: Invalid or missing x-api-key header.",
    };
  }

  return { authorized: true };
}
