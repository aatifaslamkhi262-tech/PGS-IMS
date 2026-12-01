"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, Loader2, Lock } from "lucide-react";
import {
  DailyCashLedgerForm,
  type DailyCashLedgerInitialData,
  type LedgerEmployeeOption,
} from "@/components/DailyCashLedgerForm";

export default function EditDailyCashLedgerPage() {
  const params = useParams();
  const id = String(params?.id || "");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lockedReason, setLockedReason] = useState("");
  const [entry, setEntry] = useState<DailyCashLedgerInitialData | null>(null);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [salesmanDateBounds, setSalesmanDateBounds] = useState({
    minDate: "",
    maxDate: "",
  });
  const [employees, setEmployees] = useState<LedgerEmployeeOption[]>([]);

  useEffect(() => {
    if (!id) return;
    let active = true;
    const loadEntry = async () => {
      try {
        setLoading(true);
        setError("");
        setLockedReason("");

        const res = await fetch(`/api/daily-cash-ledger/${id}`);
        const json = await res.json();
        if (!active) return;

        if (!res.ok || !json.success) {
          setError(json.error || "Failed to load ledger entry.");
          return;
        }

        const { entry: doc, permissions, currentUser: user, salesmanDateBounds: bounds, employees: empList } =
          json.data;

        setCurrentUser(user);
        setSalesmanDateBounds(bounds);
        setEmployees(empList || []);

        if (!permissions?.canEdit) {
          setLockedReason(
            permissions?.editBlockedReason ||
              "This entry is locked and cannot be edited."
          );
          return;
        }

        setEntry({
          _id: doc._id,
          entryNumber: doc.entryNumber,
          employeeId: doc.employeeId,
          employeeName: doc.employeeName,
          branchId: doc.branchId,
          branchName: doc.branchName,
          entryDate: doc.entryDate,
          cashIn: doc.cashIn,
          onlineIn: doc.onlineIn,
          cardIn: doc.cardIn,
          cashAdjustmentType: doc.cashAdjustmentType,
          cashAdjustmentAmount: doc.cashAdjustmentAmount,
          stockValueIn: doc.stockValueIn,
          stockValueOut: doc.stockValueOut,
          remainingBalancePaid: doc.remainingBalancePaid,
          stockAdjustmentType: doc.stockAdjustmentType,
          stockAdjustmentAmount: doc.stockAdjustmentAmount,
          description: doc.description,
          note: doc.note,
          receiptImages: doc.receiptImages || [],
          status: doc.status,
          rejectionReason: doc.rejectionReason || "",
          rejectedByName: doc.rejectedByName || "",
        });
      } catch (err: any) {
        if (active) {
          setError(err?.message || "Failed to load entry.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadEntry();
    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
        <span className="text-xs font-medium">Loading ledger entry...</span>
      </div>
    );
  }

  if (lockedReason) {
    return (
      <div className="max-w-lg mx-auto mt-10 bg-slate-900 border border-amber-800/70 rounded-xl p-6 text-center space-y-4">
        <Lock className="w-8 h-8 text-amber-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-100">Entry Locked</h2>
        <p className="text-xs sm:text-sm text-slate-300">{lockedReason}</p>
        <Link
          href="/daily-cash-ledger"
          className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold min-h-[44px]"
        >
          Back to Daily Cash Ledger
        </Link>
      </div>
    );
  }

  if (error || !entry || !currentUser) {
    return (
      <div className="max-w-lg mx-auto mt-10 bg-slate-900 border border-rose-800/70 rounded-xl p-6 text-center space-y-4">
        <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-100">
          Unable to Load Entry
        </h2>
        <p className="text-xs text-slate-400">{error || "Entry not found."}</p>
        <Link
          href="/daily-cash-ledger"
          className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 min-h-[44px]"
        >
          Back to Daily Cash Ledger
        </Link>
      </div>
    );
  }

  return (
    <DailyCashLedgerForm
      mode="edit"
      currentUser={currentUser}
      salesmanDateBounds={salesmanDateBounds}
      employees={employees}
      initialData={entry}
    />
  );
}
