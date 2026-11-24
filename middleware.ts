import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyToken } from "@/lib/auth/session";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  return response;
}

function isSameOriginRequest(request: NextRequest): boolean {
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (!host) return true;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  return true;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 0. Handle OPTIONS Preflight CORS Requests for /api/public
  if (request.method === "OPTIONS" && pathname.startsWith("/api/public")) {
    return new NextResponse(null, {
      status: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key, x-idempotency-key",
      },
    });
  }

  const isApiRoute = pathname.startsWith("/api");

  // 1. Bypass non-API static assets, login page, and public ecommerce API endpoints
  // SECURITY: Never bypass /api/* routes based on file extensions (.png, .html, etc.)
  if (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    (!isApiRoute &&
      !pathname.startsWith("/card/") &&
      /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|eot)$/i.test(pathname)) ||
    pathname.startsWith("/api/public") ||
    pathname === "/api/auth/login" ||
    pathname === "/login"
  ) {
    return applySecurityHeaders(NextResponse.next());
  }

  // 2. CSRF Origin/Referer validation for state-changing non-public API requests
  if (isApiRoute && STATE_CHANGING_METHODS.has(request.method) && !isSameOriginRequest(request)) {
    return applySecurityHeaders(
      NextResponse.json(
        { success: false, error: "Cross-origin request blocked." },
        { status: 403 }
      )
    );
  }

  // 3. Extract and verify session cookie
  const sessionCookie = request.cookies.get("pgs_session")?.value;
  const verifiedSession = sessionCookie ? await verifyToken(sessionCookie) : null;

  // 4. Block access if unauthenticated
  if (!verifiedSession) {
    if (isApiRoute) {
      return applySecurityHeaders(
        NextResponse.json(
          { success: false, error: "Unauthenticated. Please log in." },
          { status: 401 }
        )
      );
    }
    const loginUrl = new URL("/login", request.url);
    return applySecurityHeaders(NextResponse.redirect(loginUrl));
  }

  // 5. Enforce strict route lock for Gate Guard / Security role (Kiosk screen only)
  if (verifiedSession.role === "Guard" || verifiedSession.role === "Security") {
    if (isApiRoute) {
      const allowedGuardApis = [
        "/api/auth/",
        "/api/hr/kiosk",
        "/api/locations",
      ];
      const isAllowedApi = allowedGuardApis.some((prefix) =>
        pathname.startsWith(prefix)
      );
      if (!isAllowedApi) {
        return applySecurityHeaders(
          NextResponse.json(
            {
              success: false,
              error: "Access Denied. Gate Guard account is restricted to Kiosk operations only.",
            },
            { status: 403 }
          )
        );
      }
      return applySecurityHeaders(NextResponse.next());
    }

    if (pathname !== "/guard/kiosk") {
      const kioskUrl = new URL("/guard/kiosk", request.url);
      return applySecurityHeaders(NextResponse.redirect(kioskUrl));
    }
  }

  // 6. Proceed to destination route
  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: [
    // Always run middleware on all /api/* routes and all app pages (never skip /api/* by extension)
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff2?|ttf|eot)$).*)",
    "/card/:path*",
  ],
};
