"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
  DailyCashLedgerForm,
  type LedgerEmployeeOption,
} from "@/components/DailyCashLedgerForm";

export default function AddDailyCashLedgerPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [salesmanDateBounds, setSalesmanDateBounds] = useState({
    minDate: "",
    maxDate: "",
  });
  const [employees, setEmployees] = useState<LedgerEmployeeOption[]>([]);

  useEffect(() => {
    let active = true;
    const loadContext = async () => {
      try {
        setLoading(true);
        setError("");
        const res = await fetch("/api/daily-cash-ledger?metaOnly=true");
        const json = await res.json();
        if (!active) return;

        if (!res.ok || !json.success) {
          setError(
            json.error || "You do not have permission to access Daily Cash Ledger."
          );
          return;
        }

        setCurrentUser(json.data.currentUser);
        setSalesmanDateBounds(json.data.salesmanDateBounds);
        setEmployees(json.data.employees || []);
      } catch (err: any) {
        if (active) {
          setError(err?.message || "Failed to load form context.");
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadContext();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
        <span className="text-xs font-medium">Loading End-of-Day entry form...</span>
      </div>
    );
  }

  if (error || !currentUser) {
    return (
      <div className="max-w-lg mx-auto mt-10 bg-slate-900 border border-rose-800/70 rounded-xl p-6 text-center space-y-4">
        <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-100">Access Restricted</h2>
        <p className="text-xs text-slate-400">
          {error || "Unable to load your profile."}
        </p>
        <Link
          href="/daily-cash-ledger"
          className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700"
        >
          Back to Daily Cash Ledger
        </Link>
      </div>
    );
  }

  return (
    <DailyCashLedgerForm
      mode="create"
      currentUser={currentUser}
      salesmanDateBounds={salesmanDateBounds}
      employees={employees}
    />
  );
}
