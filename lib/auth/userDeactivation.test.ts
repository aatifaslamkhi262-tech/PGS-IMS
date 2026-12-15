import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { hashPassword } from "./password";

vi.mock("@/lib/db", () => ({
  dbConnect: vi.fn().mockResolvedValue(undefined),
}));

const mockGetSession = vi.fn();
const mockCreateSession = vi.fn();
const mockDeleteSession = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  getSession: (...args: any[]) => mockGetSession(...args),
  createSession: (...args: any[]) => mockCreateSession(...args),
  deleteSession: (...args: any[]) => mockDeleteSession(...args),
}));

vi.mock("@/lib/security", () => ({
  checkLoginRateLimit: vi.fn().mockResolvedValue({ allowed: true, retryAfterSec: 0 }),
  clearLoginRateLimit: vi.fn().mockResolvedValue(undefined),
  safeServerError: vi.fn((_ctx: string, _err: any, fallback: string) => fallback),
}));

const mockUserFindById = vi.fn();
const mockUserFindOne = vi.fn();

vi.mock("@/models/User", () => ({
  User: {
    findById: (...args: any[]) => mockUserFindById(...args),
    findOne: (...args: any[]) => mockUserFindOne(...args),
  },
}));

import { verifyRole } from "./rbac";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { PATCH as userPATCH } from "@/app/api/users/[id]/route";

describe("User Login Block vs Full Deactivate", () => {
  const adminId = new Types.ObjectId().toString();
  const staffId = new Types.ObjectId().toString();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("verifyRole revokes session immediately when loginDisabled is true even if active is true", async () => {
    mockGetSession.mockResolvedValue({
      userId: staffId,
      username: "ahmed",
      role: "Salesman",
      expiresAt: Date.now() + 60_000,
    });

    mockUserFindById.mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          active: true,
          loginDisabled: true,
          role: "Salesman",
          username: "ahmed",
        }),
      }),
    });

    const result = await verifyRole(["Salesman", "Admin"]);
    expect(result.authenticated).toBe(false);
    expect(result.authorized).toBe(false);
    expect(result.status).toBe(401);
  });

  it("verifyRole allows active user with loginDisabled false/undefined", async () => {
    mockGetSession.mockResolvedValue({
      userId: staffId,
      username: "ahmed",
      role: "Salesman",
      expiresAt: Date.now() + 60_000,
    });

    mockUserFindById.mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          active: true,
          role: "Salesman",
          username: "ahmed",
        }),
      }),
    });

    const result = await verifyRole(["Salesman", "Admin"]);
    expect(result.authenticated).toBe(true);
    expect(result.authorized).toBe(true);
    expect(result.status).toBe(200);
  });

  it("login blocks loginDisabled user with 403 after password match, and 401 on wrong password", async () => {
    const pwHash = hashPassword("Secret123!");
    mockUserFindOne.mockResolvedValue({
      _id: new Types.ObjectId(staffId),
      username: "ahmed",
      role: "Salesman",
      passwordHash: pwHash,
      active: true,
      loginDisabled: true,
    });

    const wrongPassReq = new NextRequest("http://localhost/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "ahmed", password: "wrong" }),
    });
    const wrongPassRes = await loginPOST(wrongPassReq);
    expect(wrongPassRes.status).toBe(401);

    const rightPassReq = new NextRequest("http://localhost/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "ahmed", password: "Secret123!" }),
    });
    const rightPassRes = await loginPOST(rightPassReq);
    expect(rightPassRes.status).toBe(403);
    const body = await rightPassRes.json();
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/disabled/i);
  });

  it("PATCH /api/users/[id] supports BLOCK_LOGIN (keeps active: true), FULL_DEACTIVATE (sets active: false), and ACTIVATE", async () => {
    mockGetSession.mockResolvedValue({
      userId: adminId,
      username: "admin",
      role: "Admin",
      expiresAt: Date.now() + 60_000,
    });

    const targetDoc: any = {
      _id: new Types.ObjectId(staffId),
      name: "Ahmed",
      username: "ahmed",
      role: "Salesman",
      active: true,
      loginDisabled: false,
      passwordHash: hashPassword("staff-secret"),
      deactivationReason: "",
      deactivatedAt: null,
      deactivatedBy: "",
      save: vi.fn().mockResolvedValue(undefined),
    };

    const setupFindById = () => {
      mockUserFindById.mockImplementation((id: string) => {
        if (id === adminId) {
          return {
            select: vi.fn().mockReturnValue({
              lean: vi.fn().mockResolvedValue({
                active: true,
                loginDisabled: false,
                role: "Admin",
                username: "admin",
              }),
            }),
          };
        }
        // First call returns targetDoc, second call in route chains .select().populate()
        return Object.assign(Promise.resolve(targetDoc), {
          select: vi.fn().mockReturnValue({
            populate: vi.fn().mockResolvedValue(targetDoc),
          }),
        });
      });
    };

    setupFindById();

    // Missing reason rejected
    const missingReasonRes = await userPATCH(
      new NextRequest(`http://localhost/api/users/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "BLOCK_LOGIN", reason: "   " }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(missingReasonRes.status).toBe(400);

    const missingPasswordRes = await userPATCH(
      new NextRequest(`http://localhost/api/users/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "BLOCK_LOGIN", reason: "Policy violation" }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(missingPasswordRes.status).toBe(400);
    expect(targetDoc.save).not.toHaveBeenCalled();

    const wrongPasswordRes = await userPATCH(
      new NextRequest(`http://localhost/api/users/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "BLOCK_LOGIN",
          reason: "Policy violation",
          password: "wrong-password",
        }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(wrongPasswordRes.status).toBe(401);
    expect(targetDoc.save).not.toHaveBeenCalled();

    // Block login only
    const blockRes = await userPATCH(
      new NextRequest(`http://localhost/api/users/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "BLOCK_LOGIN",
          reason: "On field duty - cashier handles billing",
          password: "staff-secret",
        }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(blockRes.status).toBe(200);
    expect(targetDoc.active).toBe(true);
    expect(targetDoc.loginDisabled).toBe(true);
    expect(targetDoc.deactivationReason).toBe("On field duty - cashier handles billing");
    expect(targetDoc.deactivatedBy).toBe("admin");

    // Full deactivate
    const fullRes = await userPATCH(
      new NextRequest(`http://localhost/api/users/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "FULL_DEACTIVATE",
          reason: "Resigned from company",
          password: "staff-secret",
        }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(fullRes.status).toBe(200);
    expect(targetDoc.active).toBe(false);
    expect(targetDoc.loginDisabled).toBe(true);
    expect(targetDoc.deactivationReason).toBe("Resigned from company");

    // Activate back
    const activateRes = await userPATCH(
      new NextRequest(`http://localhost/api/users/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "ACTIVATE" }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(activateRes.status).toBe(200);
    expect(targetDoc.active).toBe(true);
    expect(targetDoc.loginDisabled).toBe(false);
    expect(targetDoc.deactivationReason).toBe("");
    expect(targetDoc.deactivatedAt).toBeNull();
    expect(targetDoc.deactivatedBy).toBe("");
  });

  it("PATCH /api/users/[id] prevents an admin from blocking or deactivating themselves", async () => {
    mockGetSession.mockResolvedValue({
      userId: adminId,
      username: "admin",
      role: "Admin",
      expiresAt: Date.now() + 60_000,
    });

    const selfDoc: any = {
      _id: new Types.ObjectId(adminId),
      username: "admin",
      role: "Admin",
      active: true,
      loginDisabled: false,
      save: vi.fn(),
    };

    mockUserFindById
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({
            active: true,
            loginDisabled: false,
            role: "Admin",
            username: "admin",
          }),
        }),
      })
      .mockResolvedValueOnce(selfDoc);

    const res = await userPATCH(
      new NextRequest(`http://localhost/api/users/${adminId}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "BLOCK_LOGIN", reason: "test" }),
      }),
      { params: Promise.resolve({ id: adminId }) }
    );
    expect(res.status).toBe(400);
    expect(selfDoc.save).not.toHaveBeenCalled();
  });
});
