import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnv() {
  const envPath = path.resolve(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) return {};
  const content = fs.readFileSync(envPath, "utf8");
  const env = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const key = line.slice(0, idx).trim();
    const val = line
      .slice(idx + 1)
      .replace(/^["']|["']$/g, "")
      .trim();
    env[key] = val;
  }
  return env;
}

const args = process.argv.slice(2);
const applyMode = args.includes("--apply");
const fromArg = args.find((a) => a.startsWith("--from="));
const toArg = args.find((a) => a.startsWith("--to="));
const FROM_DATE = fromArg ? fromArg.split("=")[1] : "2026-11-01";
const TO_DATE = toArg ? toArg.split("=")[1] : "2026-11-30";

const env = loadEnv();
const MONGO_URI = process.env.MONGO_URI || env.MONGO_URI;

if (!MONGO_URI) {
  console.error("ERROR: MONGO_URI not found in environment or .env file.");
  process.exit(1);
}

const PROTECTED_STATUSES = new Set([
  "ABSENT",
  "PAID_OFF",
  "WEEKLY_OFF",
  "HOLIDAY",
  "MISSING_CHECKOUT",
]);

function isWeeklyOffForEmployee(emp, dateStr) {
  if (emp.offPolicy !== "WEEKLY_FIXED" || !Array.isArray(emp.weeklyOffDays)) {
    return false;
  }
  const [y, m, d] = dateStr.split("-").map((n) => parseInt(n, 10));
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return emp.weeklyOffDays.includes(dow);
}

async function run() {
  console.log("=======================================================");
  console.log(
    `HR Late Penalty Backfill (${FROM_DATE} -> ${TO_DATE}) [${
      applyMode ? "APPLY MODE" : "DRY-RUN PREVIEW"
    }]`
  );
  console.log("=======================================================");

  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;

  const employeesCol = db.collection("employees");
  const attendancesCol = db.collection("attendances");
  const holidaysCol = db.collection("holidays");
  const payrollsCol = db.collection("monthlypayrolls");
  const auditLogsCol = db.collection("hrauditlogs");

  // 1. Employees
  const allEmployees = await employeesCol.find({}).toArray();
  const empMap = new Map(allEmployees.map((e) => [e._id.toString(), e]));

  const unsetEmployees = allEmployees.filter(
    (e) => e.latePenaltyEnabled === undefined
  );
  const offEmployees = allEmployees.filter(
    (e) => e.latePenaltyEnabled !== true
  );
  const offEmployeeIds = offEmployees.map((e) => e._id);

  console.log(
    `Employees total: ${allEmployees.length} | Missing latePenaltyEnabled field: ${unsetEmployees.length} | Late Rule OFF: ${offEmployees.length}`
  );

  if (applyMode && unsetEmployees.length > 0) {
    const res = await employeesCol.updateMany(
      { latePenaltyEnabled: { $exists: false } },
      { $set: { latePenaltyEnabled: false } }
    );
    console.log(
      `[APPLIED] Set latePenaltyEnabled=false on ${res.modifiedCount} employee record(s).`
    );
  }

  // Load holidays in date range
  const holidays = await holidaysCol
    .find({ date: { $gte: FROM_DATE, $lte: TO_DATE } })
    .toArray();
  const holidaySet = new Set(holidays.map((h) => h.date));

  // 2. Scan affected Attendance records in range
  const candidateAttendances = await attendancesCol
    .find({
      date: { $gte: FROM_DATE, $lte: TO_DATE },
      employee: { $in: offEmployeeIds },
      $or: [
        { status: { $in: ["LATE", "HALF_DAY"] } },
        { lateMinutes: { $gt: 0 } },
        { flags: { $in: ["LATE_ARRIVAL", "HALF_DAY_LATE"] } },
      ],
    })
    .sort({ date: 1 })
    .toArray();

  const attendanceChanges = [];
  let skippedProtected = 0;
  let unchangedHalfDay = 0;

  for (const att of candidateAttendances) {
    if (PROTECTED_STATUSES.has(att.status)) {
      skippedProtected++;
      continue;
    }

    const emp = empMap.get(att.employee.toString());
    if (!emp) continue;

    const existingFlags = Array.isArray(att.flags) ? att.flags : [];
    const newFlags = existingFlags.filter(
      (f) => f !== "LATE_ARRIVAL" && f !== "HALF_DAY_LATE"
    );

    const isWeeklyOff = isWeeklyOffForEmployee(emp, att.date);
    const isHoliday = emp.holidayOffAllowed === true && holidaySet.has(att.date);
    const workedOnOff =
      isWeeklyOff ||
      isHoliday ||
      existingFlags.includes("WORKED_ON_OFF_DAY") ||
      att.status === "PRESENT_ON_OFF_DAY";

    const targetMinutes =
      att.targetMinutes || Math.round((emp.requiredDailyHours || 8) * 60);
    const netWorked = att.workedMinutes || 0;
    const shortMinutes =
      att.shortMinutes !== undefined
        ? att.shortMinutes
        : Math.max(0, targetMinutes - netWorked);

    let newStatus = att.status;
    if (workedOnOff) {
      newStatus = "PRESENT_ON_OFF_DAY";
    } else if (att.checkOut) {
      if (netWorked < targetMinutes * 0.55) {
        newStatus = "HALF_DAY";
      } else if (shortMinutes > 15) {
        newStatus = "SHORT_HOURS";
      } else {
        newStatus = "PRESENT";
      }
    } else if (att.checkIn) {
      newStatus = "PRESENT";
    }

    const oldLateMins = att.lateMinutes || 0;
    const flagsChanged =
      newFlags.length !== existingFlags.length ||
      newFlags.some((f, idx) => f !== existingFlags[idx]);
    const statusChanged = newStatus !== att.status;
    const lateChanged = oldLateMins !== 0;

    if (!flagsChanged && !statusChanged && !lateChanged) {
      if (att.status === "HALF_DAY") unchangedHalfDay++;
      continue;
    }

    attendanceChanges.push({
      _id: att._id,
      date: att.date,
      employeeName: emp.name,
      employeeCode: emp.employeeCode,
      oldStatus: att.status,
      newStatus,
      oldLateMins,
      workedMinutes: netWorked,
      targetMinutes,
      oldFlags: existingFlags,
      newFlags,
    });
  }

  console.log(
    `\nAttendance candidates scanned: ${candidateAttendances.length}`
  );
  console.log(`  - Protected statuses skipped: ${skippedProtected}`);
  console.log(
    `  - True HALF_DAY (<55% hours, no late artifacts) untouched: ${unchangedHalfDay}`
  );
  console.log(`  - Attendance rows to clean: ${attendanceChanges.length}`);

  if (attendanceChanges.length > 0) {
    console.log("\nPreview of attendance updates (up to 40 shown):");
    for (const c of attendanceChanges.slice(0, 40)) {
      console.log(
        `  ${c.date} | ${c.employeeName} (${c.employeeCode}) | ${c.oldStatus} -> ${c.newStatus} | lateMins: ${c.oldLateMins} -> 0 | worked: ${c.workedMinutes}/${c.targetMinutes}m`
      );
    }
    if (attendanceChanges.length > 40) {
      console.log(`  ... and ${attendanceChanges.length - 40} more row(s).`);
    }
  }

  if (applyMode && attendanceChanges.length > 0) {
    const bulkOps = attendanceChanges.map((c) => ({
      updateOne: {
        filter: { _id: c._id },
        update: {
          $set: {
            status: c.newStatus,
            lateMinutes: 0,
            flags: c.newFlags,
            updatedAt: new Date(),
          },
        },
      },
    }));
    const res = await attendancesCol.bulkWrite(bulkOps);
    console.log(
      `\n[APPLIED] Updated ${res.modifiedCount} attendance record(s) cleanly.`
    );
  }

  // 3. Scan MonthlyPayroll records overlapping FROM_DATE..TO_DATE
  const candidatePayrolls = await payrollsCol
    .find({
      employee: { $in: offEmployeeIds },
      $and: [
        {
          $or: [
            { month: { $regex: `^${FROM_DATE.slice(0, 7)}` } },
            {
              startDate: { $lte: TO_DATE },
              endDate: { $gte: FROM_DATE },
            },
          ],
        },
        {
          $or: [
            { lateDeduction: { $gt: 0 } },
            { lateArrivalsCount: { $gt: 0 } },
            { latePenaltyDays: { $gt: 0 } },
          ],
        },
      ],
    })
    .toArray();

  const draftPayrollsToFix = [];
  const lockedPayrollsSkipped = [];

  for (const p of candidatePayrolls) {
    if (p.status === "DRAFT") {
      const grossAdditions =
        (p.baseSalary || 0) + (p.bonus || 0) + (p.overtimePay || 0);
      const totalDeductions =
        (p.shortHoursDeduction || 0) +
        0 + // lateDeduction = 0
        (p.unpaidLeaveDeduction || 0) +
        (p.advanceDeduction || 0) +
        (p.cardFeeDeduction || 0);
      const newNetSalary = Math.max(
        0,
        Math.round(grossAdditions - totalDeductions)
      );

      draftPayrollsToFix.push({
        _id: p._id,
        month: p.month,
        employeeName: p.employeeName,
        oldLateCount: p.lateArrivalsCount || 0,
        oldLateDays: p.latePenaltyDays || 0,
        oldLateDeduction: p.lateDeduction || 0,
        oldNetSalary: p.netSalary || 0,
        newNetSalary,
      });
    } else {
      lockedPayrollsSkipped.push({
        _id: p._id,
        month: p.month,
        employeeName: p.employeeName,
        status: p.status,
        lateDeduction: p.lateDeduction || 0,
      });
    }
  }

  console.log(`\nPayroll records with late marks/cuts overlapping period: ${candidatePayrolls.length}`);
  console.log(`  - DRAFT payrolls to clear late deduction: ${draftPayrollsToFix.length}`);
  console.log(`  - RELEASED/LOCKED payrolls (untouched): ${lockedPayrollsSkipped.length}`);

  for (const dp of draftPayrollsToFix) {
    console.log(
      `  [DRAFT] ${dp.month} | ${dp.employeeName} | lates: ${dp.oldLateCount} -> 0 | lateCut: PKR ${dp.oldLateDeduction} -> 0 | netSalary: PKR ${dp.oldNetSalary} -> PKR ${dp.newNetSalary}`
    );
  }
  for (const lp of lockedPayrollsSkipped) {
    console.log(
      `  [LOCKED/SKIPPED] ${lp.month} | ${lp.employeeName} | status=${lp.status} | lateCut=PKR ${lp.lateDeduction}`
    );
  }

  if (applyMode && draftPayrollsToFix.length > 0) {
    const bulkOps = draftPayrollsToFix.map((dp) => ({
      updateOne: {
        filter: { _id: dp._id, status: "DRAFT" },
        update: {
          $set: {
            lateArrivalsCount: 0,
            latePenaltyDays: 0,
            lateDeduction: 0,
            netSalary: dp.newNetSalary,
            updatedAt: new Date(),
          },
        },
      },
    }));
    const res = await payrollsCol.bulkWrite(bulkOps);
    console.log(
      `[APPLIED] Recalculated ${res.modifiedCount} DRAFT payroll record(s).`
    );
  }

  // 4. Write HRAuditLog summary in apply mode
  if (
    applyMode &&
    (unsetEmployees.length > 0 ||
      attendanceChanges.length > 0 ||
      draftPayrollsToFix.length > 0)
  ) {
    await auditLogsCol.insertOne({
      action: "LATE_PENALTY_DISABLED_BACKFILL",
      module: "HR_ATTENDANCE",
      targetId: `${FROM_DATE}_to_${TO_DATE}`,
      targetLabel: `Backfill ${FROM_DATE} to ${TO_DATE} (Option A: Full Late Off)`,
      valueBefore: {
        unsetEmployeesCount: unsetEmployees.length,
        affectedAttendancesCount: attendanceChanges.length,
        affectedDraftPayrollsCount: draftPayrollsToFix.length,
        lockedPayrollsSkippedCount: lockedPayrollsSkipped.length,
      },
      valueAfter: {
        latePenaltyEnabledDefault: false,
        clearedAttendancesCount: attendanceChanges.length,
        recalculatedDraftPayrollsCount: draftPayrollsToFix.length,
      },
      reason: `Temporarily disabled late penalty system by default and cleaned ${FROM_DATE} to ${TO_DATE} attendance/draft payroll records.`,
      performedByName: "System Backfill Script",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log("[APPLIED] Summary recorded in HRAuditLog.");
  }

  await mongoose.disconnect();
  console.log("\nDone.");
}

run().catch(async (err) => {
  console.error("Backfill error:", err);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
