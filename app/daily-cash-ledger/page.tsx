"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit2,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  TrendingUp,
  Wallet,
  X,
  XCircle,
  ZoomIn,
} from "lucide-react";
import {
  canRoleApproveEntry,
  canRoleEditEntry,
  canRoleRejectEntry,
  getPKTDateString,
  isPrivilegedLedgerRole,
  type LedgerAdjustmentType,
  type LedgerStatus,
} from "@/lib/dailyCashLedger";

interface LedgerEntry {
  _id: string;
  entryNumber: number;
  employeeId: string;
  employeeName: string;
  branchId?: string | null;
  branchName: string;
  entryDate: string;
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
  description: string;
  note: string;
  receiptImages: Array<{ url: string; publicId: string }>;
  status: LedgerStatus;
  approvedByName?: string;
  approvedAt?: string | null;
  rejectedByName?: string;
  rejectedAt?: string | null;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

interface FilterOption {
  _id: string;
  name: string;
  role?: string;
}

function formatNum(val: number): string {
  return Number(val || 0).toLocaleString("en-PK", {
    maximumFractionDigits: 2,
  });
}

function formatRs(val: number): string {
  const num = Number(val || 0);
  const absFormatted = Math.abs(num).toLocaleString("en-PK", {
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-Rs ${absFormatted}` : `Rs ${absFormatted}`;
}

function formatDisplayDate(yyyyMmDd: string): string {
  if (!yyyyMmDd || !/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd || "—";
  const [y, m, d] = yyyyMmDd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function getMonthRangePKT(): { from: string; to: string } {
  const today = getPKTDateString();
  const [y, m] = today.split("-");
  return { from: `${y}-${m}-01`, to: today };
}

function getLast7DaysRangePKT(): { from: string; to: string } {
  const now = new Date();
  const to = getPKTDateString(now);
  const from = getPKTDateString(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  return { from, to };
}

export default function DailyCashLedgerListPage() {
  const initialRange = getMonthRangePKT();
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [toDate, setToDate] = useState(initialRange.to);
  const [activePreset, setActivePreset] = useState<
    "TODAY" | "LAST_7" | "THIS_MONTH" | "ALL" | "CUSTOM"
  >("THIS_MONTH");

  const [employeeId, setEmployeeId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const metaLoadedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [summary, setSummary] = useState({
    totalCashIn: 0,
    totalOnlineIn: 0,
    totalCardIn: 0,
    totalReceived: 0,
    totalStockIn: 0,
    totalStockOut: 0,
    totalNetSales: 0,
    totalProfit: 0,
    pendingReceived: 0,
    pendingNetSales: 0,
    pendingProfit: 0,
    count: 0,
    pendingCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
  });
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 50,
    total: 0,
    totalPages: 1,
  });
  const [currentUser, setCurrentUser] = useState<{
    userId: string;
    username: string;
    name: string;
    role: string;
  } | null>(null);
  const [employees, setEmployees] = useState<FilterOption[]>([]);
  const [branches, setBranches] = useState<FilterOption[]>([]);

  const [viewingEntry, setViewingEntry] = useState<LedgerEntry | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<LedgerEntry | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const isPrivileged = isPrivilegedLedgerRole(currentUser?.role);

  const fetchEntries = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setLoading(true);
      setError("");
      const params = new URLSearchParams();
      if (fromDate) params.set("fromDate", fromDate);
      if (toDate) params.set("toDate", toDate);
      if (employeeId) params.set("employeeId", employeeId);
      if (branchId) params.set("branchId", branchId);
      if (statusFilter) params.set("status", statusFilter);
      params.set("page", String(page));
      params.set("limit", "50");
      if (metaLoadedRef.current) {
        params.set("includeMeta", "false");
      }

      const res = await fetch(`/api/daily-cash-ledger?${params.toString()}`, {
        signal: controller.signal,
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setError(json.error || "Failed to load daily cash ledger.");
        return;
      }

      setEntries(json.data.entries || []);
      setSummary(json.data.summary);
      setPagination(json.data.pagination);
      if (json.data.currentUser) {
        setCurrentUser(json.data.currentUser);
      }
      if (Array.isArray(json.data.employees)) {
        setEmployees(json.data.employees);
      }
      if (Array.isArray(json.data.branches)) {
        setBranches(json.data.branches);
      }
      metaLoadedRef.current = true;
      setHasLoadedOnce(true);
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setError(err?.message || "Network error loading ledger entries.");
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false);
      }
    }
  }, [fromDate, toDate, employeeId, branchId, statusFilter, page]);

  useEffect(() => {
    void fetchEntries();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchEntries]);

  const applyPreset = (preset: "TODAY" | "LAST_7" | "THIS_MONTH" | "ALL") => {
    setActivePreset(preset);
    setPage(1);
    if (preset === "TODAY") {
      const today = getPKTDateString();
      setFromDate(today);
      setToDate(today);
    } else if (preset === "LAST_7") {
      const range = getLast7DaysRangePKT();
      setFromDate(range.from);
      setToDate(range.to);
    } else if (preset === "THIS_MONTH") {
      const range = getMonthRangePKT();
      setFromDate(range.from);
      setToDate(range.to);
    } else {
      setFromDate("");
      setToDate("");
    }
  };

  const handleApprove = async (entry: LedgerEntry) => {
    if (!canRoleApproveEntry(currentUser?.role || "")) return;
    try {
      setApprovingId(entry._id);
      setError("");
      setToast("");

      const res = await fetch(`/api/daily-cash-ledger/${entry._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE" }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setError(json.error || "Failed to approve entry.");
        return;
      }

      const updatedEntry: LedgerEntry = json.data;
      setToast(json.message || `Entry #${entry.entryNumber} approved.`);
      if (viewingEntry && viewingEntry._id === entry._id) {
        setViewingEntry(updatedEntry);
      }

      // Fast 1-round-trip refresh (includeMeta=false) keeps Approved KPIs + Pending strip 100% exact
      await fetchEntries();
    } catch (err: any) {
      setError(err?.message || "Failed to approve entry.");
    } finally {
      setApprovingId(null);
    }
  };

  const openRejectModal = (entry: LedgerEntry) => {
    setRejectTarget(entry);
    setRejectReason(entry.rejectionReason || "");
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || !canRoleRejectEntry(currentUser?.role || "")) return;

    try {
      setRejecting(true);
      setError("");
      setToast("");

      const res = await fetch(`/api/daily-cash-ledger/${rejectTarget._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REJECT",
          rejectionReason: rejectReason.trim(),
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        setError(json.error || "Failed to reject entry.");
        return;
      }

      const updatedEntry: LedgerEntry = json.data;
      setToast(
        json.message ||
          `Entry #${rejectTarget.entryNumber} rejected and removed from KPI totals.`
      );
      if (viewingEntry && viewingEntry._id === rejectTarget._id) {
        setViewingEntry(updatedEntry);
      }
      setRejectTarget(null);
      setRejectReason("");
      await fetchEntries();
    } catch (err: any) {
      setError(err?.message || "Failed to reject entry.");
    } finally {
      setRejecting(false);
    }
  };

  const statusBadgeClass = (status: LedgerStatus) => {
    if (status === "Approved") {
      return "bg-emerald-950 text-emerald-300 border-emerald-700";
    }
    if (status === "Rejected") {
      return "bg-rose-950 text-rose-300 border-rose-700";
    }
    return "bg-amber-950 text-amber-300 border-amber-700";
  };

  const canEditEntryRow = (entry: LedgerEntry): boolean => {
    if (!currentUser) return false;
    return canRoleEditEntry(currentUser.role, currentUser.userId, {
      employeeId: entry.employeeId,
      status: entry.status,
    }).allowed;
  };

  return (
    <div className="space-y-4 sm:space-y-5 pb-6">
      {/* Top Header + Add Entry */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-100 tracking-tight">
            Daily Cash Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            {isPrivileged
              ? "Standalone manual salesman entries for cross-checking with POS Daily Report"
              : "Your standalone End-of-Day manual entries (editable while Pending or Rejected)"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchEntries()}
            disabled={loading}
            title="Refresh list"
            className="p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 min-h-[44px] min-w-[44px] inline-flex items-center justify-center"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>

          <Link
            href="/daily-cash-ledger/add"
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-lg shadow-indigo-600/20 transition min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            <span>Add Entry</span>
          </Link>
        </div>
      </div>

      {/* 3 Clean KPI Summary Cards (Approved Only) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Card 1: Total Received (Approved) + Cash / Online / Card Breakdown */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Total Received (Approved)
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono text-indigo-400 mt-1">
                {formatRs(summary.totalReceived)}
              </div>
            </div>
            <div className="w-9 h-9 rounded-xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4 text-indigo-400" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 mt-3 border-t border-slate-800/80">
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Cash
              </div>
              <div className="text-xs font-bold font-mono text-slate-200 mt-0.5 truncate">
                {formatNum(summary.totalCashIn)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Online
              </div>
              <div className="text-xs font-bold font-mono text-slate-200 mt-0.5 truncate">
                {formatNum(summary.totalOnlineIn)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Card
              </div>
              <div className="text-xs font-bold font-mono text-slate-200 mt-0.5 truncate">
                {formatNum(summary.totalCardIn)}
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Total Net Sales (Approved) + Stock In / Stock Out Breakdown */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Total Net Sales (Approved)
              </div>
              <div className="text-xl sm:text-2xl font-extrabold font-mono text-emerald-400 mt-1">
                {formatRs(summary.totalNetSales)}
              </div>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-600/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-3 mt-3 border-t border-slate-800/80">
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Stock In
              </div>
              <div className="text-xs font-bold font-mono text-slate-200 mt-0.5 truncate">
                {formatNum(summary.totalStockIn)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Stock Out (Cost)
              </div>
              <div className="text-xs font-bold font-mono text-slate-200 mt-0.5 truncate">
                {formatNum(summary.totalStockOut)}
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: Total Profit (Approved) + Status Counts */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Total Profit (Approved)
              </div>
              <div
                className={`text-xl sm:text-2xl font-extrabold font-mono mt-1 ${
                  summary.totalProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {formatRs(summary.totalProfit)}
              </div>
            </div>
            <div
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                summary.totalProfit >= 0
                  ? "bg-emerald-600/15 border-emerald-500/30"
                  : "bg-rose-600/15 border-rose-500/30"
              }`}
            >
              <TrendingUp
                className={`w-4 h-4 ${
                  summary.totalProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3 mt-3 border-t border-slate-800/80">
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Approved
              </div>
              <div className="text-xs font-bold font-mono text-emerald-400 mt-0.5">
                {summary.approvedCount}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Pending
              </div>
              <div className="text-xs font-bold font-mono text-amber-400 mt-0.5">
                {summary.pendingCount}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Rejected
              </div>
              <div className="text-xs font-bold font-mono text-rose-400 mt-0.5">
                {summary.rejectedCount}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Pending Value Summary Strip (Unapproved totals shown separately so they never mix into Approved KPIs) */}
      {summary.pendingCount > 0 && (
        <div className="bg-amber-950/35 border border-amber-800/60 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-bold text-amber-300">
              <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Pending Approval ({summary.pendingCount}):</span>
            </span>
            <span className="text-slate-300">
              Received:{" "}
              <strong className="font-mono text-amber-200">
                {formatRs(summary.pendingReceived)}
              </strong>
            </span>
            <span className="text-slate-300">
              Net Sales:{" "}
              <strong className="font-mono text-amber-200">
                {formatRs(summary.pendingNetSales)}
              </strong>
            </span>
            <span className="text-slate-300">
              Profit:{" "}
              <strong
                className={`font-mono ${
                  summary.pendingProfit >= 0
                    ? "text-amber-200"
                    : "text-rose-300"
                }`}
              >
                {formatRs(summary.pendingProfit)}
              </strong>
            </span>
            <span className="text-[11px] text-amber-400/80">
              (Not counted in Approved KPIs above)
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setStatusFilter((prev) => (prev === "Pending" ? "" : "Pending"));
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-600/50 text-[11px] font-bold shrink-0 self-start sm:self-auto"
          >
            {statusFilter === "Pending" ? "Show All" : "Filter Pending"}
          </button>
        </div>
      )}

      {/* Filter Bar (Mobile-First Responsive) */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        {/* Quick Date Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-400 mr-1 inline-flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5 text-indigo-400" />
            <span>Range:</span>
          </span>
          {(
            [
              { id: "TODAY", label: "Today" },
              { id: "LAST_7", label: "Last 7 Days" },
              { id: "THIS_MONTH", label: "This Month" },
              { id: "ALL", label: "All Dates" },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition min-h-[36px] ${
                activePreset === p.id
                  ? "bg-indigo-600 text-white border-indigo-500"
                  : "bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Custom Dates + Role-Aware Dropdowns */}
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            isPrivileged ? "lg:grid-cols-5" : "lg:grid-cols-3"
          } gap-3`}
        >
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setActivePreset("CUSTOM");
                setPage(1);
              }}
              className="w-full min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setActivePreset("CUSTOM");
                setPage(1);
              }}
              className="w-full min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {isPrivileged && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Employee
                </label>
                <select
                  value={employeeId}
                  onChange={(e) => {
                    setEmployeeId(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">All Employees</option>
                  {employees.map((emp) => (
                    <option key={emp._id} value={emp._id}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Branch
                </label>
                <select
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value);
                    setPage(1);
                  }}
                  className="w-full min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">All Branches</option>
                  {branches.map((br) => (
                    <option key={br._id} value={br._id}>
                      {br.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 mb-1">
              Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            >
              <option value="">All Status</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select>
          </div>
        </div>
      </div>

      {toast && (
        <div className="p-3 rounded-xl bg-emerald-950/90 border border-emerald-800 text-emerald-200 text-xs sm:text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-rose-950/90 border border-rose-800 text-rose-200 text-xs sm:text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading / Empty State (Keep previous rows visible while filtering) */}
      {loading && !hasLoadedOnce ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 flex flex-col items-center justify-center gap-2.5 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
          <span className="text-xs font-medium">Loading ledger entries...</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-300">
            No Daily Cash Ledger entries found for the selected filter.
          </p>
          <p className="text-xs text-slate-400">
            Adjust the date range or submit a new End-of-Day entry.
          </p>
          <Link
            href="/daily-cash-ledger/add"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold min-h-[42px]"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Entry</span>
          </Link>
        </div>
      ) : (
        <div className={loading ? "opacity-60 transition-opacity pointer-events-none" : "transition-opacity"}>
          {/* MOBILE VIEW (< lg): Clean Stacked Touch-Friendly Entry Cards */}
          <div className="lg:hidden space-y-3">
            {entries.map((entry) => {
              const editable = canEditEntryRow(entry);
              const diff =
                Math.round(
                  (entry.totalReceived - entry.remainingBalancePaid) * 100
                ) / 100;
              const hasMismatch = Math.abs(diff) > 0.009;

              return (
                <div
                  key={entry._id}
                  className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-indigo-400">
                          #{entry.entryNumber}
                        </span>
                        <span className="text-sm font-bold text-slate-100">
                          {entry.employeeName}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {entry.branchName} · {formatDisplayDate(entry.entryDate)}
                      </div>
                    </div>

                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${statusBadgeClass(
                        entry.status
                      )}`}
                    >
                      {entry.status}
                    </span>
                  </div>

                  {/* 3-Column Metrics */}
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/80">
                    <div className="bg-slate-950/70 rounded-lg p-2.5 border border-slate-800">
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Received
                      </div>
                      <div className="text-xs font-bold font-mono text-indigo-300 mt-0.5">
                        {formatNum(entry.totalReceived)}
                      </div>
                    </div>
                    <div className="bg-slate-950/70 rounded-lg p-2.5 border border-slate-800">
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Net Sales
                      </div>
                      <div className="text-xs font-bold font-mono text-slate-100 mt-0.5">
                        {formatNum(entry.totalNetSales)}
                      </div>
                    </div>
                    <div className="bg-slate-950/70 rounded-lg p-2.5 border border-slate-800">
                      <div className="text-[10px] uppercase font-semibold text-slate-400">
                        Profit
                      </div>
                      <div
                        className={`text-xs font-bold font-mono mt-0.5 ${
                          entry.profit >= 0 ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {formatNum(entry.profit)}
                      </div>
                    </div>
                  </div>

                  {hasMismatch && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-950/50 border border-amber-800/70 text-[11px] text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>
                        Received vs Bal. Paid diff:{" "}
                        <strong className="font-mono">
                          {formatRs(Math.abs(diff))}
                        </strong>
                      </span>
                    </div>
                  )}

                  {entry.status === "Rejected" && entry.rejectionReason && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/50 border border-rose-800/70 text-[11px] text-rose-200 flex items-start gap-1.5">
                      <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <span>
                        <strong>Rejected:</strong> {entry.rejectionReason}
                      </span>
                    </div>
                  )}

                  {/* Touch-Friendly Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewingEntry(entry)}
                      className="flex-1 min-w-[80px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/40 text-xs font-bold min-h-[42px]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View</span>
                    </button>

                    {editable && (
                      <Link
                        href={`/daily-cash-ledger/${entry._id}/edit`}
                        className="flex-1 min-w-[80px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold min-h-[42px]"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>
                          {!isPrivileged && entry.status === "Rejected"
                            ? "Fix & Edit"
                            : "Edit"}
                        </span>
                      </Link>
                    )}

                    {isPrivileged && entry.status !== "Approved" && (
                      <button
                        type="button"
                        disabled={approvingId === entry._id}
                        onClick={() => void handleApprove(entry)}
                        className="flex-1 min-w-[90px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold min-h-[42px] disabled:opacity-50"
                      >
                        {approvingId === entry._id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Approve</span>
                      </button>
                    )}

                    {isPrivileged && entry.status !== "Rejected" && (
                      <button
                        type="button"
                        onClick={() => openRejectModal(entry)}
                        className="flex-1 min-w-[85px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/70 text-rose-300 border border-rose-700/70 text-xs font-bold min-h-[42px]"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* DESKTOP VIEW (lg+): Crisp 15-Column Table */}
          <div className="hidden lg:block bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-slate-950/70 text-slate-400 uppercase font-semibold border-b border-slate-800 text-[11px]">
                  <tr>
                    <th className="py-3 px-2.5">ID</th>
                    <th className="py-3 px-2.5">Employee</th>
                    <th className="py-3 px-2.5">Branch</th>
                    <th className="py-3 px-2.5">Date</th>
                    <th className="py-3 px-2.5 text-right">Cash In</th>
                    <th className="py-3 px-2.5 text-right">Online In</th>
                    <th className="py-3 px-2.5 text-right">Card In</th>
                    <th className="py-3 px-2.5 text-right">Total Received</th>
                    <th className="py-3 px-2.5 text-right">Stock In</th>
                    <th className="py-3 px-2.5 text-right">Stock Out</th>
                    <th className="py-3 px-2.5 text-right">Bal. Paid</th>
                    <th className="py-3 px-2.5 text-right">Net Sales</th>
                    <th className="py-3 px-2.5 text-right">Profit</th>
                    <th className="py-3 px-2.5 text-center">Status</th>
                    <th className="py-3 px-2.5 text-right">Options</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {entries.map((entry) => {
                    const editable = canEditEntryRow(entry);
                    const diff =
                      Math.round(
                        (entry.totalReceived - entry.remainingBalancePaid) * 100
                      ) / 100;
                    const hasMismatch = Math.abs(diff) > 0.009;

                    return (
                      <tr
                        key={entry._id}
                        className="hover:bg-slate-800/40 transition"
                      >
                        <td className="py-3 px-2.5 font-mono font-bold text-indigo-400 whitespace-nowrap">
                          #{entry.entryNumber}
                        </td>
                        <td className="py-3 px-2.5 font-semibold text-slate-100 whitespace-nowrap">
                          {entry.employeeName}
                        </td>
                        <td className="py-3 px-2.5 text-slate-400 whitespace-nowrap">
                          {entry.branchName}
                        </td>
                        <td className="py-3 px-2.5 whitespace-nowrap">
                          {formatDisplayDate(entry.entryDate)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono">
                          {formatNum(entry.cashIn)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono">
                          {formatNum(entry.onlineIn)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono">
                          {formatNum(entry.cardIn)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono font-bold text-indigo-300 whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            {hasMismatch && (
                              <span
                                title={`Total Received differs from Bal. Paid by ${formatRs(
                                  Math.abs(diff)
                                )}`}
                              >
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                              </span>
                            )}
                            <span>{formatNum(entry.totalReceived)}</span>
                          </div>
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono">
                          {formatNum(entry.stockValueIn)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono">
                          {formatNum(entry.stockValueOut)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono">
                          {formatNum(entry.remainingBalancePaid)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono font-bold text-slate-100">
                          {formatNum(entry.totalNetSales)}
                        </td>
                        <td
                          className={`py-3 px-2.5 text-right font-mono font-bold whitespace-nowrap ${
                            entry.profit >= 0
                              ? "text-emerald-400"
                              : "text-rose-400"
                          }`}
                        >
                          {formatNum(entry.profit)}
                        </td>
                        <td className="py-3 px-2.5 text-center whitespace-nowrap">
                          <span
                            title={
                              entry.status === "Rejected" && entry.rejectionReason
                                ? `Reason: ${entry.rejectionReason}`
                                : undefined
                            }
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass(
                              entry.status
                            )}`}
                          >
                            {entry.status}
                          </span>
                        </td>
                        <td className="py-3 px-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingEntry(entry)}
                              className="px-2.5 py-1 rounded-md bg-indigo-600/20 hover:bg-indigo-600/35 text-indigo-300 border border-indigo-500/40 text-[11px] font-bold"
                            >
                              View
                            </button>

                            {isPrivileged && entry.status !== "Approved" && (
                              <button
                                type="button"
                                disabled={approvingId === entry._id}
                                onClick={() => void handleApprove(entry)}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold disabled:opacity-50"
                              >
                                {approvingId === entry._id ? "..." : "Approve"}
                              </button>
                            )}

                            {isPrivileged && entry.status !== "Rejected" && (
                              <button
                                type="button"
                                onClick={() => openRejectModal(entry)}
                                className="px-2.5 py-1 rounded-md bg-rose-950/70 hover:bg-rose-900/80 text-rose-300 border border-rose-700/70 text-[11px] font-bold"
                              >
                                Reject
                              </button>
                            )}

                            {editable && (
                              <Link
                                href={`/daily-cash-ledger/${entry._id}/edit`}
                                className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-semibold"
                              >
                                Edit
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-xs text-slate-300">
              <span>
                Page <strong>{pagination.page}</strong> of{" "}
                <strong>{pagination.totalPages}</strong> ({pagination.total}{" "}
                entries)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Responsive View Details Modal */}
      {viewingEntry && (
        <div
          onClick={() => setViewingEntry(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-slate-800 rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-800 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-100">
                  Cash Ledger Entry Details
                </h2>
                <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-xs font-bold text-indigo-300">
                  #{viewingEntry.entryNumber}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusBadgeClass(
                    viewingEntry.status
                  )}`}
                >
                  {viewingEntry.status}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setViewingEntry(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {Math.abs(
                viewingEntry.totalReceived - viewingEntry.remainingBalancePaid
              ) > 0.009 && (
                <div className="p-3 rounded-xl bg-amber-950/60 border border-amber-700/70 text-xs text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Total Received ({formatRs(viewingEntry.totalReceived)})
                    differs from Remaining Balance Paid (
                    {formatRs(viewingEntry.remainingBalancePaid)}) by{" "}
                    <strong className="font-mono">
                      {formatRs(
                        Math.abs(
                          viewingEntry.totalReceived -
                            viewingEntry.remainingBalancePaid
                        )
                      )}
                    </strong>
                    .
                  </span>
                </div>
              )}

              {/* Detail Grid */}
              <div className="border border-slate-800 rounded-xl overflow-hidden text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">ID</span>
                    <span className="font-mono font-bold text-slate-100">
                      #{viewingEntry.entryNumber}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">Employee</span>
                    <span className="font-bold text-slate-100">
                      {viewingEntry.employeeName}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">Branch</span>
                    <span className="text-slate-200">
                      {viewingEntry.branchName}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">Date</span>
                    <span className="text-slate-200 font-semibold">
                      {formatDisplayDate(viewingEntry.entryDate)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">Cash In</span>
                    <span className="font-mono text-slate-100">
                      {formatRs(viewingEntry.cashIn)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">
                      Online In
                    </span>
                    <span className="font-mono text-slate-100">
                      {formatRs(viewingEntry.onlineIn)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">Card In</span>
                    <span className="font-mono text-slate-100">
                      {formatRs(viewingEntry.cardIn)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">
                      Cash Adjustment
                    </span>
                    <span className="font-mono text-slate-200">
                      {viewingEntry.cashAdjustmentType === "subtract" ? "-" : "+"}
                      {formatRs(viewingEntry.cashAdjustmentAmount)}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between items-center p-3 bg-indigo-600/15 border-b border-slate-800">
                  <span className="font-bold text-indigo-300">
                    Total Received
                  </span>
                  <span className="font-mono font-extrabold text-sm text-indigo-300">
                    {formatRs(viewingEntry.totalReceived)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">
                      Stock Value In
                    </span>
                    <span className="font-mono text-slate-100">
                      {formatRs(viewingEntry.stockValueIn)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">
                      Stock Value Out
                    </span>
                    <span className="font-mono text-slate-100">
                      {formatRs(viewingEntry.stockValueOut)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">
                      Remaining Balance Paid
                    </span>
                    <span className="font-mono text-slate-100">
                      {formatRs(viewingEntry.remainingBalancePaid)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">
                      Stock Adjustment
                    </span>
                    <span className="font-mono text-slate-200">
                      {viewingEntry.stockAdjustmentType === "subtract"
                        ? "-"
                        : "+"}
                      {formatRs(viewingEntry.stockAdjustmentAmount)}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between items-center p-3 bg-emerald-600/15 border-b border-slate-800">
                  <span className="font-bold text-emerald-300">
                    Total Net Sales
                  </span>
                  <span className="font-mono font-extrabold text-sm text-emerald-300">
                    {formatRs(viewingEntry.totalNetSales)}
                  </span>
                </div>

                <div
                  className={`flex justify-between items-center p-3 border-b border-slate-800 ${
                    viewingEntry.profit >= 0
                      ? "bg-emerald-950/40"
                      : "bg-rose-950/40"
                  }`}
                >
                  <span className="font-bold text-slate-200">
                    Profit (Net Sales − Stock Out)
                  </span>
                  <span
                    className={`font-mono font-extrabold text-sm ${
                      viewingEntry.profit >= 0
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }`}
                  >
                    {formatRs(viewingEntry.profit)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 border-b border-slate-800">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">Status</span>
                    <span className="font-bold text-slate-100">
                      {viewingEntry.status}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">
                      {viewingEntry.status === "Rejected"
                        ? "Rejected On"
                        : "Approved On"}
                    </span>
                    <span className="text-slate-200 text-right">
                      {viewingEntry.status === "Rejected"
                        ? viewingEntry.rejectedAt
                          ? `${formatDateTime(viewingEntry.rejectedAt)}${
                              viewingEntry.rejectedByName
                                ? ` (${viewingEntry.rejectedByName})`
                                : ""
                            }`
                          : "—"
                        : viewingEntry.approvedAt
                        ? `${formatDateTime(viewingEntry.approvedAt)}${
                            viewingEntry.approvedByName
                              ? ` (${viewingEntry.approvedByName})`
                              : ""
                          }`
                        : "—"}
                    </span>
                  </div>
                </div>

                {viewingEntry.status === "Rejected" &&
                  viewingEntry.rejectionReason && (
                    <div className="p-3 bg-rose-950/40 border-b border-slate-800 text-rose-200">
                      <span className="font-bold text-rose-300">
                        Rejection Reason:{" "}
                      </span>
                      <span>{viewingEntry.rejectionReason}</span>
                    </div>
                  )}

                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0">
                  <div className="flex justify-between p-3 sm:border-r border-slate-800">
                    <span className="text-slate-400 font-semibold">
                      Created On
                    </span>
                    <span className="text-slate-300">
                      {formatDateTime(viewingEntry.createdAt)}
                    </span>
                  </div>
                  <div className="flex justify-between p-3">
                    <span className="text-slate-400 font-semibold">
                      Updated On
                    </span>
                    <span className="text-slate-300">
                      {formatDateTime(viewingEntry.updatedAt)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Description & Note */}
              {(viewingEntry.description || viewingEntry.note) && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2 text-xs">
                  <div className="font-bold text-slate-300">
                    Description &amp; Note
                  </div>
                  {viewingEntry.description && (
                    <p className="text-slate-200 font-medium">
                      {viewingEntry.description}
                    </p>
                  )}
                  {viewingEntry.note && (
                    <p className="text-slate-400 whitespace-pre-wrap">
                      {viewingEntry.note}
                    </p>
                  )}
                </div>
              )}

              {/* Attached Receipt Images */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-300">
                  Attached Receipt Images (
                  {viewingEntry.receiptImages?.length || 0})
                </div>
                {viewingEntry.receiptImages &&
                viewingEntry.receiptImages.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {viewingEntry.receiptImages.map((img, idx) => (
                      <button
                        key={`${img.publicId}-${idx}`}
                        type="button"
                        onClick={() => setLightboxUrl(img.url)}
                        className="relative group rounded-xl overflow-hidden border border-slate-700 bg-slate-950 aspect-[4/3]"
                      >
                        <img
                          src={img.url}
                          alt={`Receipt ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/70 text-white">
                          <ZoomIn className="w-3.5 h-3.5" />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 italic">
                    No receipt images attached.
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900 flex flex-wrap items-center justify-end gap-2 shrink-0">
              {isPrivileged && viewingEntry.status !== "Approved" && (
                <button
                  type="button"
                  disabled={approvingId === viewingEntry._id}
                  onClick={() => void handleApprove(viewingEntry)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold min-h-[42px] disabled:opacity-50"
                >
                  {approvingId === viewingEntry._id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Approve Entry</span>
                </button>
              )}

              {isPrivileged && viewingEntry.status !== "Rejected" && (
                <button
                  type="button"
                  onClick={() => openRejectModal(viewingEntry)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-700 text-xs font-bold min-h-[42px]"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Reject Entry</span>
                </button>
              )}

              {canEditEntryRow(viewingEntry) && (
                <Link
                  href={`/daily-cash-ledger/${viewingEntry._id}/edit`}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-bold min-h-[42px]"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>
                    {!isPrivileged && viewingEntry.status === "Rejected"
                      ? "Fix & Re-Submit"
                      : "Edit Entry"}
                  </span>
                </Link>
              )}

              <button
                type="button"
                onClick={() => setViewingEntry(null)}
                className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold min-h-[42px]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Entry Confirmation Modal */}
      {rejectTarget && (
        <div
          onClick={() => !rejecting && setRejectTarget(null)}
          className="fixed inset-0 z-[55] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-rose-800/70 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-950 border border-rose-800 flex items-center justify-center shrink-0">
                  <XCircle className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-100">
                    Reject Entry #{rejectTarget.entryNumber}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {rejectTarget.employeeName} ·{" "}
                    {formatDisplayDate(rejectTarget.entryDate)} (
                    {formatRs(rejectTarget.totalReceived)})
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={rejecting}
                onClick={() => setRejectTarget(null)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmReject} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Rejection Reason (shown to salesman so they can fix &amp; re-submit)
                </label>
                <textarea
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Cash total is Rs 2,000 short vs POS daily report"
                  maxLength={500}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-rose-500"
                />
              </div>

              <p className="text-[11px] text-rose-300/90">
                This entry will be excluded from Approved KPI totals and Pending
                totals immediately.
              </p>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  disabled={rejecting}
                  onClick={() => setRejectTarget(null)}
                  className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rejecting}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold min-h-[42px] disabled:opacity-50"
                >
                  {rejecting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <XCircle className="w-4 h-4" />
                  )}
                  <span>Confirm Reject</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fullscreen Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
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
}
