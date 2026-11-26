import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { User } from "@/models/User";
import { verifyPassword, hashPassword, needsPasswordRehash } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { checkLoginRateLimit, clearLoginRateLimit, safeServerError } from "@/lib/security";

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const body = await req.json().catch(() => ({}));
    const { username, password } = body;

    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      !username.trim() ||
      !password
    ) {
      return NextResponse.json(
        { success: false, error: "Username and password are required." },
        { status: 400 }
      );
    }

    const cleanUsername = username.toLowerCase().trim();
    const clientIp =
      (req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "unknown")
        .split(",")[0]
        .trim();
    const rateKey = `${clientIp}:${cleanUsername}`;
    const rateCheck = await checkLoginRateLimit(rateKey);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many login attempts. Please try again in ${Math.ceil(rateCheck.retryAfterSec / 60)} minute(s).`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateCheck.retryAfterSec) },
        }
      );
    }

    // Find user (lowercase match) — never auto-seed weak default credentials in login
    const user = await User.findOne({ username: cleanUsername });
    if (!user || !user.active) {
      return NextResponse.json(
        { success: false, error: "Invalid username or password." },
        { status: 401 }
      );
    }

    // Verify PBKDF2 hash
    const isMatch = verifyPassword(password, user.passwordHash);
    if (!isMatch) {
      return NextResponse.json(
        { success: false, error: "Invalid username or password." },
        { status: 401 }
      );
    }

    if (user.loginDisabled) {
      return NextResponse.json(
        { success: false, error: "Login access is disabled for this account. Please contact Admin." },
        { status: 403 }
      );
    }

    // Clear rate-limit counter on successful login and transparently upgrade legacy 10k hashes
    await clearLoginRateLimit(rateKey);
    if (needsPasswordRehash(user.passwordHash)) {
      user.passwordHash = hashPassword(password);
      await user.save().catch(() => {});
    }

    // Establish cryptographic HTTP-only cookie
    const session = await createSession(user._id.toString(), user.username, user.role);

    return NextResponse.json({
      success: true,
      message: "Login successful.",
      data: {
        userId: session.userId,
        username: session.username,
        role: session.role,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/auth/login", error, "Failed to log in.") },
      { status: 500 }
    );
  }
}
