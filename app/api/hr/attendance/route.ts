import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Employee } from "@/models/Employee";
import { Attendance } from "@/models/Attendance";
import { Holiday } from "@/models/Holiday";
import { MonthlyPayroll } from "@/models/MonthlyPayroll";
import "@/models/Location";
import { verifyRole } from "@/lib/auth/rbac";
import {
  toPKTDateString,
  checkDayOffOrHoliday,
  recomputeAttendanceRecord,
  calculateMonthlyTargetHours,
  flagStaleMissingCheckouts,
} from "@/lib/hr/attendanceEngine";
import { recordHRAuditLog } from "@/lib/hr/auditLog";

const DATE_STR_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 90;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function buildPKTDateFromTimeStr(dateStr: string, timeStr: string): Date {
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const [hh, mm] = timeStr.split(":").map((n) => parseInt(n, 10) || 0);
  const utcMs = Date.UTC(y, m - 1, d, hh, mm, 0) - 5 * 60 * 60 * 1000;
  return new Date(utcMs);
}

function parseUTCDateOnly(dateStr: string): Date | null {
  if (!DATE_STR_REGEX.test(dateStr)) return null;
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function formatUTCDateOnly(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "HR", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const now = new Date();
    await flagStaleMissingCheckouts(now);
    const todayPKT = toPKTDateString(now);

    const { searchParams } = new URL(req.url);
    const dateStr = searchParams.get("date") || todayPKT;
    const startDate = searchParams.get("startDate") || "";
    const endDate = searchParams.get("endDate") || "";
    const locationId = searchParams.get("locationId") || "";
    const employeeId = searchParams.get("employeeId") || "";
    const isRangeMode = Boolean(startDate || endDate);

    const empQuery: any = { status: "ACTIVE" };
    if (locationId) empQuery.location = locationId;

    const allEmployees = await Employee.find(empQuery)
      .select("-pinHash -cnicEncrypted")
      .populate("location", "name code type")
      .sort({ name: 1 })
      .lean();

    const employeeOptions = allEmployees.map((e: any) => ({
      _id: e._id,
      name: e.name,
      employeeCode: e.employeeCode,
      designation: e.designation,
      location: e.location,
    }));

    // Fetch unresolved MISSING_CHECKOUT or PENDING early arrival claims (optionally scoped to employee)
    const alertQuery: any = {
      $or: [
        { status: "MISSING_CHECKOUT" },
        { claimedArrivalStatus: "PENDING" },
      ],
    };
    if (employeeId) {
      alertQuery.employee = employeeId;
    }

    const unresolvedAlerts = await Attendance.find(alertQuery)
      .populate("employee", "name employeeCode designation shiftStartTime shiftEndTime requiredDailyHours")
      .sort({ date: -1 })
      .limit(30)
      .lean();

    // =========================================================================
    // MODE A: CUSTOM DATE RANGE (Single Employee, 1 Row Per Day, Max 90 Days)
    // =========================================================================
    if (isRangeMode) {
      if (!employeeId) {
        return NextResponse.json(
          {
            success: false,
            error: "Please select a specific employee / salesman to view a custom date range.",
          },
          { status: 400 }
        );
      }

      if (!startDate || !endDate) {
        return NextResponse.json(
          {
            success: false,
            error: "Both From Date and To Date are required for custom range view.",
          },
          { status: 400 }
        );
      }

      const startDt = parseUTCDateOnly(startDate);
      const endDt = parseUTCDateOnly(endDate);
      if (!startDt || !endDt) {
        return NextResponse.json(
          { success: false, error: "Invalid date format. Use YYYY-MM-DD." },
          { status: 400 }
        );
      }

      if (startDt.getTime() > endDt.getTime()) {
        return NextResponse.json(
          {
            success: false,
            error: "From Date cannot be after To Date.",
          },
          { status: 400 }
        );
      }

      const totalDays =
        Math.floor((endDt.getTime() - startDt.getTime()) / (24 * 60 * 60 * 1000)) + 1;

      if (totalDays > MAX_RANGE_DAYS) {
        return NextResponse.json(
          {
            success: false,
            error: `Date range cannot exceed ${MAX_RANGE_DAYS} days (selected: ${totalDays} days). Please narrow the range.`,
          },
          { status: 400 }
        );
      }

      const selectedEmp: any =
        allEmployees.find((e: any) => e._id.toString() === employeeId) ||
        (await Employee.findById(employeeId)
          .select("-pinHash -cnicEncrypted")
          .populate("location", "name code type")
          .lean());

      if (!selectedEmp) {
        return NextResponse.json(
          { success: false, error: "Selected employee not found." },
          { status: 404 }
        );
      }

      // Build ordered date list [startDate .. endDate]
      const dateList: { dateStr: string; dayOfWeek: number; dayName: string; monthKey: string }[] = [];
      const monthKeysSet = new Set<string>();
      for (let i = 0; i < totalDays; i++) {
        const curDt = new Date(startDt.getTime() + i * 24 * 60 * 60 * 1000);
        const curStr = formatUTCDateOnly(curDt);
        const dow = curDt.getUTCDay();
        const mk = curStr.slice(0, 7);
        monthKeysSet.add(mk);
        dateList.push({
          dateStr: curStr,
          dayOfWeek: dow,
          dayName: DAY_NAMES[dow],
          monthKey: mk,
        });
      }

      const monthKeys = Array.from(monthKeysSet);
      const monthRegexes = monthKeys.map((mk) => new RegExp(`^${mk}`));

      // Fetch all holidays & employee attendances covering all touched months in 2 lean queries
      const [holidaysInMonths, empAttendancesInMonths] = await Promise.all([
        Holiday.find({ date: { $in: monthRegexes } }).lean(),
        Attendance.find({
          employee: selectedEmp._id,
          date: { $in: monthRegexes },
        }).lean(),
      ]);

      const holidayByDate = new Map<string, any>();
      const holidaysByMonth = new Map<string, string[]>();
      for (const h of holidaysInMonths as any[]) {
        holidayByDate.set(h.date, h);
        const mk = h.date.slice(0, 7);
        const arr = holidaysByMonth.get(mk) || [];
        arr.push(h.date);
        holidaysByMonth.set(mk, arr);
      }

      const attByDate = new Map<string, any>();
      const attByMonth = new Map<string, any[]>();
      for (const rec of empAttendancesInMonths as any[]) {
        attByDate.set(rec.date, rec);
        const mk = rec.date.slice(0, 7);
        const arr = attByMonth.get(mk) || [];
        arr.push(rec);
        attByMonth.set(mk, arr);
      }

      // Precompute monthStats per monthKey
      const monthStatsMap = new Map<string, any>();
      for (const mk of monthKeys) {
        const [yNum, mNum] = mk.split("-").map((n) => parseInt(n, 10));
        const empMonthHolidayDates = selectedEmp.holidayOffAllowed
          ? holidaysByMonth.get(mk) || []
          : [];
        const targetSummary = calculateMonthlyTargetHours(
          selectedEmp,
          yNum,
          mNum,
          empMonthHolidayDates
        );
        const empMonthRecs = attByMonth.get(mk) || [];
        const monthWorkedMinutes = empMonthRecs.reduce(
          (acc: number, r: any) => acc + (r.workedMinutes || 0),
          0
        );
        const paidOffsUsedThisMonth = empMonthRecs.filter(
          (r: any) => r.status === "PAID_OFF" || r.status === "WEEKLY_OFF"
        ).length;

        monthStatsMap.set(mk, {
          workedMinutes: monthWorkedMinutes,
          workedHours: Number((monthWorkedMinutes / 60).toFixed(1)),
          targetHours: targetSummary.targetHours,
          workingDays: targetSummary.workingDays,
          paidOffsUsed: paidOffsUsedThisMonth,
          monthlyOffQuota: selectedEmp.monthlyOffQuota,
        });
      }

      // Build 1 row per day + accumulate range summary
      let presentDays = 0;
      let regularPresentDays = 0;
      let workedOffDays = 0;
      let scheduledWorkingDays = 0;
      let lateDays = 0;
      let absentDays = 0;
      let offDays = 0;
      let holidayDays = 0;
      let missingCheckoutDays = 0;
      let upcomingDays = 0;
      let totalWorkedMinutes = 0;
      let totalTargetMinutes = 0;
      let totalLateMinutes = 0;
      let totalExtraMinutes = 0;
      let totalShortMinutes = 0;
      const dailyTargetMins = Math.round((selectedEmp.requiredDailyHours || 8) * 60);

      const rangeRows = dateList.map((dInfo) => {
        const rec = attByDate.get(dInfo.dateStr) || null;
        const isWeeklyOff =
          selectedEmp.offPolicy === "WEEKLY_FIXED" &&
          Array.isArray(selectedEmp.weeklyOffDays) &&
          selectedEmp.weeklyOffDays.includes(dInfo.dayOfWeek);

        const holidayRec = selectedEmp.holidayOffAllowed
          ? holidayByDate.get(dInfo.dateStr) || null
          : null;

        let syntheticStatus = "ABSENT";
        if (holidayRec) {
          syntheticStatus = "HOLIDAY";
        } else if (isWeeklyOff) {
          syntheticStatus = "WEEKLY_OFF";
        } else if (dInfo.dateStr > todayPKT) {
          syntheticStatus = "UPCOMING";
        }

        const effectiveStatus = rec ? rec.status : syntheticStatus;
        const isScheduledOffOrHoliday =
          isWeeklyOff ||
          !!holidayRec ||
          effectiveStatus === "PRESENT_ON_OFF_DAY" ||
          effectiveStatus === "WEEKLY_OFF" ||
          effectiveStatus === "PAID_OFF" ||
          effectiveStatus === "HOLIDAY";

        const isOffDayWork =
          effectiveStatus === "PRESENT_ON_OFF_DAY" ||
          ((isWeeklyOff || !!holidayRec) && Boolean(rec?.checkIn));

        if (
          [
            "PRESENT",
            "LATE",
            "HALF_DAY",
            "SHORT_HOURS",
            "PRESENT_ON_OFF_DAY",
          ].includes(effectiveStatus)
        ) {
          presentDays += 1;
          if (isOffDayWork) {
            workedOffDays += 1;
          } else {
            regularPresentDays += 1;
          }
        }
        if (effectiveStatus === "LATE" || (rec && (rec.lateMinutes || 0) > 0)) {
          lateDays += 1;
        }
        if (effectiveStatus === "ABSENT") {
          absentDays += 1;
        }
        if (effectiveStatus === "PAID_OFF" || effectiveStatus === "WEEKLY_OFF") {
          offDays += 1;
        }
        if (effectiveStatus === "HOLIDAY") {
          holidayDays += 1;
        }
        if (effectiveStatus === "MISSING_CHECKOUT") {
          missingCheckoutDays += 1;
        }
        if (effectiveStatus === "UPCOMING") {
          upcomingDays += 1;
        }

        const displayShortMinutes = rec
          ? isOffDayWork
            ? 0
            : rec.shortMinutes || 0
          : 0;
        const displayExtraMinutes = rec
          ? isOffDayWork
            ? rec.workedMinutes || 0
            : rec.extraMinutes || 0
          : 0;

        if (rec) {
          totalWorkedMinutes += rec.workedMinutes || 0;
          totalLateMinutes += rec.lateMinutes || 0;
          totalExtraMinutes += displayExtraMinutes;
          totalShortMinutes += displayShortMinutes;
        }

        // Only scheduled working days up to today count toward Target Hours (off days & holidays always have 0h target)
        const isWorkingDayForTarget =
          !isScheduledOffOrHoliday && effectiveStatus !== "UPCOMING";
        if (isWorkingDayForTarget) {
          scheduledWorkingDays += 1;
          totalTargetMinutes += dailyTargetMins;
        }

        return {
          employee: selectedEmp,
          date: dInfo.dateStr,
          dayName: dInfo.dayName,
          isWeeklyOff,
          isHoliday: !!holidayRec,
          isOffDayWork,
          displayShortMinutes,
          displayExtraMinutes,
          holidayName: holidayRec?.name || null,
          attendance: rec,
          effectiveStatus,
          monthStats: monthStatsMap.get(dInfo.monthKey),
        };
      });

      return NextResponse.json({
        success: true,
        data: {
          mode: "RANGE",
          date: startDate,
          startDate,
          endDate,
          selectedEmployee: selectedEmp,
          employees: employeeOptions,
          holidayToday: null,
          rows: rangeRows,
          rangeSummary: {
            totalDays,
            scheduledWorkingDays,
            presentDays,
            regularPresentDays,
            workedOffDays,
            lateDays,
            absentDays,
            offDays,
            holidayDays,
            missingCheckoutDays,
            upcomingDays,
            totalWorkedMinutes,
            totalWorkedHours: Number((totalWorkedMinutes / 60).toFixed(1)),
            totalTargetMinutes,
            totalTargetHours: Number((totalTargetMinutes / 60).toFixed(1)),
            totalLateMinutes,
            totalExtraMinutes,
            totalShortMinutes,
          },
          unresolvedAlerts,
        },
      });
    }

    // =========================================================================
    // MODE B: SINGLE DAY (Default — All Employees or Filtered Single Employee)
    // =========================================================================
    const [yearNum, monthNum, dayNum] = dateStr
      .split("-")
      .map((n) => parseInt(n, 10));
    const monthPrefix = `${yearNum}-${String(monthNum).padStart(2, "0")}`;

    const filteredEmployees = employeeId
      ? allEmployees.filter((e: any) => e._id.toString() === employeeId)
      : allEmployees;

    const holidaysInMonth = await Holiday.find({
      date: { $regex: `^${monthPrefix}` },
    }).lean();
    const holidayDates = holidaysInMonth.map((h) => h.date);
    const holidayToday = holidaysInMonth.find((h) => h.date === dateStr);

    // Fetch all attendance records for this month for monthly worked/target & off quota tracking
    const monthAttendances = await Attendance.find({
      date: { $regex: `^${monthPrefix}` },
    }).lean();

    const dtObj = new Date(Date.UTC(yearNum, monthNum - 1, dayNum));
    const dayOfWeek = dtObj.getUTCDay();

    const rows = filteredEmployees.map((emp: any) => {
      const empIdStr = emp._id.toString();
      const empMonthRecords = monthAttendances.filter(
        (r) => r.employee.toString() === empIdStr
      );
      const todayRec = empMonthRecords.find((r) => r.date === dateStr) || null;

      const isWeeklyOff =
        emp.offPolicy === "WEEKLY_FIXED" &&
        Array.isArray(emp.weeklyOffDays) &&
        emp.weeklyOffDays.includes(dayOfWeek);

      const empHolidayDates = emp.holidayOffAllowed ? holidayDates : [];
      const empHolidayToday = emp.holidayOffAllowed ? holidayToday : null;

      const targetSummary = calculateMonthlyTargetHours(
        emp,
        yearNum,
        monthNum,
        empHolidayDates
      );

      const monthWorkedMinutes = empMonthRecords.reduce(
        (acc, r) => acc + (r.workedMinutes || 0),
        0
      );
      const paidOffsUsedThisMonth = empMonthRecords.filter(
        (r) => r.status === "PAID_OFF" || r.status === "WEEKLY_OFF"
      ).length;

      let syntheticStatus = "ABSENT";
      if (empHolidayToday) {
        syntheticStatus = "HOLIDAY";
      } else if (isWeeklyOff) {
        syntheticStatus = "WEEKLY_OFF";
      } else if (dateStr > todayPKT) {
        syntheticStatus = "UPCOMING";
      }

      const effectiveStatus = todayRec ? todayRec.status : syntheticStatus;
      const isOffDayWork =
        effectiveStatus === "PRESENT_ON_OFF_DAY" ||
        ((isWeeklyOff || !!empHolidayToday) && Boolean(todayRec?.checkIn));
      const displayShortMinutes = todayRec
        ? isOffDayWork
          ? 0
          : todayRec.shortMinutes || 0
        : 0;
      const displayExtraMinutes = todayRec
        ? isOffDayWork
          ? todayRec.workedMinutes || 0
          : todayRec.extraMinutes || 0
        : 0;

      return {
        employee: emp,
        date: dateStr,
        dayName: DAY_NAMES[dayOfWeek],
        isWeeklyOff,
        isHoliday: !!empHolidayToday,
        isOffDayWork,
        displayShortMinutes,
        displayExtraMinutes,
        holidayName: empHolidayToday?.name || null,
        attendance: todayRec,
        effectiveStatus,
        monthStats: {
          workedMinutes: monthWorkedMinutes,
          workedHours: Number((monthWorkedMinutes / 60).toFixed(1)),
          targetHours: targetSummary.targetHours,
          workingDays: targetSummary.workingDays,
          paidOffsUsed: paidOffsUsedThisMonth,
          monthlyOffQuota: emp.monthlyOffQuota,
        },
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        mode: "SINGLE",
        date: dateStr,
        employees: employeeOptions,
        holidayToday: holidayToday || null,
        rows,
        rangeSummary: null,
        unresolvedAlerts,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to fetch attendance." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "HR", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const body = await req.json();
    const {
      action, // "APPROVE_EARLY_ARRIVAL" | "REJECT_EARLY_ARRIVAL" | "MANUAL_UPDATE"
      attendanceId,
      employeeId,
      date,
      checkInTime,  // HH:mm
      checkOutTime, // HH:mm
      statusOverride,
      reason,
      notes,
    } = body;

    if (!reason || !String(reason).trim()) {
      return NextResponse.json(
        {
          success: false,
          error: "A written reason is mandatory for all attendance modifications (Audit Policy).",
        },
        { status: 400 }
      );
    }

    const now = new Date();

    // 1. Handle 1-click Early Arrival Claim Approval / Rejection (Edge Case 1)
    if (
      action === "APPROVE_EARLY_ARRIVAL" ||
      action === "REJECT_EARLY_ARRIVAL"
    ) {
      const att = await Attendance.findById(attendanceId);
      if (!att) {
        return NextResponse.json(
          { success: false, error: "Attendance record not found." },
          { status: 404 }
        );
      }

      const lockedEarly = await MonthlyPayroll.findOne({
        employee: att.employee,
        status: { $in: ["LOCKED", "RELEASED"] },
        $or: [
          { startDate: { $lte: att.date }, endDate: { $gte: att.date } },
          { month: att.date.slice(0, 7) },
        ],
      }).lean();

      if (lockedEarly) {
        return NextResponse.json(
          {
            success: false,
            error: `Payroll period (${lockedEarly.periodLabel || lockedEarly.month}) is LOCKED. Reopen payroll before editing attendance for ${att.date}.`,
          },
          { status: 403 }
        );
      }

      const employee = await Employee.findById(att.employee);
      if (!employee) {
        return NextResponse.json(
          { success: false, error: "Employee not found." },
          { status: 404 }
        );
      }

      const beforeVal = {
        checkIn: att.checkIn,
        claimedArrivalTime: att.claimedArrivalTime,
        claimedArrivalStatus: att.claimedArrivalStatus,
        status: att.status,
        lateMinutes: att.lateMinutes,
        workedMinutes: att.workedMinutes,
      };

      if (action === "APPROVE_EARLY_ARRIVAL") {
        att.claimedArrivalStatus = "APPROVED";
        if (att.claimedArrivalTime) {
          att.checkIn = att.claimedArrivalTime;
        }
        att.flags = att.flags.filter((f) => f !== "EARLY_ARRIVAL_CLAIMED");
        if (!att.flags.includes("EARLY_ARRIVAL_APPROVED")) {
          att.flags.push("EARLY_ARRIVAL_APPROVED");
        }
      } else {
        att.claimedArrivalStatus = "REJECTED";
        att.flags = att.flags.filter((f) => f !== "EARLY_ARRIVAL_CLAIMED");
      }

      att.correctedBy = auth.user?.userId as any;
      att.correctedByName = auth.user?.username || "HR";
      att.correctedAt = now;

      const dayInfo = await checkDayOffOrHoliday(employee, att.date);
      recomputeAttendanceRecord(employee, att, dayInfo);
      await att.save();

      await recordHRAuditLog({
        action,
        module: "HR_ATTENDANCE",
        targetId: att._id.toString(),
        targetLabel: `${employee.name} (${employee.employeeCode}) — ${att.date}`,
        valueBefore: beforeVal,
        valueAfter: {
          checkIn: att.checkIn,
          claimedArrivalStatus: att.claimedArrivalStatus,
          status: att.status,
          lateMinutes: att.lateMinutes,
          workedMinutes: att.workedMinutes,
        },
        reason: reason.trim(),
        performedBy: auth.user?.userId,
        performedByName: auth.user?.username,
      });

      return NextResponse.json({
        success: true,
        message:
          action === "APPROVE_EARLY_ARRIVAL"
            ? "Early arrival time approved and attendance recalculated."
            : "Early arrival claim rejected.",
        data: att,
      });
    }

    // 2. Standard Manual Correction / Fix Missing Checkout / Mark Paid Off
    const targetEmpId = employeeId;
    const targetDate = date;
    if (!targetEmpId || !targetDate) {
      return NextResponse.json(
        { success: false, error: "Employee ID and Date are required." },
        { status: 400 }
      );
    }

    const lockedManual = await MonthlyPayroll.findOne({
      employee: targetEmpId,
      status: { $in: ["LOCKED", "RELEASED"] },
      $or: [
        { startDate: { $lte: targetDate }, endDate: { $gte: targetDate } },
        { month: targetDate.slice(0, 7) },
      ],
    }).lean();

    if (lockedManual) {
      return NextResponse.json(
        {
          success: false,
          error: `Payroll period (${lockedManual.periodLabel || lockedManual.month}) is LOCKED. Reopen payroll before modifying attendance for ${targetDate}.`,
        },
        { status: 403 }
      );
    }

    const employee = await Employee.findById(targetEmpId);
    if (!employee) {
      return NextResponse.json(
        { success: false, error: "Employee not found." },
        { status: 404 }
      );
    }

    let att = await Attendance.findOne({
      employee: employee._id,
      date: targetDate,
    });

    const beforeSnapshot = att
      ? {
          status: att.status,
          checkIn: att.checkIn,
          checkOut: att.checkOut,
          workedMinutes: att.workedMinutes,
        }
      : { status: "NONE / ABSENT", checkIn: null, checkOut: null };

    if (!att) {
      att = new Attendance({
        employee: employee._id,
        date: targetDate,
        location: employee.location || null,
        punchMethod: "HR_MANUAL",
        flags: ["MANUAL_CORRECTION"],
      });
    } else if (!att.flags.includes("MANUAL_CORRECTION")) {
      att.flags.push("MANUAL_CORRECTION");
    }

    if (checkInTime !== undefined) {
      att.checkIn = checkInTime
        ? buildPKTDateFromTimeStr(targetDate, checkInTime)
        : null;
    }

    if (checkOutTime !== undefined) {
      if (checkOutTime) {
        let outDate = buildPKTDateFromTimeStr(targetDate, checkOutTime);
        // Handle midnight crossover if checkOutTime is earlier in clock value than checkInTime
        if (att.checkIn && outDate < new Date(att.checkIn)) {
          outDate = new Date(outDate.getTime() + 24 * 60 * 60 * 1000);
        }
        att.checkOut = outDate;
        att.flags = att.flags.filter((f) => f !== "MISSING_CHECKOUT");
      } else {
        att.checkOut = null;
      }
    }

    const dayInfo = await checkDayOffOrHoliday(employee, targetDate);
    recomputeAttendanceRecord(employee, att, dayInfo);

    if (statusOverride && statusOverride !== "MISSING_CHECKOUT") {
      att.status = statusOverride;
    } else if (att.checkOut && att.status === "MISSING_CHECKOUT") {
      // Recompute already set the status (e.g. PRESENT, HALF_DAY, LATE, etc.)
      att.flags = att.flags.filter((f) => f !== "MISSING_CHECKOUT");
    }

    if (notes !== undefined) {
      att.notes = notes.trim();
    }

    att.correctedBy = auth.user?.userId as any;
    att.correctedByName = auth.user?.username || "HR";
    att.correctedAt = now;

    await att.save();

    await recordHRAuditLog({
      action:
        beforeSnapshot.status === "MISSING_CHECKOUT"
          ? "MISSING_CHECKOUT_FIXED"
          : "ATTENDANCE_MANUAL_EDIT",
      module: "HR_ATTENDANCE",
      targetId: att._id.toString(),
      targetLabel: `${employee.name} (${employee.employeeCode}) — ${targetDate}`,
      valueBefore: beforeSnapshot,
      valueAfter: {
        status: att.status,
        checkIn: att.checkIn,
        checkOut: att.checkOut,
        workedMinutes: att.workedMinutes,
      },
      reason: reason.trim(),
      performedBy: auth.user?.userId,
      performedByName: auth.user?.username,
    });

    return NextResponse.json({
      success: true,
      message: "Attendance record updated and logged in Audit History.",
      data: att,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Failed to update attendance.",
      },
      { status: 500 }
    );
  }
}

