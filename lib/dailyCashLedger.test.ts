import { describe, it, expect } from "vitest";
import {
  calculateDailyCashLedgerTotals,
  canRoleApproveEntry,
  canRoleEditEntry,
  canRoleRejectEntry,
  canRoleViewEntry,
  isDateAllowedForRole,
} from "./dailyCashLedger";

describe("Daily Cash Ledger — Formulas, Profit & Role Permissions", () => {
  it("calculates Total Received, Total Net Sales, Profit, and Mismatch Diff accurately", () => {
    // Matches real screenshot #563: Cash 1000, Online 118000, Card 1000 => Received 120000
    // Stock In 16000, Stock Out 110000, Bal Paid 120000 => Net Sales 136000, Profit 26000
    const res = calculateDailyCashLedgerTotals({
      cashIn: 1000,
      onlineIn: 118000,
      cardIn: 1000,
      cashAdjustmentType: "add",
      cashAdjustmentAmount: 0,
      stockValueIn: 16000,
      stockValueOut: 110000,
      remainingBalancePaid: 120000,
      stockAdjustmentType: "add",
      stockAdjustmentAmount: 0,
    });

    expect(res.totalReceived).toBe(120000);
    expect(res.totalNetSales).toBe(136000);
    expect(res.profit).toBe(26000);
    expect(res.receivedBalanceDiff).toBe(0);
  });

  it("handles add/subtract adjustments, negative profit (loss), and received vs balance mismatch", () => {
    const res = calculateDailyCashLedgerTotals({
      cashIn: 20000,
      onlineIn: 30000,
      cardIn: 5000,
      cashAdjustmentType: "subtract",
      cashAdjustmentAmount: 2500, // 55000 - 2500 = 52500
      stockValueIn: 5000,
      stockValueOut: 70000,
      remainingBalancePaid: 50000,
      stockAdjustmentType: "add",
      stockAdjustmentAmount: 1000, // 55000 + 1000 = 56000
    });

    expect(res.totalReceived).toBe(52500);
    expect(res.totalNetSales).toBe(56000);
    expect(res.profit).toBe(-14000); // 56000 - 70000
    expect(res.receivedBalanceDiff).toBe(2500); // 52500 - 50000
  });

  it("allows Salesmen any past PKT date through today, blocks future dates, and allows privileged roles any valid date", () => {
    // Fixed timestamp: 2026-12-01 12:00:00 UTC => 2026-12-01 17:00:00 PKT
    const now = new Date("2026-12-01T12:00:00.000Z");

    expect(isDateAllowedForRole("Salesman", "2026-12-01", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Salesman", "2026-11-30", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Salesman", "2026-11-29", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Salesman", "2020-01-01", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Salesman", "2026-12-02", now).allowed).toBe(false);

    expect(isDateAllowedForRole("Admin", "2026-10-15", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Accountant", "2026-12-10", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Warehouse", "2026-01-01", now).allowed).toBe(true);
    expect(isDateAllowedForRole("Admin", "invalid-date", now).allowed).toBe(false);
  });

  it("enforces role permissions: Salesman edits own Pending/Rejected only; locked once Approved", () => {
    const ownPending = { employeeId: "user-1", status: "Pending" as const };
    const ownRejected = { employeeId: "user-1", status: "Rejected" as const };
    const ownApproved = { employeeId: "user-1", status: "Approved" as const };
    const otherPending = { employeeId: "user-2", status: "Pending" as const };

    // View
    expect(canRoleViewEntry("Salesman", "user-1", ownPending)).toBe(true);
    expect(canRoleViewEntry("Salesman", "user-1", ownRejected)).toBe(true);
    expect(canRoleViewEntry("Salesman", "user-1", otherPending)).toBe(false);
    expect(canRoleViewEntry("Accountant", "acc-1", otherPending)).toBe(true);
    expect(canRoleViewEntry("Warehouse", "wh-1", otherPending)).toBe(true);
    expect(canRoleViewEntry("Admin", "adm-1", otherPending)).toBe(true);
    expect(canRoleViewEntry("HR", "hr-1", ownPending)).toBe(false);

    // Edit
    expect(canRoleEditEntry("Salesman", "user-1", ownPending).allowed).toBe(true);
    expect(canRoleEditEntry("Salesman", "user-1", ownRejected).allowed).toBe(true);
    expect(canRoleEditEntry("Salesman", "user-1", ownApproved).allowed).toBe(false);
    expect(canRoleEditEntry("Salesman", "user-1", otherPending).allowed).toBe(false);

    expect(canRoleEditEntry("Admin", "adm-1", ownApproved).allowed).toBe(true);
    expect(canRoleEditEntry("Accountant", "acc-1", ownApproved).allowed).toBe(true);
    expect(canRoleEditEntry("Warehouse", "wh-1", ownApproved).allowed).toBe(true);
    expect(canRoleEditEntry("Guard", "grd-1", ownPending).allowed).toBe(false);

    // Approve & Reject
    expect(canRoleApproveEntry("Salesman")).toBe(false);
    expect(canRoleApproveEntry("Admin")).toBe(true);
    expect(canRoleApproveEntry("Accountant")).toBe(true);
    expect(canRoleApproveEntry("Warehouse")).toBe(true);
    expect(canRoleApproveEntry("HR")).toBe(false);

    expect(canRoleRejectEntry("Salesman")).toBe(false);
    expect(canRoleRejectEntry("Admin")).toBe(true);
    expect(canRoleRejectEntry("Accountant")).toBe(true);
    expect(canRoleRejectEntry("Warehouse")).toBe(true);
    expect(canRoleRejectEntry("HR")).toBe(false);
  });
});
