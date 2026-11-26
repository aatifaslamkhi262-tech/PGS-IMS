import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { User } from "@/models/User";
import { getSession, SessionPayload } from "./session";

export interface AuthResult {
  authenticated: boolean;
  authorized: boolean;
  user?: SessionPayload;
  status: number;
  error?: string;
}

/**
 * Server-side RBAC verification helper.
 * Validates session cryptographically, checks live account active/role status in DB
 * (so deactivated/demoted staff lose access immediately), and verifies role permissions.
 */
export async function verifyRole(allowedRoles: string[]): Promise<AuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      authenticated: false,
      authorized: false,
      status: 401,
      error: "Unauthenticated. Please log in.",
    };
  }

  let effectiveUser: SessionPayload = session;

  // Enforce real-time revocation & live role lookup from MongoDB
  if (Types.ObjectId.isValid(session.userId)) {
    await dbConnect();
    const dbUser = await User.findById(session.userId)
      .select("active loginDisabled role username")
      .lean();

    if (!dbUser || !dbUser.active || dbUser.loginDisabled) {
      return {
        authenticated: false,
        authorized: false,
        status: 401,
        error:
          dbUser?.active && dbUser?.loginDisabled
            ? "Session revoked: login access is disabled for this account."
            : "Session revoked: user account is inactive or no longer exists.",
      };
    }

    effectiveUser = {
      ...session,
      role: dbUser.role,
      username: dbUser.username || session.username,
    };
  }

  if (!allowedRoles.includes(effectiveUser.role)) {
    return {
      authenticated: true,
      authorized: false,
      user: effectiveUser,
      status: 403,
      error: `Access Denied. Required roles: [${allowedRoles.join(", ")}]. Your role: ${effectiveUser.role}`,
    };
  }

  return {
    authenticated: true,
    authorized: true,
    user: effectiveUser,
    status: 200,
  };
}
