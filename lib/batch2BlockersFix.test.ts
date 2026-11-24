import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import mongoose, { Types } from "mongoose";

vi.mock("@/lib/db", () => ({
  dbConnect: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/lib/redis", () => ({
  invalidateStorefrontCache: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/averageCostEngine", () => ({
  updateAverageCostOnIntake: vi.fn(),
  getPoolAverageCost: vi.fn().mockResolvedValue(6000),
  deductInventoryWithAverageCost: vi.fn().mockResolvedValue({
    remainingQty: 4,
    unitCost: 6000,
    totalCost: 6000,
  }),
}));

vi.mock("@/lib/customerLedgerEngine", () => ({
  recordCustomerLedgerEntry: vi.fn().mockResolvedValue({}),
}));

import { signToken, verifyToken } from "@/lib/auth/session";
import { verifyApiKey } from "@/lib/auth/apiKey";
import { encryptCNIC, decryptCNIC } from "@/lib/hr/crypto";
import { lockIdempotencyKey, buildScopedIdempotencyKey } from "@/lib/idempotencyEngine";
import { completeSale } from "@/lib/salesEngine";
import { recordPayment } from "@/lib/paymentEngine";
import { executeDirectReject, syncUnrestoredCancelledTransfers } from "@/lib/stockTransfer";
import { PUT as updateTransferPUT } from "@/app/api/transfers/[id]/route";
import { POST as liveSyncPOST } from "@/app/api/inventory/live-sync/route";
import * as rbac from "@/lib/auth/rbac";
import * as pricing from "@/lib/pricing";
import * as redis from "@/lib/redis";
import * as averageCostEngine from "@/lib/averageCostEngine";
import * as customerLedgerEngine from "@/lib/customerLedgerEngine";
import { IdempotencyKey } from "@/models/IdempotencyKey";
import { Sale } from "@/models/Sale";
import { Invoice } from "@/models/Invoice";
import { Payment } from "@/models/Payment";
import { Customer } from "@/models/Customer";
import { Product } from "@/models/Product";
import { Location } from "@/models/Location";
import { Inventory } from "@/models/Inventory";
import { SerialNumber } from "@/models/SerialNumber";
import { CashSession } from "@/models/CashSession";
import { InventoryMovement } from "@/models/InventoryMovement";
import { StockTransfer } from "@/models/StockTransfer";

describe("Batch 2 Security & Financial Blocker Fixes (#2, #5, #9, #11)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(redis, "invalidateStorefrontCache").mockResolvedValue(undefined);
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  describe("Blocker #2 — Secrets, Expiry Bypass & API Key Hardening", () => {
    it("rejects session tokens with missing or zero expiresAt", async () => {
      const badToken = await signToken({
        userId: "u1",
        username: "admin",
        role: "Admin",
        expiresAt: 0,
      });
      expect(await verifyToken(badToken)).toBeNull();
    });

    it("fails closed in verifyApiKey when ECOMMERCE_API_KEY is unset and validates via constant-time compare", () => {
      delete process.env.ECOMMERCE_API_KEY;
      const reqMissingEnv: any = {
        headers: new Headers({ "x-api-key": "pgs_ecommerce_secret_key_2026" }),
      };
      expect(verifyApiKey(reqMissingEnv).authorized).toBe(false);

      process.env.ECOMMERCE_API_KEY = "super-strong-prod-key-999";
      const reqWrong: any = {
        headers: new Headers({ "x-api-key": "wrong-key" }),
      };
      const reqRight: any = {
        headers: new Headers({ "x-api-key": "super-strong-prod-key-999" }),
      };
      expect(verifyApiKey(reqWrong).authorized).toBe(false);
      expect(verifyApiKey(reqRight).authorized).toBe(true);
    });

    it("decouples HR_ENCRYPTION_KEY from SESSION_SECRET and supports HR_ENCRYPTION_LEGACY_KEY rotation", () => {
      process.env.HR_ENCRYPTION_KEY = "old-hr-key-v1";
      process.env.SESSION_SECRET = "session-secret-A";
      const cipher = encryptCNIC("61101-1234567-3");

      // Rotating SESSION_SECRET must NOT affect CNIC decryption
      process.env.SESSION_SECRET = "session-secret-B";
      expect(decryptCNIC(cipher)).toBe("61101-1234567-3");

      // Rotating HR_ENCRYPTION_KEY with HR_ENCRYPTION_LEGACY_KEY preserves old CNICs
      process.env.HR_ENCRYPTION_LEGACY_KEY = "old-hr-key-v1";
      process.env.HR_ENCRYPTION_KEY = "new-hr-key-v2";
      expect(decryptCNIC(cipher)).toBe("61101-1234567-3");
    });
  });

  describe("Blocker #5 — CUSTOMER_ADVANCE Infinite Credit & 2x Advance Deposit Fixes", () => {
    it("recordPayment with CUSTOMER_ADVANCE does NOT post a bogus ADVANCE_DEPOSIT", async () => {
      vi.spyOn(Payment, "countDocuments").mockResolvedValue(0 as any);
      vi.spyOn(Payment.prototype, "save").mockImplementation(function (this: any) {
        this._id = new Types.ObjectId();
        return Promise.resolve(this);
      });

      await recordPayment({
        locationId: new Types.ObjectId().toString(),
        customerId: new Types.ObjectId().toString(),
        paymentMethod: "CUSTOMER_ADVANCE",
        amount: 20000,
        receivedBy: "cashier1",
      });

      expect(customerLedgerEngine.recordCustomerLedgerEntry).not.toHaveBeenCalled();
    });

    it("completeSale rejects CUSTOMER_ADVANCE exceeding customer.advanceBalance and does not re-credit advance on PAYMENT", async () => {
      const saleObjId = new Types.ObjectId();
      const locId = new Types.ObjectId();
      const prodId = new Types.ObjectId();
      const custId = new Types.ObjectId();

      const mockSale: any = {
        _id: saleObjId,
        saleNumber: "SALE-ADV-001",
        location: locId,
        locationName: "Warehouse",
        customer: custId,
        customerName: "Ali",
        status: "CHECKOUT",
        subtotal: 10000,
        discountAmount: 0,
        taxAmount: 0,
        deliveryCharges: 0,
        additionalCharges: 0,
        totalAmount: 10000,
        items: [
          {
            product: prodId,
            productName: "PS5 Controller",
            sku: "CTRL-1",
            condition: "New",
            quantity: 1,
            unitCost: 6000,
            unitPrice: 10000,
            lineTotal: 10000,
          },
        ],
        save: vi.fn().mockResolvedValue(true),
      };

      vi.spyOn(Sale, "findById").mockReturnValue({
        session: vi.fn().mockResolvedValue(mockSale),
        then: (res: any) => Promise.resolve(mockSale).then(res),
      } as any);
      vi.spyOn(Sale, "findOneAndUpdate").mockResolvedValue({ ...mockSale, status: "PROCESSING" } as any);

      const mockSession = {
        startTransaction: vi.fn(),
        commitTransaction: vi.fn(),
        abortTransaction: vi.fn().mockResolvedValue(undefined),
        endSession: vi.fn(),
      };
      vi.spyOn(mongoose, "startSession").mockResolvedValue(mockSession as any);

      vi.spyOn(Location, "findById").mockReturnValue({
        session: vi.fn().mockResolvedValue({ _id: locId, name: "Warehouse" }),
      } as any);
      vi.spyOn(Payment, "find").mockReturnValue({
        session: vi.fn().mockResolvedValue([]),
      } as any);

      // Case 1: Customer has only Rs. 2,000 advance -> trying to spend Rs. 10,000 MUST fail
      vi.spyOn(Customer, "findById").mockReturnValueOnce({
        session: vi.fn().mockResolvedValue({ _id: custId, advanceBalance: 2000 }),
      } as any);

      await expect(
        completeSale({
          saleId: saleObjId.toString(),
          completedBy: "cashier1",
          paymentAllocations: [{ method: "CUSTOMER_ADVANCE", amount: 10000 }],
        })
      ).rejects.toThrow(/Insufficient customer advance balance/i);

      // Case 2: Customer has Rs. 10,000 advance -> succeeds, posts INVOICE 10k, and posts ZERO PAYMENT ledger entry
      vi.spyOn(Customer, "findById").mockReturnValueOnce({
        session: vi.fn().mockResolvedValue({ _id: custId, advanceBalance: 10000 }),
      } as any);
      vi.spyOn(Inventory, "findOne").mockReturnValue({
        session: vi.fn().mockResolvedValue({ quantity: 5 }),
      } as any);
      vi.spyOn(Invoice, "countDocuments").mockResolvedValue(0 as any);
      vi.spyOn(Payment, "countDocuments").mockResolvedValue(0 as any);
      vi.spyOn(Invoice.prototype, "save").mockImplementation(function (this: any) {
        this._id = new Types.ObjectId();
        return Promise.resolve(this);
      });
      vi.spyOn(Payment.prototype, "save").mockImplementation(function (this: any) {
        this._id = new Types.ObjectId();
        return Promise.resolve(this);
      });
      vi.spyOn(CashSession, "findOne").mockReturnValue({
        session: vi.fn().mockResolvedValue(null),
      } as any);
      vi.spyOn(InventoryMovement.prototype, "save").mockResolvedValue({} as any);
      vi.spyOn(averageCostEngine, "deductInventoryWithAverageCost").mockResolvedValue({
        remainingQty: 4,
        unitCost: 6000,
        totalCost: 6000,
      } as any);

      await completeSale({
        saleId: saleObjId.toString(),
        completedBy: "cashier1",
        paymentAllocations: [{ method: "CUSTOMER_ADVANCE", amount: 10000 }],
      });

      const ledgerCalls = vi.mocked(customerLedgerEngine.recordCustomerLedgerEntry).mock.calls;
      expect(ledgerCalls).toHaveLength(1);
      expect(ledgerCalls[0][0].type).toBe("INVOICE");
      expect(ledgerCalls[0][0].amount).toBe(10000);
    });
  });

  describe("Blocker #9 — Scoped Atomic Idempotency & Guarded completeSale Rollback", () => {
    it("scopes idempotency keys per endpoint & userId and reclaims stale PROCESSING locks", async () => {
      const k1 = buildScopedIdempotencyKey("KEY-1", "/api/sales", "userA");
      const k2 = buildScopedIdempotencyKey("KEY-1", "/api/sales", "userB");
      expect(k1).not.toBe(k2);

      const payload = { amount: 500 };
      const crypto = await import("crypto");
      const hash = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");

      const dupErr: any = new Error("E11000 duplicate key");
      dupErr.code = 11000;
      vi.spyOn(IdempotencyKey, "create").mockRejectedValue(dupErr);
      vi.spyOn(IdempotencyKey, "findOne").mockResolvedValue({
        key: k1,
        requestHash: hash,
        status: "PROCESSING",
        startedAt: new Date(Date.now() - 5 * 60 * 1000), // 5 mins old (> 2 min stale threshold)
      } as any);
      vi.spyOn(IdempotencyKey, "findOneAndUpdate").mockResolvedValue({
        key: k1,
        status: "PROCESSING",
      } as any);

      const res = await lockIdempotencyKey("KEY-1", payload, "/api/sales", 24, "userA");
      expect(res.isDuplicate).toBe(false);
    });

    it("completeSale catch rollback filters by processingAttemptId so COMPLETED sales are never reverted", async () => {
      const saleObjId = new Types.ObjectId();
      const locId = new Types.ObjectId();

      const mockSale: any = {
        _id: saleObjId,
        saleNumber: "SALE-LOCK-1",
        location: locId,
        status: "CHECKOUT",
        totalAmount: 5000,
        items: [],
      };

      vi.spyOn(Sale, "findById").mockReturnValue({
        session: vi.fn().mockResolvedValue(mockSale),
        then: (res: any) => Promise.resolve(mockSale).then(res),
      } as any);

      const updateSpy = vi
        .spyOn(Sale, "findOneAndUpdate")
        .mockResolvedValueOnce({ ...mockSale, status: "PROCESSING" } as any)
        .mockResolvedValueOnce(null as any); // Simulate another worker took over / completed

      const mockSession = {
        startTransaction: vi.fn(),
        abortTransaction: vi.fn().mockResolvedValue(undefined),
        endSession: vi.fn(),
      };
      vi.spyOn(mongoose, "startSession").mockResolvedValue(mockSession as any);

      vi.spyOn(Location, "findById").mockReturnValue({
        session: vi.fn().mockRejectedValue(new Error("Simulated DB timeout")),
      } as any);

      await expect(
        completeSale({
          saleId: saleObjId.toString(),
          completedBy: "workerA",
          paymentAllocations: [{ method: "CASH", amount: 5000 }],
        })
      ).rejects.toThrow("Simulated DB timeout");

      // Second findOneAndUpdate call MUST filter by status: "PROCESSING" AND processingAttemptId
      expect(updateSpy).toHaveBeenCalledTimes(2);
      const rollbackFilter = updateSpy.mock.calls[1][0] as any;
      expect(rollbackFilter.status).toBe("PROCESSING");
      expect(rollbackFilter.processingAttemptId).toMatch(/^ATT-/);
    });
  });

  describe("Blocker #11 — Direct Reject No Phantom Stock Duplication", () => {
    it("syncUnrestoredCancelledTransfers skips Rejected transfers that already have a linked Direct_Reject return transfer", async () => {
      const origId = new Types.ObjectId();
      vi.spyOn(StockTransfer, "find").mockResolvedValue([
        {
          _id: origId,
          transferNumber: "TRF-20261123-001",
          type: "Normal",
          status: "Rejected",
          sourceLocation: new Types.ObjectId(),
          destinationLocation: new Types.ObjectId(),
          dispatchedAt: new Date(),
          items: [{ product: new Types.ObjectId(), quantity: 5, condition: "New" }],
        },
      ] as any);

      vi.spyOn(StockTransfer, "findOne").mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          _id: new Types.ObjectId(),
          type: "Direct_Reject",
          status: "Dispatched",
          linkedOriginalTransfer: origId,
        }),
      } as any);

      const invCreateSpy = vi.spyOn(InventoryMovement, "create");
      const restored = await syncUnrestoredCancelledTransfers();
      expect(restored).toBe(0);
      expect(invCreateSpy).not.toHaveBeenCalled();
    });

    it("executeDirectReject creates linked return transfer in Dispatched state (never double-restorable Approved)", async () => {
      const origId = new Types.ObjectId();
      const whId = new Types.ObjectId();
      const brId = new Types.ObjectId();

      const originalTransfer = new StockTransfer({
        _id: origId,
        transferNumber: "TRF-20261123-010",
        type: "Normal",
        sourceLocation: whId,
        destinationLocation: brId,
        status: "Dispatched",
        items: [{ product: new Types.ObjectId(), condition: "New", quantity: 3 }],
      });
      vi.spyOn(originalTransfer, "save").mockResolvedValue(originalTransfer as any);

      vi.spyOn(StockTransfer, "findById").mockReturnValue({
        populate: () => ({
          populate: () => Promise.resolve(originalTransfer),
        }),
      } as any);
      vi.spyOn(StockTransfer, "findOne").mockReturnValue({
        sort: () => ({ lean: () => Promise.resolve(null) }),
      } as any);
      vi.spyOn(StockTransfer.prototype, "save").mockResolvedValue(true as any);

      const result = await executeDirectReject({
        originalTransferId: origId.toString(),
        rejectingUsername: "branch_mgr",
        reason: "Refused at gate",
      });

      expect(result.originalTransfer.status).toBe("Rejected");
      expect(result.returnTransfer.type).toBe("Direct_Reject");
      expect(result.returnTransfer.status).toBe("Dispatched");
    });

    it("PUT /api/transfers/[id] blocks direct status override to Dispatched (403)", async () => {
      const trfId = new Types.ObjectId();
      vi.spyOn(rbac, "verifyRole").mockResolvedValue({
        authenticated: true,
        authorized: true,
        status: 200,
        user: { userId: "u-branch", username: "branch1", role: "Branch", expiresAt: Date.now() + 60000 },
      });
      vi.spyOn(StockTransfer, "findById").mockResolvedValue({
        _id: trfId,
        status: "Draft",
        sourceLocation: new Types.ObjectId(),
        destinationLocation: new Types.ObjectId(),
        items: [],
      } as any);

      const req: any = new Request(`http://localhost/api/transfers/${trfId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "Dispatched" }),
      });

      const res = await updateTransferPUT(req, { params: Promise.resolve({ id: trfId.toString() }) });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toMatch(/Direct status override/i);
    });
  });

  describe("Blocker #12 — Live Stock Sync Condition Isolation & Cost Override Guard", () => {
    it("scopes Inventory queries/deletes by condition and ignores Branch lockedAvgCost spoofing", async () => {
      const prodId = new Types.ObjectId();
      const claimLocId = new Types.ObjectId();
      const branchLocId = new Types.ObjectId();

      vi.spyOn(rbac, "verifyRole").mockResolvedValue({
        authenticated: true,
        authorized: true,
        status: 200,
        user: { userId: "u-branch", username: "branch_op", role: "Branch", expiresAt: Date.now() + 60000 },
      });
      vi.spyOn(Product, "findById").mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          _id: prodId,
          name: "PS5 Slim",
          sku: "PS5-SLIM",
          condition: "New",
          costPrice: 165000,
          serialTracking: false,
        }),
      } as any);
      vi.spyOn(Location, "findOne").mockReturnValue({
        lean: vi.fn().mockResolvedValue({ _id: claimLocId, name: "Damage & Claim", code: "DMG-CLM", type: "Claim Godam" }),
      } as any);
      vi.spyOn(Location, "find").mockReturnValue({
        select: () => ({
          lean: vi.fn().mockResolvedValue([
            { _id: branchLocId, name: "DHA Branch", code: "DHA", type: "Branch" },
          ]),
        }),
      } as any);
      vi.spyOn(pricing, "getInventoryCostMap").mockResolvedValue({
        [`${prodId}:New`]: 165000,
      });

      const branchInvDoc: any = {
        _id: new Types.ObjectId(),
        product: prodId,
        location: branchLocId,
        condition: "New",
        quantity: 3,
        averageCost: 165000,
        totalCostValue: 495000,
        save: vi.fn().mockResolvedValue(true),
      };
      const invFindOneSpy = vi.spyOn(Inventory, "findOne").mockImplementation(((filter: any) => {
        if (filter.location?.toString() === branchLocId.toString()) {
          return Promise.resolve(branchInvDoc);
        }
        return Promise.resolve(null);
      }) as any);
      const deleteManySpy = vi.spyOn(Inventory, "deleteMany").mockResolvedValue({ deletedCount: 0 } as any);
      vi.spyOn(Inventory, "create").mockResolvedValue({} as any);
      vi.spyOn(Inventory, "find").mockReturnValue({
        lean: vi.fn().mockResolvedValue([branchInvDoc]),
      } as any);
      vi.spyOn(SerialNumber, "find").mockReturnValue({
        select: () => ({ sort: () => ({ lean: vi.fn().mockResolvedValue([]) }) }),
      } as any);
      vi.spyOn(InventoryMovement, "create").mockResolvedValue({} as any);

      const req: any = new Request("http://localhost/api/inventory/live-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SYNC_ROW",
          productId: prodId.toString(),
          condition: "New",
          lockedAvgCost: 1000, // Branch attempts to spoof Rs. 165,000 -> Rs. 1,000!
          serialTracking: false,
          snapshotBranchQty: { [branchLocId.toString()]: 3 },
          physicalBranchQty: { [branchLocId.toString()]: 5 },
          physicalDamageClaimQty: 0,
        }),
      });

      const res = await liveSyncPOST(req);
      expect(res.status).toBe(200);
      const json = await res.json();

      // 1. Branch spoofed cost MUST be ignored — server cost 165,000 preserved!
      expect(json.lockedAvgCost).toBe(165000);
      expect(branchInvDoc.averageCost).toBe(165000);

      // 2. deleteMany MUST strictly include condition: "New" so Used/Refurbished pools are NEVER wiped!
      expect(deleteManySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          product: prodId,
          location: branchLocId.toString(),
          condition: "New",
        })
      );

      // 3. Every Inventory.findOne call MUST include condition: "New"
      for (const call of invFindOneSpy.mock.calls) {
        expect((call[0] as any).condition).toBe("New");
      }
    });
  });
});
