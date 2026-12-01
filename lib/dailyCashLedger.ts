export type LedgerAdjustmentType = "add" | "subtract";
export type LedgerStatus = "Pending" | "Approved" | "Rejected";

export const DAILY_CASH_LEDGER_ROLES = [
  "Salesman",
  "Admin",
  "Accountant",
  "Warehouse",
] as const;

export const DAILY_CASH_LEDGER_PRIVILEGED_ROLES = [
  "Admin",
  "Accountant",
  "Warehouse",
] as const;

export interface DailyCashLedgerFiguresInput {
  cashIn?: number | string;
  onlineIn?: number | string;
  cardIn?: number | string;
  cashAdjustmentType?: string;
  cashAdjustmentAmount?: number | string;
  stockValueIn?: number | string;
  stockValueOut?: number | string;
  remainingBalancePaid?: number | string;
  stockAdjustmentType?: string;
  stockAdjustmentAmount?: number | string;
}

export interface DailyCashLedgerTotals {
  cashIn: number;
  onlineIn: number;
  cardIn: number;
  cashAdjustmentType: LedgerAdjustmentType;
  cashAdjustmentAmount: number;
  totalReceived: number;
  stockValueIn: number;
  stockValueOut: number;
  remainingBalancePaid: number;
  stockAdjustmentType: LedgerAdjustmentType;
  stockAdjustmentAmount: number;
  totalNetSales: number;
  profit: number;
  receivedBalanceDiff: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function toNonNegativeNumber(val: unknown): number {
  if (val === null || val === undefined || val === "") return 0;
  const parsed = Number(val);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return round2(parsed);
}

export function normalizeAdjustmentType(val: unknown): LedgerAdjustmentType {
  return val === "subtract" ? "subtract" : "add";
}

/**
 * Pure server-and-client calculation helper for Daily Cash Ledger.
 * - Total Received = (Cash In + Online In + Card In) ± Cash Adjustment
 * - Total Net Sales = (Remaining Balance Paid + Stock Value In) ± Stock Adjustment
 * - Profit = Total Net Sales - Stock Value Out
 */
export function calculateDailyCashLedgerTotals(
  input: DailyCashLedgerFiguresInput
): DailyCashLedgerTotals {
  const cashIn = toNonNegativeNumber(input.cashIn);
  const onlineIn = toNonNegativeNumber(input.onlineIn);
  const cardIn = toNonNegativeNumber(input.cardIn);
  const cashAdjustmentType = normalizeAdjustmentType(input.cashAdjustmentType);
  const cashAdjustmentAmount = toNonNegativeNumber(input.cashAdjustmentAmount);

  const cashBase = cashIn + onlineIn + cardIn;
  const totalReceived = round2(
    cashAdjustmentType === "subtract"
      ? cashBase - cashAdjustmentAmount
      : cashBase + cashAdjustmentAmount
  );

  const stockValueIn = toNonNegativeNumber(input.stockValueIn);
  const stockValueOut = toNonNegativeNumber(input.stockValueOut);
  const remainingBalancePaid = toNonNegativeNumber(input.remainingBalancePaid);
  const stockAdjustmentType = normalizeAdjustmentType(input.stockAdjustmentType);
  const stockAdjustmentAmount = toNonNegativeNumber(input.stockAdjustmentAmount);

  const netSalesBase = remainingBalancePaid + stockValueIn;
  const totalNetSales = round2(
    stockAdjustmentType === "subtract"
      ? netSalesBase - stockAdjustmentAmount
      : netSalesBase + stockAdjustmentAmount
  );

  const profit = round2(totalNetSales - stockValueOut);
  const receivedBalanceDiff = round2(totalReceived - remainingBalancePaid);

  return {
    cashIn,
    onlineIn,
    cardIn,
    cashAdjustmentType,
    cashAdjustmentAmount,
    totalReceived,
    stockValueIn,
    stockValueOut,
    remainingBalancePaid,
    stockAdjustmentType,
    stockAdjustmentAmount,
    totalNetSales,
    profit,
    receivedBalanceDiff,
  };
}

/**
 * Formats a Date into YYYY-MM-DD in Pakistan Standard Time (UTC+5).
 */
export function getPKTDateString(date: Date = new Date()): string {
  const pktMs = date.getTime() + 5 * 60 * 60 * 1000;
  const pkt = new Date(pktMs);
  const y = pkt.getUTCFullYear();
  const m = String(pkt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(pkt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getSalesmanAllowedDateBounds(now: Date = new Date()): {
  minDate: string;
  maxDate: string;
} {
  const today = getPKTDateString(now);
  const yesterday = getPKTDateString(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  return { minDate: yesterday, maxDate: today };
}

export function isValidYYYYMMDD(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

export function isPrivilegedLedgerRole(role?: string | null): boolean {
  return (
    role === "Admin" || role === "Accountant" || role === "Warehouse"
  );
}

export function isAllowedLedgerRole(role?: string | null): boolean {
  return role === "Salesman" || isPrivilegedLedgerRole(role);
}

/**
 * Salesman is restricted to Today or Yesterday (PKT).
 * Admin / Accountant / Warehouse can choose any valid calendar date.
 */
export function isDateAllowedForRole(
  role: string,
  entryDate: string,
  now: Date = new Date()
): { allowed: boolean; error?: string; minDate?: string; maxDate?: string } {
  if (!isValidYYYYMMDD(entryDate)) {
    return { allowed: false, error: "Invalid entry date. Use YYYY-MM-DD format." };
  }

  if (isPrivilegedLedgerRole(role)) {
    return { allowed: true };
  }

  const { minDate, maxDate } = getSalesmanAllowedDateBounds(now);
  if (entryDate < minDate || entryDate > maxDate) {
    return {
      allowed: false,
      minDate,
      maxDate,
      error: `Salesman can only submit or edit entries for Today (${maxDate}) or Yesterday (${minDate}).`,
    };
  }

  return { allowed: true, minDate, maxDate };
}

export function canRoleViewEntry(
  role: string,
  actorUserId: string,
  entry: { employeeId: string }
): boolean {
  if (isPrivilegedLedgerRole(role)) return true;
  if (role === "Salesman") {
    return String(entry.employeeId) === String(actorUserId);
  }
  return false;
}

/**
 * Edit permission rules:
 * - Admin / Accountant / Warehouse: can edit ANY entry (Pending, Approved, or Rejected).
 * - Salesman: can ONLY edit their OWN entry AND ONLY while status === "Pending" or "Rejected".
 *   Once Approved, it is locked for Salesman.
 */
export function canRoleEditEntry(
  role: string,
  actorUserId: string,
  entry: { employeeId: string; status: LedgerStatus }
): { allowed: boolean; reason?: string } {
  if (isPrivilegedLedgerRole(role)) {
    return { allowed: true };
  }

  if (role === "Salesman") {
    if (String(entry.employeeId) !== String(actorUserId)) {
      return {
        allowed: false,
        reason: "Access denied. You can only edit your own entries.",
      };
    }
    if (entry.status === "Approved") {
      return {
        allowed: false,
        reason:
          "Entry is already Approved and locked. Only Admin, Accountant, or Warehouse can edit approved entries.",
      };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: "Access denied." };
}

export function canRoleApproveEntry(role: string): boolean {
  return isPrivilegedLedgerRole(role);
}

export function canRoleRejectEntry(role: string): boolean {
  return isPrivilegedLedgerRole(role);
}
