"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Link2,
  Loader2,
  Package,
  RefreshCw,
  Save,
  Trash2,
  TrendingUp,
  Upload,
  Wallet,
  X,
  ZoomIn,
} from "lucide-react";
import {
  calculateDailyCashLedgerTotals,
  isPrivilegedLedgerRole,
  type LedgerAdjustmentType,
  type LedgerStatus,
} from "@/lib/dailyCashLedger";

export interface LedgerEmployeeOption {
  _id: string;
  name: string;
  username: string;
  role: string;
  branchId: string | null;
  branchName: string;
}

export interface LedgerReceiptImage {
  url: string;
  publicId: string;
}

export interface DailyCashLedgerInitialData {
  _id?: string;
  entryNumber?: number;
  employeeId?: string;
  employeeName?: string;
  branchId?: string | null;
  branchName?: string;
  entryDate?: string;
  cashIn?: number;
  onlineIn?: number;
  cardIn?: number;
  cashAdjustmentType?: LedgerAdjustmentType;
  cashAdjustmentAmount?: number;
  stockValueIn?: number;
  stockValueOut?: number;
  remainingBalancePaid?: number;
  stockAdjustmentType?: LedgerAdjustmentType;
  stockAdjustmentAmount?: number;
  description?: string;
  note?: string;
  receiptImages?: LedgerReceiptImage[];
  status?: LedgerStatus;
  rejectionReason?: string;
  rejectedByName?: string;
}

interface DailyCashLedgerFormProps {
  mode: "create" | "edit";
  currentUser: {
    userId: string;
    name?: string;
    username: string;
    role: string;
    branchId?: string | null;
    branchName?: string;
  };
  salesmanDateBounds: {
    minDate: string;
    maxDate: string;
  };
  employees?: LedgerEmployeeOption[];
  initialData?: DailyCashLedgerInitialData;
}

function formatRs(val: number): string {
  const absFormatted = Math.abs(val).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return val < 0 ? `-Rs ${absFormatted}` : `Rs ${absFormatted}`;
}

function numToInput(n: number | undefined): string {
  if (n === undefined || n === null || n === 0) return "";
  return String(n);
}

function sanitizeAmountInput(raw: string): string {
  if (raw === "") return "";
  // Strip redundant leading zeros (e.g. "00" -> "0", "01000" -> "1000") while allowing "0.5"
  return raw.replace(/^0+(?=\d)/, "");
}

export const DailyCashLedgerForm: React.FC<DailyCashLedgerFormProps> = ({
  mode,
  currentUser,
  salesmanDateBounds,
  employees = [],
  initialData,
}) => {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isPrivileged = isPrivilegedLedgerRole(currentUser.role);

  const [employeeId, setEmployeeId] = useState<string>(
    initialData?.employeeId || currentUser.userId
  );
  const [entryDate, setEntryDate] = useState<string>(
    initialData?.entryDate || salesmanDateBounds.maxDate
  );
  const [status, setStatus] = useState<LedgerStatus>(
    initialData?.status || "Pending"
  );
  const [rejectionReason, setRejectionReason] = useState<string>(
    initialData?.rejectionReason || ""
  );

  // Cash In
  const [cashIn, setCashIn] = useState<string>(numToInput(initialData?.cashIn));
  const [onlineIn, setOnlineIn] = useState<string>(
    numToInput(initialData?.onlineIn)
  );
  const [cardIn, setCardIn] = useState<string>(numToInput(initialData?.cardIn));
  const [cashAdjustmentType, setCashAdjustmentType] =
    useState<LedgerAdjustmentType>(initialData?.cashAdjustmentType || "add");
  const [cashAdjustmentAmount, setCashAdjustmentAmount] = useState<string>(
    numToInput(initialData?.cashAdjustmentAmount)
  );

  // Stock & Balance
  const [stockValueIn, setStockValueIn] = useState<string>(
    numToInput(initialData?.stockValueIn)
  );
  const [stockValueOut, setStockValueOut] = useState<string>(
    numToInput(initialData?.stockValueOut)
  );
  const [remainingBalancePaid, setRemainingBalancePaid] = useState<string>(
    numToInput(initialData?.remainingBalancePaid)
  );
  const [isBalanceSynced, setIsBalanceSynced] = useState<boolean>(() => {
    if (mode === "create") return true;
    const initTotals = calculateDailyCashLedgerTotals({
      cashIn: initialData?.cashIn,
      onlineIn: initialData?.onlineIn,
      cardIn: initialData?.cardIn,
      cashAdjustmentType: initialData?.cashAdjustmentType,
      cashAdjustmentAmount: initialData?.cashAdjustmentAmount,
      remainingBalancePaid: initialData?.remainingBalancePaid,
    });
    return Math.abs(initTotals.receivedBalanceDiff) <= 0.009;
  });
  const [stockAdjustmentType, setStockAdjustmentType] =
    useState<LedgerAdjustmentType>(initialData?.stockAdjustmentType || "add");
  const [stockAdjustmentAmount, setStockAdjustmentAmount] = useState<string>(
    numToInput(initialData?.stockAdjustmentAmount)
  );

  // Notes & Receipts
  const [description, setDescription] = useState<string>(
    initialData?.description || ""
  );
  const [note, setNote] = useState<string>(initialData?.note || "");
  const [receiptImages, setReceiptImages] = useState<LedgerReceiptImage[]>(
    initialData?.receiptImages || []
  );

  // UI states
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showNoReceiptConfirm, setShowNoReceiptConfirm] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const selectedEmployee = useMemo(() => {
    if (!isPrivileged) {
      return {
        _id: currentUser.userId,
        name: initialData?.employeeName || currentUser.name || currentUser.username,
        branchName:
          initialData?.branchName || currentUser.branchName || "Unassigned",
      };
    }
    const found = employees.find((e) => e._id === employeeId);
    if (found) return found;
    return {
      _id: employeeId,
      name: initialData?.employeeName || currentUser.name || currentUser.username,
      branchName:
        initialData?.branchName || currentUser.branchName || "Unassigned",
    };
  }, [isPrivileged, employees, employeeId, currentUser, initialData]);

  const totals = useMemo(
    () =>
      calculateDailyCashLedgerTotals({
        cashIn,
        onlineIn,
        cardIn,
        cashAdjustmentType,
        cashAdjustmentAmount,
        stockValueIn,
        stockValueOut,
        remainingBalancePaid,
        stockAdjustmentType,
        stockAdjustmentAmount,
      }),
    [
      cashIn,
      onlineIn,
      cardIn,
      cashAdjustmentType,
      cashAdjustmentAmount,
      stockValueIn,
      stockValueOut,
      remainingBalancePaid,
      stockAdjustmentType,
      stockAdjustmentAmount,
    ]
  );

  // Keep Remaining Balance Paid auto-synced with Total Received unless user edits it manually
  useEffect(() => {
    if (!isBalanceSynced) return;
    const syncedValue = Math.max(0, totals.totalReceived);
    const nextStr = syncedValue === 0 ? "" : String(syncedValue);
    setRemainingBalancePaid((prev) => (prev === nextStr ? prev : nextStr));
  }, [isBalanceSynced, totals.totalReceived]);

  const hasMismatch = Math.abs(totals.receivedBalanceDiff) > 0.009;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    try {
      setUploading(true);
      setError("");

      const formData = new FormData();
      Array.from(files).forEach((file) => {
        formData.append("files", file);
      });

      const res = await fetch("/api/daily-cash-ledger/upload", {
        method: "POST",
        body: formData,
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setError(json.error || "Failed to upload receipt image(s).");
      } else {
        setReceiptImages((prev) => [...prev, ...(json.data || [])]);
      }
    } catch (err: any) {
      setError(err?.message || "Network error while uploading image(s).");
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleRemoveImage = (index: number) => {
    setReceiptImages((prev) => prev.filter((_, idx) => idx !== index));
  };

  const performSubmit = async () => {
    try {
      setSubmitting(true);
      setError("");
      setShowNoReceiptConfirm(false);

      const payload: Record<string, any> = {
        entryDate,
        cashIn: Number(cashIn) || 0,
        onlineIn: Number(onlineIn) || 0,
        cardIn: Number(cardIn) || 0,
        cashAdjustmentType,
        cashAdjustmentAmount: Number(cashAdjustmentAmount) || 0,
        stockValueIn: Number(stockValueIn) || 0,
        stockValueOut: Number(stockValueOut) || 0,
        remainingBalancePaid: Number(remainingBalancePaid) || 0,
        stockAdjustmentType,
        stockAdjustmentAmount: Number(stockAdjustmentAmount) || 0,
        description: description.trim(),
        note: note.trim(),
        receiptImages,
      };

      if (isPrivileged) {
        payload.employeeId = employeeId;
        if (mode === "edit") {
          payload.status = status;
          if (status === "Rejected") {
            payload.rejectionReason = rejectionReason.trim();
          }
        }
      }

      const url =
        mode === "edit" && initialData?._id
          ? `/api/daily-cash-ledger/${initialData._id}`
          : "/api/daily-cash-ledger";
      const method = mode === "edit" ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setError(json.error || "Failed to save entry.");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      router.push("/daily-cash-ledger");
      router.refresh();
    } catch (err: any) {
      setError(err?.message || "Network error while saving entry.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!entryDate) {
      setError("Please select a date.");
      return;
    }

    if (uploading) {
      setError("Please wait for receipt images to finish uploading.");
      return;
    }

    // Soft confirmation prompt if submitting with 0 receipt images
    if (receiptImages.length === 0) {
      setShowNoReceiptConfirm(true);
      return;
    }

    void performSubmit();
  };

  const selectAllOnFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    if (e.target.value === "0") {
      e.target.select();
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 pb-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-100 tracking-tight">
              {mode === "edit"
                ? `Edit Daily Cash Ledger ${
                    initialData?.entryNumber ? `#${initialData.entryNumber}` : ""
                  }`
                : "Daily Cash Ledger — End of Day Entry"}
            </h1>
            {mode === "edit" && (
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                  status === "Approved"
                    ? "bg-emerald-950 text-emerald-300 border-emerald-700"
                    : status === "Rejected"
                    ? "bg-rose-950 text-rose-300 border-rose-700"
                    : "bg-amber-950 text-amber-300 border-amber-700"
                }`}
              >
                {status}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Standalone manual cash &amp; stock handover form (does not affect POS, inventory, or cash register)
          </p>
        </div>

        <Link
          href="/daily-cash-ledger"
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 text-xs font-semibold transition w-full sm:w-auto min-h-[44px] sm:min-h-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to List</span>
        </Link>
      </div>

      {mode === "edit" && initialData?.status === "Rejected" && (
        <div className="p-3.5 rounded-xl bg-rose-950/80 border border-rose-800 text-rose-200 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-rose-200">
              This entry was Rejected
              {initialData.rejectedByName
                ? ` by ${initialData.rejectedByName}`
                : ""}
            </div>
            {initialData.rejectionReason && (
              <p className="text-rose-300 mt-0.5">
                Reason: {initialData.rejectionReason}
              </p>
            )}
            {!isPrivileged && (
              <p className="text-[11px] text-rose-300/80 mt-1">
                Fix the values below and save — the entry will automatically be
                re-submitted as Pending Approval.
              </p>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-950/90 border border-rose-800 text-rose-200 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleFormSubmit} className="space-y-4 sm:space-y-5">
        {/* Card 1: Employee, Branch, Date */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Employee */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Employee
              </label>
              {isPrivileged && employees.length > 0 ? (
                <select
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
                >
                  {employees.map((emp) => (
                    <option key={emp._id} value={emp._id}>
                      {emp.name} ({emp.role})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  readOnly
                  value={selectedEmployee.name}
                  className="w-full min-h-[44px] bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-300 font-semibold cursor-not-allowed"
                />
              )}
            </div>

            {/* Branch */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Branch
              </label>
              <input
                type="text"
                readOnly
                value={selectedEmployee.branchName}
                className="w-full min-h-[44px] bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-300 cursor-not-allowed"
              />
            </div>

            {/* Date */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Date <span className="text-rose-400">*</span>
              </label>
              <input
                type="date"
                required
                value={entryDate}
                min={!isPrivileged ? salesmanDateBounds.minDate : undefined}
                max={!isPrivileged ? salesmanDateBounds.maxDate : undefined}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
              {!isPrivileged && (
                <p className="text-[11px] text-slate-400 mt-1">
                  Allowed: Today ({salesmanDateBounds.maxDate}) or Yesterday (
                  {salesmanDateBounds.minDate})
                </p>
              )}
            </div>
          </div>

          {mode === "edit" && isPrivileged && (
            <div className="pt-3 border-t border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-slate-300">
                    Entry Approval Status
                  </span>
                  <p className="text-[11px] text-slate-400">
                    Only Approved entries count in KPI totals. Rejected entries
                    are excluded and can be fixed by the salesman.
                  </p>
                </div>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as LedgerStatus)}
                  className="min-h-[44px] sm:min-h-[38px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-semibold text-slate-100 focus:outline-none focus:border-indigo-500 sm:w-48"
                >
                  <option value="Pending">Pending</option>
                  <option value="Approved">Approved</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>
              {status === "Rejected" && (
                <div>
                  <label className="block text-xs font-semibold text-rose-300 mb-1">
                    Rejection Reason
                  </label>
                  <input
                    type="text"
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="e.g. Cash total does not match POS daily report"
                    maxLength={500}
                    className="w-full min-h-[42px] bg-slate-950 border border-rose-800/80 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-rose-500"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Card 2: Cash In */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
            <Wallet className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-bold text-slate-100">Cash In</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Total Cash In
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={cashIn}
                  onFocus={selectAllOnFocus}
                  onChange={(e) => setCashIn(sanitizeAmountInput(e.target.value))}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Total Online In
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={onlineIn}
                  onFocus={selectAllOnFocus}
                  onChange={(e) => setOnlineIn(sanitizeAmountInput(e.target.value))}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Total Card In
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={cardIn}
                  onFocus={selectAllOnFocus}
                  onChange={(e) => setCardIn(sanitizeAmountInput(e.target.value))}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Adjustment
              </label>
              <select
                value={cashAdjustmentType}
                onChange={(e) =>
                  setCashAdjustmentType(e.target.value as LedgerAdjustmentType)
                }
                className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="add">Add (+)</option>
                <option value="subtract">Subtract (-)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Adjustment Amount
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={cashAdjustmentAmount}
                  onFocus={selectAllOnFocus}
                  onChange={(e) =>
                    setCashAdjustmentAmount(sanitizeAmountInput(e.target.value))
                  }
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="rounded-xl bg-indigo-600/15 border border-indigo-500/40 px-4 py-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
                Total Received
              </div>
              <div className="text-xl font-extrabold font-mono text-indigo-400 mt-0.5">
                {formatRs(totals.totalReceived)}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-400">
            Total Received = (Cash In + Online In + Card In), then the adjustment is applied.
          </p>
        </div>

        {/* Card 3: Stock & Balance */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
            <Package className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-slate-100">
              Stock &amp; Balance
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Total Stock Value In
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={stockValueIn}
                  onFocus={selectAllOnFocus}
                  onChange={(e) =>
                    setStockValueIn(sanitizeAmountInput(e.target.value))
                  }
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Total Stock Value Out{" "}
                <span className="text-[11px] font-normal text-slate-400">
                  (Cost)
                </span>
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={stockValueOut}
                  onFocus={selectAllOnFocus}
                  onChange={(e) =>
                    setStockValueOut(sanitizeAmountInput(e.target.value))
                  }
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Remaining Balance Paid
                </label>
                {isBalanceSynced ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-950/80 border border-indigo-700/60 text-[10px] font-semibold text-indigo-300">
                    <Link2 className="w-2.5 h-2.5" />
                    <span>Auto-synced</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsBalanceSynced(true)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-semibold text-indigo-300 transition"
                  >
                    <RefreshCw className="w-2.5 h-2.5" />
                    <span>Sync with Received</span>
                  </button>
                )}
              </div>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={remainingBalancePaid}
                  onFocus={selectAllOnFocus}
                  onChange={(e) => {
                    setIsBalanceSynced(false);
                    setRemainingBalancePaid(sanitizeAmountInput(e.target.value));
                  }}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Adjustment
              </label>
              <select
                value={stockAdjustmentType}
                onChange={(e) =>
                  setStockAdjustmentType(e.target.value as LedgerAdjustmentType)
                }
                className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                <option value="add">Add (+)</option>
                <option value="subtract">Subtract (-)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Adjustment Amount
              </label>
              <div className="flex items-stretch">
                <span className="inline-flex items-center px-3 rounded-l-lg bg-slate-800 border border-r-0 border-slate-700 text-xs font-bold text-slate-300">
                  Rs
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={stockAdjustmentAmount}
                  onFocus={selectAllOnFocus}
                  onChange={(e) =>
                    setStockAdjustmentAmount(sanitizeAmountInput(e.target.value))
                  }
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-r-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="rounded-xl bg-emerald-600/15 border border-emerald-500/40 px-4 py-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                Total Net Sales
              </div>
              <div className="text-xl font-extrabold font-mono text-emerald-400 mt-0.5">
                {formatRs(totals.totalNetSales)}
              </div>
            </div>
          </div>

          {/* Live Profit Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div
              className={`rounded-xl px-4 py-3 border flex items-center justify-between gap-3 ${
                totals.profit >= 0
                  ? "bg-emerald-950/40 border-emerald-800/70"
                  : "bg-rose-950/40 border-rose-800/70"
              }`}
            >
              <div className="flex items-center gap-2">
                <TrendingUp
                  className={`w-4 h-4 ${
                    totals.profit >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                />
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                    Calculated Profit
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Total Net Sales − Stock Value Out
                  </div>
                </div>
              </div>
              <div
                className={`text-lg font-extrabold font-mono ${
                  totals.profit >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {formatRs(totals.profit)}
              </div>
            </div>

            {hasMismatch ? (
              <div className="rounded-xl px-4 py-3 bg-amber-950/50 border border-amber-700/70 flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <div className="text-xs text-amber-200">
                  <span className="font-bold">Soft Warning:</span> Total Received
                  differs from Remaining Balance Paid by{" "}
                  <span className="font-mono font-bold">
                    {formatRs(Math.abs(totals.receivedBalanceDiff))}
                  </span>
                  . Please double-check (you can still submit).
                </div>
              </div>
            ) : (
              <div className="rounded-xl px-4 py-3 bg-slate-950/60 border border-slate-800 flex items-center gap-2 text-xs text-slate-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Total Net Sales = (Remaining Balance Paid + Stock Value In) ±
                  Adjustment.
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Card 4: Description, Note & Receipt Images */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Description
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description (e.g. G-14 end of day closing)"
                maxLength={500}
                className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Note
              </label>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add any extra handover notes, bank transfer details, or remarks..."
                maxLength={4000}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {/* Receipt Images Dropzone */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Receipt Images ({receiptImages.length} attached)
            </label>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full border-2 border-dashed border-slate-700 hover:border-indigo-500 rounded-xl p-5 bg-slate-950/70 transition flex flex-col items-center justify-center gap-2 text-center disabled:opacity-60 min-h-[110px]"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                  <span className="text-xs sm:text-sm font-semibold text-indigo-300">
                    Uploading receipt image(s)...
                  </span>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-indigo-400">
                    <Upload className="w-5 h-5" />
                    <Camera className="w-5 h-5" />
                  </div>
                  <div className="text-xs sm:text-sm font-semibold text-slate-200">
                    Tap to upload or snap receipt image(s)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Multiple JPG, PNG, or WEBP files allowed (max 5MB each)
                  </div>
                </>
              )}
            </button>

            {receiptImages.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3 mt-3">
                {receiptImages.map((img, idx) => (
                  <div
                    key={`${img.publicId}-${idx}`}
                    className="relative group rounded-lg overflow-hidden border border-slate-700 bg-slate-950 aspect-square"
                  >
                    <img
                      src={img.url}
                      alt={`Receipt ${idx + 1}`}
                      onClick={() => setLightboxUrl(img.url)}
                      className="w-full h-full object-cover cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(img.url)}
                      title="Zoom preview"
                      className="absolute bottom-1.5 left-1.5 p-1.5 rounded-lg bg-black/70 text-white hover:bg-black/90"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveImage(idx)}
                      title="Remove image"
                      className="absolute top-1.5 right-1.5 p-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white shadow"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Dedicated Footer Action Bar */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
          <Link
            href="/daily-cash-ledger"
            className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-sm font-semibold min-h-[44px] w-full sm:w-auto"
          >
            Cancel
          </Link>

          <button
            type="submit"
            disabled={submitting || uploading}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 disabled:opacity-50 transition min-h-[46px] w-full sm:w-auto"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>
                  {mode === "edit"
                    ? !isPrivileged && initialData?.status === "Rejected"
                      ? "Save & Re-Submit (Pending Approval)"
                      : "Save Changes"
                    : "Submit Entry (Pending Approval)"}
                </span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Soft Confirmation Modal when 0 receipt images attached */}
      {showNoReceiptConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-950 border border-amber-800 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-100">
                  No Receipt Image Attached
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 mt-1">
                  You haven&apos;t uploaded any receipt or register slip photo. Do
                  you want to attach one now or submit without images?
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowNoReceiptConfirm(false);
                  fileInputRef.current?.click();
                }}
                className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-semibold min-h-[44px]"
              >
                Attach Receipt Photo
              </button>
              <button
                type="button"
                onClick={() => void performSubmit()}
                disabled={submitting}
                className="px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold min-h-[44px]"
              >
                Submit Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Lightbox for Uploaded Images */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-slate-800 text-white hover:bg-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Receipt full view"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-lg"
          />
        </div>
      )}
    </div>
  );
};
