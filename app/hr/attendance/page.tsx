"use client";

import React, { useEffect, useMemo, useState } from "react";
import { HRSubNav } from "@/components/HRSubNav";
import {
  AlertTriangle,
  Check,
  X,
  Edit2,
  Calendar,
  CalendarRange,
  RefreshCw,
  User,
  Download,
  Printer,
} from "lucide-react";

const MAX_RANGE_DAYS = 90;

function toHHMMInPKT(isoDate?: string | null): string {
  if (!isoDate) return "";
  const d = new Date(new Date(isoDate).getTime() + 5 * 60 * 60 * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatMinutesAsHM(totalMinutes: number = 0): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function getTodayPKT(): string {
  const pkt = new Date(Date.now() + 5 * 60 * 60 * 1000);
  const y = pkt.getUTCFullYear();
  const m = String(pkt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(pkt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getMonthBounds(year: number, monthIndex0: number): { start: string; end: string } {
  const first = new Date(Date.UTC(year, monthIndex0, 1));
  const last = new Date(Date.UTC(year, monthIndex0 + 1, 0));
  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
      dt.getUTCDate()
    ).padStart(2, "0")}`;
  return { start: fmt(first), end: fmt(last) };
}

function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

function countInclusiveDays(start: string, end: string): number {
  if (!start || !end) return 0;
  const [sy, sm, sd] = start.split("-").map((n) => parseInt(n, 10));
  const [ey, em, ed] = end.split("-").map((n) => parseInt(n, 10));
  const sMs = Date.UTC(sy, sm - 1, sd);
  const eMs = Date.UTC(ey, em - 1, ed);
  return Math.floor((eMs - sMs) / (24 * 60 * 60 * 1000)) + 1;
}

function formatReadableDate(dateStr: string): string {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d).padStart(2, "0")} ${months[m - 1] || ""} ${y}`;
}

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeHtml(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export default function HRAttendancePage() {
  const todayDefault = useMemo(() => getTodayPKT(), []);
  const initialMonth = useMemo(() => {
    const [y, m] = todayDefault.split("-").map((n) => parseInt(n, 10));
    return getMonthBounds(y, m - 1);
  }, [todayDefault]);

  const [viewMode, setViewMode] = useState<"SINGLE" | "RANGE">("SINGLE");
  const [date, setDate] = useState<string>(todayDefault);
  const [startDate, setStartDate] = useState<string>(initialMonth.start);
  const [endDate, setEndDate] = useState<string>(initialMonth.end);

  const [locationId, setLocationId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [locations, setLocations] = useState<any[]>([]);
  const [employeeOptions, setEmployeeOptions] = useState<any[]>([]);

  const [tab, setTab] = useState<
    "ALL" | "ATTENTION" | "PRESENT" | "ABSENT" | "OFF"
  >("ALL");

  const [rows, setRows] = useState<any[]>([]);
  const [rangeSummary, setRangeSummary] = useState<any | null>(null);
  const [selectedEmployeeInfo, setSelectedEmployeeInfo] = useState<any | null>(
    null
  );
  const [unresolvedAlerts, setUnresolvedAlerts] = useState<any[]>([]);
  const [holidayToday, setHolidayToday] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Manual Correction Modal
  const [editingRow, setEditingRow] = useState<any | null>(null);
  const [editDate, setEditDate] = useState("");
  const [checkInTime, setCheckInTime] = useState("");
  const [checkOutTime, setCheckOutTime] = useState("");
  const [statusOverride, setStatusOverride] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const rangeDayCount = useMemo(
    () => countInclusiveDays(startDate, endDate),
    [startDate, endDate]
  );

  const fetchAttendance = async (overrides?: {
    mode?: "SINGLE" | "RANGE";
    date?: string;
    startDate?: string;
    endDate?: string;
    locationId?: string;
    employeeId?: string;
  }) => {
    const activeMode = overrides?.mode ?? viewMode;
    const activeDate = overrides?.date ?? date;
    const activeStart = overrides?.startDate ?? startDate;
    const activeEnd = overrides?.endDate ?? endDate;
    const activeLoc = overrides?.locationId ?? locationId;
    const activeEmp = overrides?.employeeId ?? employeeId;

    // Performance Guard #4: Range mode requires a specific employee & <= 90 days
    if (activeMode === "RANGE") {
      if (!activeEmp) {
        setRows([]);
        setRangeSummary(null);
        setSelectedEmployeeInfo(null);
        setHolidayToday(null);
        setError("");
        // Keep employee dropdown & branch list synced if branch filter changed
        try {
          const metaParams = new URLSearchParams();
          if (activeDate) metaParams.set("date", activeDate);
          if (activeLoc) metaParams.set("locationId", activeLoc);
          const [metaRes, locRes] = await Promise.all([
            fetch(`/api/hr/attendance?${metaParams.toString()}`),
            locations.length === 0 ? fetch("/api/locations") : Promise.resolve(null),
          ]);
          const metaJson = await metaRes.json();
          if (metaJson.success && Array.isArray(metaJson.data.employees)) {
            setEmployeeOptions(metaJson.data.employees);
          }
          if (locRes) {
            const locJson = await locRes.json();
            if (locJson.success) setLocations(locJson.data || []);
          }
        } catch {
          // ignore silent dropdown refresh errors
        } finally {
          setLoading(false);
        }
        return;
      }
      const days = countInclusiveDays(activeStart, activeEnd);
      if (!activeStart || !activeEnd || days <= 0) {
        setError("From Date must be on or before To Date.");
        setRows([]);
        setRangeSummary(null);
        setLoading(false);
        return;
      }
      if (days > MAX_RANGE_DAYS) {
        setError(
          `Custom date range is limited to ${MAX_RANGE_DAYS} days max (currently ${days} days). Please select a shorter range.`
        );
        setRows([]);
        setRangeSummary(null);
        setLoading(false);
        return;
      }
    }

    try {
      setLoading(true);
      setError("");
      const params = new URLSearchParams();
      if (activeMode === "RANGE") {
        params.set("startDate", activeStart);
        params.set("endDate", activeEnd);
        params.set("employeeId", activeEmp);
      } else {
        if (activeDate) params.set("date", activeDate);
        if (activeEmp) params.set("employeeId", activeEmp);
      }
      if (activeLoc) params.set("locationId", activeLoc);

      const [attRes, locRes] = await Promise.all([
        fetch(`/api/hr/attendance?${params.toString()}`),
        locations.length === 0 ? fetch("/api/locations") : Promise.resolve(null),
      ]);
      const attJson = await attRes.json();
      if (attJson.success) {
        if (activeMode === "SINGLE" && !activeDate && attJson.data.date) {
          setDate(attJson.data.date);
        }
        setRows(attJson.data.rows || []);
        setUnresolvedAlerts(attJson.data.unresolvedAlerts || []);
        setHolidayToday(attJson.data.holidayToday || null);
        setRangeSummary(attJson.data.rangeSummary || null);
        setSelectedEmployeeInfo(attJson.data.selectedEmployee || null);
        if (Array.isArray(attJson.data.employees)) {
          setEmployeeOptions(attJson.data.employees);
        }
      } else {
        setError(attJson.error || "Failed to load attendance sheet");
        setRows([]);
        setRangeSummary(null);
      }

      if (locRes) {
        const locJson = await locRes.json();
        if (locJson.success) setLocations(locJson.data || []);
      }
    } catch (err: any) {
      setError(err.message || "Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAttendance();
  }, [viewMode, date, startDate, endDate, locationId, employeeId]);

  const applyRangePreset = (
    preset: "THIS_MONTH" | "LAST_MONTH" | "LAST_7" | "LAST_30"
  ) => {
    const today = getTodayPKT();
    const [y, m] = today.split("-").map((n) => parseInt(n, 10));
    if (preset === "THIS_MONTH") {
      const b = getMonthBounds(y, m - 1);
      setStartDate(b.start);
      setEndDate(b.end);
    } else if (preset === "LAST_MONTH") {
      const b = getMonthBounds(y, m - 2);
      setStartDate(b.start);
      setEndDate(b.end);
    } else if (preset === "LAST_7") {
      setStartDate(addDaysToDateStr(today, -6));
      setEndDate(today);
    } else if (preset === "LAST_30") {
      setStartDate(addDaysToDateStr(today, -29));
      setEndDate(today);
    }
  };

  const handleEarlyClaimDecision = async (
    attendanceId: string,
    decision: "APPROVE_EARLY_ARRIVAL" | "REJECT_EARLY_ARRIVAL"
  ) => {
    try {
      setError("");
      setMessage("");
      const res = await fetch("/api/hr/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: decision,
          attendanceId,
          reason:
            decision === "APPROVE_EARLY_ARRIVAL"
              ? "Verified early arrival before Kiosk PC turned on"
              : "Rejected unverified early arrival claim",
        }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage(json.message);
        fetchAttendance();
      } else {
        setError(json.error || "Action failed");
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const openCorrectionModal = (
    emp: any,
    attRecord: any | null,
    recordDate: string
  ) => {
    setEditingRow({ employee: emp, attendance: attRecord });
    setEditDate(recordDate);
    setCheckInTime(
      attRecord?.checkIn
        ? toHHMMInPKT(attRecord.checkIn)
        : emp.shiftStartTime || "10:00"
    );
    setCheckOutTime(
      attRecord?.checkOut
        ? toHHMMInPKT(attRecord.checkOut)
        : emp.shiftEndTime || "20:00"
    );
    setStatusOverride(
      attRecord?.status === "MISSING_CHECKOUT" ? "" : attRecord?.status || ""
    );
    setReason(
      attRecord?.status === "MISSING_CHECKOUT"
        ? "Verified checkout time with gate guard register"
        : ""
    );
    setNotes(attRecord?.notes || "");
  };

  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow || !reason.trim()) return;

    try {
      setSubmitting(true);
      setError("");
      setMessage("");
      const res = await fetch("/api/hr/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "MANUAL_UPDATE",
          employeeId: editingRow.employee._id,
          date: editDate,
          checkInTime:
            statusOverride === "ABSENT" ||
            statusOverride === "PAID_OFF" ||
            statusOverride === "WEEKLY_OFF"
              ? ""
              : checkInTime,
          checkOutTime:
            statusOverride === "ABSENT" ||
            statusOverride === "PAID_OFF" ||
            statusOverride === "WEEKLY_OFF"
              ? ""
              : checkOutTime,
          statusOverride:
            statusOverride === "MISSING_CHECKOUT"
              ? undefined
              : statusOverride || undefined,
          reason: reason.trim(),
          notes,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage(json.message);
        setEditingRow(null);
        fetchAttendance();
      } else {
        setError(json.error || "Failed to save correction");
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const filteredRows = rows.filter((r) => {
    const st = r.effectiveStatus;
    const att = r.attendance;
    const needsAttention =
      st === "MISSING_CHECKOUT" ||
      st === "SHORT_HOURS" ||
      att?.claimedArrivalStatus === "PENDING" ||
      att?.flags?.includes("PIN_USED_NO_CARD");

    if (tab === "ATTENTION") return needsAttention;
    if (tab === "PRESENT")
      return [
        "PRESENT",
        "LATE",
        "HALF_DAY",
        "SHORT_HOURS",
        "PRESENT_ON_OFF_DAY",
      ].includes(st);
    if (tab === "ABSENT") return st === "ABSENT";
    if (tab === "OFF")
      return ["WEEKLY_OFF", "PAID_OFF", "HOLIDAY"].includes(st);
    return true;
  });

  const handleExportCSV = () => {
    if (filteredRows.length === 0) return;
    const headers = [
      "Date",
      "Day",
      "Employee",
      "Employee Code",
      "Designation",
      "Required Daily Hours",
      "Clock-In (PKT)",
      "Break Mins",
      "Clock-Out (PKT)",
      "Worked",
      "Late Mins",
      "Extra Mins",
      "Short Mins",
      "Status",
      "Notes",
    ];

    const lines = [headers.map(csvEscape).join(",")];
    for (const r of filteredRows) {
      const emp = r.employee;
      const att = r.attendance;
      const isOffDayWork =
        Boolean(r.isOffDayWork) || r.effectiveStatus === "PRESENT_ON_OFF_DAY";
      const extraMins = r.displayExtraMinutes ?? (isOffDayWork ? att?.workedMinutes || 0 : att?.extraMinutes || 0);
      const shortMins = r.displayShortMinutes ?? (isOffDayWork ? 0 : att?.shortMinutes || 0);
      lines.push(
        [
          r.date,
          r.dayName || "",
          emp.name,
          emp.employeeCode,
          emp.designation || "",
          isOffDayWork || r.isWeeklyOff || r.isHoliday ? 0 : emp.requiredDailyHours || 8,
          att?.checkIn ? toHHMMInPKT(att.checkIn) : "",
          att?.totalBreakMinutes || 0,
          att?.checkOut ? toHHMMInPKT(att.checkOut) : "",
          att?.checkOut ? formatMinutesAsHM(att.workedMinutes) : "",
          att?.lateMinutes || 0,
          extraMins,
          shortMins,
          r.effectiveStatus,
          att?.notes || (r.holidayName ? `Holiday: ${r.holidayName}` : ""),
        ]
          .map(csvEscape)
          .join(",")
      );
    }

    const blob = new Blob(["\uFEFF" + lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const empSlug =
      viewMode === "RANGE" && selectedEmployeeInfo
        ? selectedEmployeeInfo.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")
        : "daily";
    const fileLabel =
      viewMode === "RANGE"
        ? `attendance-${empSlug}-${startDate}-to-${endDate}.csv`
        : `attendance-${empSlug}-${date}.csv`;
    a.href = url;
    a.download = fileLabel;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePrintSheet = () => {
    if (filteredRows.length === 0) return;
    const win = window.open("", "_blank", "width=1024,height=768");
    if (!win) return;

    const title =
      viewMode === "RANGE" && selectedEmployeeInfo
        ? `Attendance Sheet — ${selectedEmployeeInfo.name} (${selectedEmployeeInfo.employeeCode})`
        : `Daily Attendance Sheet — ${formatReadableDate(date)}`;

    const subtitle =
      viewMode === "RANGE"
        ? `Period: ${formatReadableDate(startDate)} to ${formatReadableDate(endDate)} (${rangeDayCount} days) · Filter: ${tab}`
        : `Date: ${formatReadableDate(date)} · Filter: ${tab}`;

    const summaryHtml =
      viewMode === "RANGE" && rangeSummary
        ? `<div class="summary">
            <div><span>Work Days</span><strong>${rangeSummary.regularPresentDays ?? rangeSummary.presentDays} / ${rangeSummary.scheduledWorkingDays ?? rangeSummary.totalDays}${rangeSummary.workedOffDays > 0 ? ` (+${rangeSummary.workedOffDays} off)` : ""}</strong></div>
            <div><span>Late Days</span><strong>${rangeSummary.lateDays} (${rangeSummary.totalLateMinutes}m)</strong></div>
            <div><span>Absent</span><strong>${rangeSummary.absentDays}</strong></div>
            <div><span>Off / Holiday</span><strong>${rangeSummary.offDays + (rangeSummary.workedOffDays || 0)} / ${rangeSummary.holidayDays}</strong></div>
            <div><span>Worked / Target</span><strong>${rangeSummary.totalWorkedHours}h / ${rangeSummary.totalTargetHours}h</strong></div>
            <div><span>Extra / Short</span><strong>+${formatMinutesAsHM(rangeSummary.totalExtraMinutes)} / -${formatMinutesAsHM(rangeSummary.totalShortMinutes)}</strong></div>
          </div>`
        : "";

    const rowsHtml = filteredRows
      .map((r) => {
        const emp = r.employee;
        const att = r.attendance;
        const isOffDayWork =
          Boolean(r.isOffDayWork) || r.effectiveStatus === "PRESENT_ON_OFF_DAY";
        const col1 =
          viewMode === "RANGE"
            ? `<strong>${escapeHtml(formatReadableDate(r.date))}</strong> (${escapeHtml(r.dayName || "")})${
                r.holidayName ? `<div class="sub">${escapeHtml(r.holidayName)}</div>` : ""
              }`
            : `<strong>${escapeHtml(emp.name)}</strong><div class="sub">${escapeHtml(emp.employeeCode)} · ${escapeHtml(emp.designation || "")}</div>`;

        const workedCell = isOffDayWork
          ? `${att?.checkOut ? escapeHtml(formatMinutesAsHM(att.workedMinutes)) : "—"} / 0h (Off Day)`
          : `${att?.checkOut ? escapeHtml(formatMinutesAsHM(att.workedMinutes)) : "—"} / ${
              r.isWeeklyOff || r.isHoliday ? "0h" : `${emp.requiredDailyHours}h`
            }`;

        return `<tr>
          <td>${col1}</td>
          <td>${att?.checkIn ? escapeHtml(toHHMMInPKT(att.checkIn)) : "—"}${
          att?.lateMinutes > 0 ? ` <span class="muted">(+${att.lateMinutes}m)</span>` : ""
        }</td>
          <td>${att?.totalBreakMinutes ? `${att.totalBreakMinutes}m` : "0m"}</td>
          <td>${att?.checkOut ? escapeHtml(toHHMMInPKT(att.checkOut)) : att?.checkIn ? "In Shop" : "—"}</td>
          <td>${workedCell}</td>
          <td><span class="status">${escapeHtml(r.effectiveStatus.replace(/_/g, " "))}</span></td>
          <td>${escapeHtml(att?.notes || "")}</td>
        </tr>`;
      })
      .join("");

    win.document.write(`<!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(title)}</title>
          <style>
            @page { size: A4; margin: 12mm; }
            body { font-family: 'Segoe UI', Arial, sans-serif; color: #111827; font-size: 11px; margin: 0; }
            h1 { font-size: 16px; margin: 0 0 4px; }
            .meta { color: #4b5563; font-size: 11px; margin-bottom: 12px; }
            .summary { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 12px; }
            .summary div { border: 1px solid #d1d5db; border-radius: 5px; padding: 6px 8px; background: #f9fafb; }
            .summary span { display: block; font-size: 9px; text-transform: uppercase; color: #6b7280; }
            .summary strong { font-size: 12px; color: #111827; }
            table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
            th { background: #1f2937; color: #fff; text-align: left; padding: 6px 7px; font-size: 9.5px; text-transform: uppercase; }
            td { border-bottom: 1px solid #e5e7eb; padding: 5.5px 7px; vertical-align: top; }
            tr:nth-child(even) td { background: #f9fafb; }
            .sub { font-size: 9.5px; color: #6b7280; }
            .muted { font-size: 9.5px; color: #b45309; }
            .status { font-weight: 700; font-size: 9.5px; }
            .foot { margin-top: 12px; font-size: 9.5px; color: #6b7280; display: flex; justify-content: space-between; }
          </style>
        </head>
        <body>
          <h1>${escapeHtml(title)}</h1>
          <div class="meta">${escapeHtml(subtitle)}</div>
          ${summaryHtml}
          <table>
            <thead>
              <tr>
                <th>${viewMode === "RANGE" ? "Date & Day" : "Employee"}</th>
                <th>Clock-In</th>
                <th>Breaks</th>
                <th>Clock-Out</th>
                <th>Worked / Target</th>
                <th>Status</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <div class="foot">
            <span>PGS-IMS HR Attendance Report</span>
            <span>Printed: ${escapeHtml(new Date().toLocaleString())}</span>
          </div>
          <script>window.onload = function(){ window.print(); };</script>
        </body>
      </html>`);
    win.document.close();
  };

  const getStatusBadge = (st: string) => {
    switch (st) {
      case "PRESENT":
        return "bg-emerald-950 text-emerald-300 border-emerald-800";
      case "PRESENT_ON_OFF_DAY":
        return "bg-teal-950 text-teal-300 border-teal-800";
      case "LATE":
      case "SHORT_HOURS":
      case "HALF_DAY":
        return "bg-amber-950 text-amber-300 border-amber-800";
      case "MISSING_CHECKOUT":
        return "bg-amber-900 text-amber-100 border-amber-600";
      case "WEEKLY_OFF":
      case "PAID_OFF":
      case "HOLIDAY":
        return "bg-blue-950 text-blue-300 border-blue-800";
      case "UPCOMING":
        return "bg-slate-800 text-slate-400 border-slate-700";
      default:
        return "bg-rose-950 text-rose-300 border-rose-800";
    }
  };

  return (
    <div className="space-y-5">
      <HRSubNav />

      {/* Top Needs-Attention Queue (Missed Checkouts & Early Arrival Claims) */}
      {unresolvedAlerts.length > 0 && (
        <div className="bg-slate-900 border border-amber-700 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              <span>
                Pending HR Verification Queue ({unresolvedAlerts.length})
              </span>
            </h2>
            <span className="text-[11px] text-slate-400">
              Every action is logged to the Audit Trail
            </span>
          </div>

          <div className="divide-y divide-slate-800 border border-slate-800 rounded bg-slate-950">
            {unresolvedAlerts.map((alertItem) => {
              const emp = alertItem.employee;
              const isEarlyClaim =
                alertItem.claimedArrivalStatus === "PENDING";

              return (
                <div
                  key={alertItem._id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-slate-100">
                      {emp?.name || "Staff"} ({emp?.employeeCode})
                    </span>{" "}
                    <span className="font-mono text-slate-400">
                      on {alertItem.date}
                    </span>
                    {isEarlyClaim ? (
                      <div className="text-amber-300 mt-0.5">
                        <strong>System-Off Early Arrival Claim:</strong> Scanned
                        at {toHHMMInPKT(alertItem.checkIn)}, claimed actual
                        arrival at{" "}
                        <strong>
                          {toHHMMInPKT(alertItem.claimedArrivalTime)}
                        </strong>{" "}
                        — &ldquo;{alertItem.claimedArrivalReason}&rdquo;
                      </div>
                    ) : (
                      <div className="text-rose-300 mt-0.5">
                        <strong>MISSING CHECKOUT:</strong> Clocked in at{" "}
                        {toHHMMInPKT(alertItem.checkIn)}, forgot to scan out at
                        gate.
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isEarlyClaim ? (
                      <>
                        <button
                          onClick={() =>
                            handleEarlyClaimDecision(
                              alertItem._id,
                              "APPROVE_EARLY_ARRIVAL"
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white font-semibold"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>
                            Approve {toHHMMInPKT(alertItem.claimedArrivalTime)}
                          </span>
                        </button>
                        <button
                          onClick={() =>
                            handleEarlyClaimDecision(
                              alertItem._id,
                              "REJECT_EARLY_ARRIVAL"
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-rose-300 border border-slate-700 font-semibold"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() =>
                          openCorrectionModal(emp, alertItem, alertItem.date)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-semibold"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>Fix Checkout Time</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter & Date Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switcher */}
            <div className="inline-flex rounded bg-slate-950 border border-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("SINGLE")}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1.5 ${
                  viewMode === "SINGLE"
                    ? "bg-blue-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Single Day</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("RANGE")}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1.5 ${
                  viewMode === "RANGE"
                    ? "bg-blue-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5" />
                <span>Custom Date Range</span>
              </button>
            </div>

            {/* Branch Filter */}
            <select
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setEmployeeId("");
              }}
              className="bg-slate-950 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="">All Branches / Locations</option>
              {locations.map((loc) => (
                <option key={loc._id} value={loc._id}>
                  {loc.name}
                </option>
              ))}
            </select>

            {/* Employee / Salesman Dropdown */}
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded px-2.5 py-1">
              <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="bg-transparent text-xs text-slate-100 focus:outline-none py-0.5 pr-1"
              >
                <option value="" className="bg-slate-950 text-slate-300">
                  {viewMode === "RANGE"
                    ? "Select Employee / Salesman (Required)"
                    : "All Employees / Salesmen"}
                </option>
                {employeeOptions.map((emp) => (
                  <option
                    key={emp._id}
                    value={emp._id}
                    className="bg-slate-950 text-slate-100"
                  >
                    {emp.name} ({emp.employeeCode})
                    {emp.designation ? ` — ${emp.designation}` : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* Single Day Picker OR Custom Date Range Pickers */}
            {viewMode === "SINGLE" ? (
              <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none"
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5">
                  <span className="text-[10px] uppercase text-slate-400 font-semibold">
                    From
                  </span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5">
                  <span className="text-[10px] uppercase text-slate-400 font-semibold">
                    To
                  </span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none"
                  />
                </div>
                {rangeDayCount > 0 && (
                  <span
                    className={`px-2 py-1 rounded text-[11px] font-semibold border ${
                      rangeDayCount > MAX_RANGE_DAYS
                        ? "bg-rose-950 text-rose-300 border-rose-800"
                        : "bg-slate-950 text-slate-300 border-slate-800"
                    }`}
                  >
                    {rangeDayCount} day{rangeDayCount === 1 ? "" : "s"}
                    {rangeDayCount > MAX_RANGE_DAYS ? ` (Max ${MAX_RANGE_DAYS})` : ""}
                  </span>
                )}
              </div>
            )}

            <button
              onClick={() => fetchAttendance()}
              className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>

          {/* Export / Print Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredRows.length === 0}
              className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePrintSheet}
              disabled={filteredRows.length === 0}
              className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Sheet</span>
            </button>
          </div>
        </div>

        {/* Bottom Row: Quick Range Presets (Range Mode) + Status Filter Tabs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
          {viewMode === "RANGE" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400 font-semibold mr-1">
                Quick Range:
              </span>
              {[
                { id: "THIS_MONTH", label: "This Month" },
                { id: "LAST_MONTH", label: "Last Month" },
                { id: "LAST_7", label: "Last 7 Days" },
                { id: "LAST_30", label: "Last 30 Days" },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyRangePreset(p.id as any)}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800"
                >
                  {p.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-slate-400">
              Showing{" "}
              <span className="text-slate-200 font-semibold">
                {employeeId ? "selected employee" : "all active staff"}
              </span>{" "}
              for <span className="font-mono text-slate-200">{date}</span>
            </div>
          )}

          {/* Status Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "ALL", label: `All (${rows.length})` },
              { id: "ATTENTION", label: "Needs Attention" },
              { id: "PRESENT", label: "Present / Late" },
              { id: "ABSENT", label: "Absent" },
              { id: "OFF", label: "Off / Holiday" },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id as any)}
                className={`px-3 py-1.5 rounded text-xs font-semibold border ${
                  tab === t.id
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Range Summary Cards (#3) */}
      {viewMode === "RANGE" && rangeSummary && selectedEmployeeInfo && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="col-span-2 lg:col-span-1 bg-slate-900 border border-slate-800 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Selected Employee
            </div>
            <div className="text-sm font-bold text-slate-100 mt-0.5 truncate">
              {selectedEmployeeInfo.name}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              <span className="font-mono text-blue-400">
                {selectedEmployeeInfo.employeeCode}
              </span>
              {selectedEmployeeInfo.designation
                ? ` · ${selectedEmployeeInfo.designation}`
                : ""}
            </div>
            <div className="text-[10px] text-slate-400 mt-1 font-mono">
              {formatReadableDate(startDate)} → {formatReadableDate(endDate)}
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Present (Working Days)
            </div>
            <div className="text-lg font-bold text-emerald-400 mt-0.5">
              {rangeSummary.regularPresentDays ?? rangeSummary.presentDays}{" "}
              <span className="text-xs font-normal text-slate-400">
                / {rangeSummary.scheduledWorkingDays ?? rangeSummary.totalDays} work days
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {rangeSummary.workedOffDays > 0 && (
                <span className="text-teal-400 font-semibold">
                  +{rangeSummary.workedOffDays} off day worked ·{" "}
                </span>
              )}
              <span className="text-amber-400">
                {rangeSummary.lateDays} late ({rangeSummary.totalLateMinutes}m)
              </span>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Absent
            </div>
            <div className="text-lg font-bold text-rose-400 mt-0.5">
              {rangeSummary.absentDays}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {rangeSummary.missingCheckoutDays > 0
                ? `${rangeSummary.missingCheckoutDays} missing checkout`
                : rangeSummary.upcomingDays > 0
                ? `${rangeSummary.upcomingDays} upcoming day(s)`
                : "No missing checkouts"}
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Offs &amp; Holidays
            </div>
            <div className="text-lg font-bold text-blue-400 mt-0.5">
              {rangeSummary.offDays + (rangeSummary.workedOffDays || 0) + rangeSummary.holidayDays}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {rangeSummary.offDays} off
              {rangeSummary.workedOffDays > 0
                ? ` · ${rangeSummary.workedOffDays} worked`
                : ""}{" "}
              · {rangeSummary.holidayDays} holiday
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-lg p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Worked vs Target
            </div>
            <div className="text-lg font-bold text-slate-100 mt-0.5">
              {rangeSummary.totalWorkedHours}h{" "}
              <span className="text-xs font-normal text-slate-400">
                / {rangeSummary.totalTargetHours}h
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              <span className="text-emerald-400">
                +{formatMinutesAsHM(rangeSummary.totalExtraMinutes)}
              </span>{" "}
              ·{" "}
              <span className="text-rose-400">
                -{formatMinutesAsHM(rangeSummary.totalShortMinutes)}
              </span>
            </div>
          </div>
        </div>
      )}

      {viewMode === "SINGLE" && holidayToday && (
        <div className="p-3 rounded bg-blue-950 border border-blue-800 text-blue-200 text-xs font-semibold">
          📅 Today ({date}) is a registered Holiday:{" "}
          <strong>{holidayToday.name}</strong> ({holidayToday.type})
        </div>
      )}

      {message && (
        <div className="p-3 rounded bg-emerald-950 border border-emerald-800 text-emerald-200 text-xs">
          ✓ {message}
        </div>
      )}

      {error && (
        <div className="p-3 rounded bg-rose-950 border border-rose-800 text-rose-200 text-xs">
          ✕ {error}
        </div>
      )}

      {/* Daily / Range Attendance Sheet Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
        {viewMode === "RANGE" && !employeeId ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-200">
              Select an Employee / Salesman to View Custom Date Range
            </div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Choose an employee from the dropdown above and pick your{" "}
              <span className="text-slate-200 font-semibold">From</span> and{" "}
              <span className="text-slate-200 font-semibold">To</span> dates
              (up to {MAX_RANGE_DAYS} days) to view 1 row per day with full
              summary totals and CSV/Print export.
            </p>
          </div>
        ) : loading ? (
          <div className="p-10 text-center text-xs text-slate-400">
            Loading attendance sheet...
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            No attendance records match the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 uppercase font-semibold border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3">
                    {viewMode === "RANGE" ? "Date & Day" : "Employee"}
                  </th>
                  <th className="py-3 px-3">Daily Duty &amp; Off Rule</th>
                  <th className="py-3 px-3">Clock-In</th>
                  <th className="py-3 px-3">Breaks</th>
                  <th className="py-3 px-3">Clock-Out</th>
                  <th className="py-3 px-3">Worked vs Target</th>
                  <th className="py-3 px-3">Month Progress</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">HR Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {filteredRows.map((row) => {
                  const emp = row.employee;
                  const att = row.attendance;
                  const st = row.effectiveStatus;
                  const targetMins = Math.round(
                    (emp.requiredDailyHours || 8) * 60
                  );

                  return (
                    <tr
                      key={`${emp._id}-${row.date}`}
                      className="hover:bg-slate-800/40"
                    >
                      <td className="py-3 px-3">
                        {viewMode === "RANGE" ? (
                          <div>
                            <div className="font-bold text-slate-100 flex items-center gap-1.5">
                              <span>{formatReadableDate(row.date)}</span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-slate-300">
                                {row.dayName}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {row.date}
                              {row.holidayName ? (
                                <span className="font-sans text-blue-300 ml-1.5">
                                  · {row.holidayName}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <div className="font-bold text-slate-100">
                              {emp.name}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              <span className="font-mono text-blue-400">
                                {emp.employeeCode}
                              </span>{" "}
                              · {emp.designation}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-200">
                          {emp.requiredDailyHours}h / day (
                          {emp.dutyType === "FLEXIBLE_HOURS"
                            ? "Flexible"
                            : `${emp.shiftStartTime}–${emp.shiftEndTime}`}
                          )
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {emp.offPolicy === "MONTHLY_QUOTA"
                            ? `Quota: ${row.monthStats.paidOffsUsed}/${emp.monthlyOffQuota} Offs used`
                            : emp.offPolicy === "WEEKLY_FIXED"
                            ? `Weekly Off (${(emp.weeklyOffDays || []).length}/wk)`
                            : "No Fixed Off"}
                        </div>
                      </td>

                      <td className="py-3 px-3 font-mono">
                        {att?.checkIn ? (
                          <div>
                            <span className="font-bold text-slate-100">
                              {toHHMMInPKT(att.checkIn)}
                            </span>
                            {att.lateMinutes > 0 && (
                              <div className="text-[10px] text-amber-400">
                                +{att.lateMinutes}m late
                              </div>
                            )}
                            {att.claimedArrivalStatus === "PENDING" && (
                              <div className="text-[10px] text-amber-300 font-sans">
                                Claimed: {toHHMMInPKT(att.claimedArrivalTime)}
                              </div>
                            )}
                            {att.flags?.includes("PIN_USED_NO_CARD") && (
                              <div className="text-[10px] text-blue-400 font-sans">
                                Used Backup PIN
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        {att?.breaks?.length > 0 ? (
                          <div>
                            <span className="font-semibold text-slate-200">
                              {att.breaks.length} break(s)
                            </span>
                            <div className="text-[10px] text-slate-400">
                              {att.totalBreakMinutes || 0} mins total
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500">0m</span>
                        )}
                      </td>

                      <td className="py-3 px-3 font-mono">
                        {att?.checkOut ? (
                          <span className="font-bold text-slate-100">
                            {toHHMMInPKT(att.checkOut)}
                          </span>
                        ) : att?.checkIn ? (
                          <span className="text-[11px] text-emerald-400 font-sans font-semibold">
                            In Shop
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        {att?.checkOut ? (
                          (() => {
                            const isOffDayWork =
                              Boolean(row.isOffDayWork) ||
                              st === "PRESENT_ON_OFF_DAY";
                            const shortMins =
                              row.displayShortMinutes ??
                              (isOffDayWork ? 0 : att.shortMinutes || 0);
                            const extraMins =
                              row.displayExtraMinutes ??
                              (isOffDayWork
                                ? att.workedMinutes || 0
                                : att.extraMinutes || 0);

                            return (
                              <div>
                                <span
                                  className={`font-bold ${
                                    !isOffDayWork && shortMins > 10
                                      ? "text-rose-400"
                                      : "text-emerald-400"
                                  }`}
                                >
                                  {formatMinutesAsHM(att.workedMinutes)}
                                </span>{" "}
                                <span className="text-slate-400">
                                  {isOffDayWork
                                    ? "/ 0h (Off Day)"
                                    : `/ ${emp.requiredDailyHours}h`}
                                </span>
                                {!isOffDayWork && shortMins > 10 && (
                                  <div className="text-[10px] text-rose-400">
                                    Short: {formatMinutesAsHM(shortMins)}
                                  </div>
                                )}
                                {(isOffDayWork
                                  ? extraMins > 0
                                  : extraMins > 15) && (
                                  <div className="text-[10px] text-emerald-400">
                                    +{formatMinutesAsHM(extraMins)} extra
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        ) : row.isWeeklyOff || row.isHoliday ? (
                          <span className="text-slate-500">Target: 0h (Off)</span>
                        ) : (
                          <span className="text-slate-400">
                            Target: {formatMinutesAsHM(targetMins)}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-200">
                          {row.monthStats.workedHours}h /{" "}
                          {row.monthStats.targetHours}h
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {row.monthStats.workingDays} work days in mo
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getStatusBadge(
                            st
                          )}`}
                        >
                          {st.replace(/_/g, " ")}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-right">
                        <button
                          onClick={() => openCorrectionModal(emp, att, row.date)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold"
                        >
                          <Edit2 className="w-3 h-3" />
                          <span>Edit / Fix</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* HR Manual Correction Modal */}
      {editingRow && (
        <div className="fixed inset-0 bg-black/75 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-800 rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-sm font-bold text-slate-100">
                  Correct Attendance — {editingRow.employee.name}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Date: {editDate} · Required Daily Duty:{" "}
                  {editingRow.employee.requiredDailyHours}h
                </p>
              </div>
              <button
                onClick={() => setEditingRow(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                ✕ Close
              </button>
            </div>

            <form onSubmit={handleManualSave} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Attendance Status Override (Optional)
                </label>
                <select
                  value={statusOverride}
                  onChange={(e) => setStatusOverride(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded px-3 py-2 text-xs text-slate-100"
                >
                  <option value="">
                    Auto-Calculate from Check-In / Check-Out
                  </option>
                  <option value="PRESENT">PRESENT (On Time / Full Duty)</option>
                  <option value="LATE">LATE</option>
                  <option value="HALF_DAY">HALF DAY</option>
                  <option value="SHORT_HOURS">SHORT HOURS</option>
                  <option value="PAID_OFF">
                    PAID OFF (Use Monthly Quota / Scheduled Off)
                  </option>
                  <option value="WEEKLY_OFF">WEEKLY OFF</option>
                  <option value="ABSENT">ABSENT</option>
                </select>
              </div>

              {statusOverride !== "ABSENT" &&
                statusOverride !== "PAID_OFF" &&
                statusOverride !== "WEEKLY_OFF" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        Check-In Time (PKT)
                      </label>
                      <input
                        type="time"
                        value={checkInTime}
                        onChange={(e) => setCheckInTime(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded px-3 py-2 text-xs text-slate-100 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        Check-Out Time (PKT)
                      </label>
                      <input
                        type="time"
                        value={checkOutTime}
                        onChange={(e) => setCheckOutTime(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 rounded px-3 py-2 text-xs text-slate-100 font-mono"
                      />
                    </div>
                  </div>
                )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Mandatory Audit Reason *
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Forgot to scan at gate, verified with guard register"
                  className="w-full bg-slate-950 border border-slate-800 rounded px-3 py-2 text-xs text-slate-100"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Recorded permanently in the append-only HR Audit Log.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Remarks / Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional note"
                  className="w-full bg-slate-950 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2 rounded bg-slate-800 text-slate-300 text-xs font-semibold border border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
                >
                  {submitting ? "Saving..." : "Save & Log Correction"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
