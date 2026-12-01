import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import { DailyCashLedger } from "@/models/DailyCashLedger";
import { User } from "@/models/User";
import { Location } from "@/models/Location";
import { verifyRole } from "@/lib/auth/rbac";
import {
  DAILY_CASH_LEDGER_ROLES,
  calculateDailyCashLedgerTotals,
  canRoleApproveEntry,
  canRoleEditEntry,
  canRoleRejectEntry,
  canRoleViewEntry,
  getSalesmanAllowedDateBounds,
  isDateAllowedForRole,
  isPrivilegedLedgerRole,
} from "@/lib/dailyCashLedger";
import { safeServerError, sanitizeImageUrl } from "@/lib/security";

function sanitizeReceiptImages(raw: unknown): Array<{ url: string; publicId: string }> {
  if (!Array.isArray(raw)) return [];
  const cleaned: Array<{ url: string; publicId: string }> = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const url = sanitizeImageUrl((item as any).url);
    const publicId = String((item as any).publicId || "").trim().slice(0, 300);
    if (url && publicId) {
      cleaned.push({ url, publicId });
    }
  }
  return cleaned;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole([...DAILY_CASH_LEDGER_ROLES]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const { id } = await params;
    if (!Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { success: false, error: "Invalid entry ID." },
        { status: 400 }
      );
    }

    const isPrivileged = isPrivilegedLedgerRole(auth.user.role);

    const [entry, userDocs, locDocs] = await Promise.all([
      DailyCashLedger.findById(id).lean(),
      isPrivileged
        ? User.find({
            active: true,
            role: {
              $in: ["Salesman", "Branch", "Admin", "Accountant", "Warehouse"],
            },
          })
            .select("name username role assignedLocation")
            .sort({ name: 1, username: 1 })
            .lean()
        : Promise.resolve(null),
      isPrivileged
        ? Location.find({}).select("name code").lean()
        : Promise.resolve(null),
    ]);

    if (!entry) {
      return NextResponse.json(
        { success: false, error: "Ledger entry not found." },
        { status: 404 }
      );
    }

    if (
      !canRoleViewEntry(auth.user.role, auth.user.userId, {
        employeeId: entry.employeeId.toString(),
      })
    ) {
      return NextResponse.json(
        { success: false, error: "Access denied. You can only view your own entries." },
        { status: 403 }
      );
    }

    const editPermission = canRoleEditEntry(auth.user.role, auth.user.userId, {
      employeeId: entry.employeeId.toString(),
      status: entry.status,
    });
    const canApprove = canRoleApproveEntry(auth.user.role);

    const locMap = new Map<string, string>();
    if (Array.isArray(locDocs)) {
      for (const l of locDocs as any[]) {
        locMap.set(l._id.toString(), l.name);
      }
    }

    const employees = Array.isArray(userDocs)
      ? userDocs.map((u: any) => {
          const locId = u.assignedLocation ? u.assignedLocation.toString() : null;
          return {
            _id: u._id.toString(),
            name: (u.name || u.username || "").trim(),
            username: u.username,
            role: u.role,
            branchId: locId,
            branchName: (locId && locMap.get(locId)) || "Unassigned",
          };
        })
      : [];

    return NextResponse.json({
      success: true,
      data: {
        entry,
        permissions: {
          canEdit: editPermission.allowed,
          editBlockedReason: editPermission.reason || "",
          canApprove,
        },
        currentUser: {
          userId: auth.user.userId,
          username: auth.user.username,
          role: auth.user.role,
        },
        salesmanDateBounds: getSalesmanAllowedDateBounds(),
        employees,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: safeServerError(
          "GET /api/daily-cash-ledger/[id]",
          error,
          "Failed to load ledger entry."
        ),
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole([...DAILY_CASH_LEDGER_ROLES]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const { id } = await params;
    if (!Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { success: false, error: "Invalid entry ID." },
        { status: 400 }
      );
    }

    const existing = await DailyCashLedger.findById(id);
    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Ledger entry not found." },
        { status: 404 }
      );
    }

    const body = await req.json();
    const isPrivileged = isPrivilegedLedgerRole(auth.user.role);

    // Quick 1-click Approve action
    if (body.action === "APPROVE") {
      if (!canRoleApproveEntry(auth.user.role)) {
        return NextResponse.json(
          {
            success: false,
            error: "Only Admin, Accountant, or Warehouse can approve entries.",
          },
          { status: 403 }
        );
      }

      if (existing.status === "Approved") {
        return NextResponse.json({
          success: true,
          message: `Entry #${existing.entryNumber} is already Approved.`,
          data: existing,
        });
      }

      const approverDoc: any = Types.ObjectId.isValid(auth.user.userId)
        ? await User.findById(auth.user.userId).select("name username").lean()
        : null;

      existing.status = "Approved";
      existing.approvedBy = new Types.ObjectId(auth.user.userId);
      existing.approvedByName = (
        approverDoc?.name ||
        auth.user.username ||
        auth.user.role
      ).trim();
      existing.approvedAt = new Date();
      existing.rejectedBy = null;
      existing.rejectedByName = "";
      existing.rejectedAt = null;
      existing.rejectionReason = "";
      existing.updatedBy = new Types.ObjectId(auth.user.userId);

      await existing.save();
      return NextResponse.json({
        success: true,
        message: `Entry #${existing.entryNumber} approved.`,
        data: existing,
      });
    }

    // Quick 1-click Reject action (removes entry value from KPI totals)
    if (body.action === "REJECT") {
      if (!canRoleRejectEntry(auth.user.role)) {
        return NextResponse.json(
          {
            success: false,
            error: "Only Admin, Accountant, or Warehouse can reject entries.",
          },
          { status: 403 }
        );
      }

      const rejectionReason = String(body.rejectionReason || "")
        .trim()
        .slice(0, 500);

      const rejectorDoc: any = Types.ObjectId.isValid(auth.user.userId)
        ? await User.findById(auth.user.userId).select("name username").lean()
        : null;

      existing.status = "Rejected";
      existing.rejectedBy = new Types.ObjectId(auth.user.userId);
      existing.rejectedByName = (
        rejectorDoc?.name ||
        auth.user.username ||
        auth.user.role
      ).trim();
      existing.rejectedAt = new Date();
      existing.rejectionReason = rejectionReason;
      existing.approvedBy = null;
      existing.approvedByName = "";
      existing.approvedAt = null;
      existing.updatedBy = new Types.ObjectId(auth.user.userId);

      await existing.save();
      return NextResponse.json({
        success: true,
        message: `Entry #${existing.entryNumber} rejected and excluded from KPI totals.`,
        data: existing,
      });
    }

    // Standard Edit flow — strictly enforce before/after approval rules
    const editCheck = canRoleEditEntry(auth.user.role, auth.user.userId, {
      employeeId: existing.employeeId.toString(),
      status: existing.status,
    });

    if (!editCheck.allowed) {
      return NextResponse.json(
        { success: false, error: editCheck.reason || "Edit not allowed." },
        { status: 403 }
      );
    }

    // Validate entryDate if updated
    const nextEntryDate =
      body.entryDate !== undefined
        ? String(body.entryDate || "").trim()
        : existing.entryDate;

    const dateCheck = isDateAllowedForRole(auth.user.role, nextEntryDate);
    if (!dateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: dateCheck.error || "Invalid entry date." },
        { status: 400 }
      );
    }

    // Privileged roles can reassign employee; Salesman cannot
    let nextEmployeeId = existing.employeeId.toString();
    let nextEmployeeName = existing.employeeName;
    let nextBranchId = existing.branchId || null;
    let nextBranchName = existing.branchName;

    if (
      isPrivileged &&
      body.employeeId &&
      String(body.employeeId).trim() !== nextEmployeeId
    ) {
      const requestedEmpId = String(body.employeeId).trim();
      if (!Types.ObjectId.isValid(requestedEmpId)) {
        return NextResponse.json(
          { success: false, error: "Invalid employee selection." },
          { status: 400 }
        );
      }
      const targetUser: any = await User.findById(requestedEmpId)
        .select("name username assignedLocation")
        .populate("assignedLocation", "name code")
        .lean();
      if (!targetUser) {
        return NextResponse.json(
          { success: false, error: "Selected employee not found." },
          { status: 404 }
        );
      }
      nextEmployeeId = requestedEmpId;
      nextEmployeeName = (targetUser.name || targetUser.username || "Staff").trim();
      nextBranchId = targetUser.assignedLocation?._id || null;
      nextBranchName = targetUser.assignedLocation?.name || "Unassigned";
    }

    // Prevent duplicate (employeeId, entryDate) collision on update
    if (
      nextEntryDate !== existing.entryDate ||
      nextEmployeeId !== existing.employeeId.toString()
    ) {
      const collision = await DailyCashLedger.findOne({
        _id: { $ne: existing._id },
        employeeId: new Types.ObjectId(nextEmployeeId),
        entryDate: nextEntryDate,
      })
        .select("_id entryNumber")
        .lean();

      if (collision) {
        return NextResponse.json(
          {
            success: false,
            error: `Entry #${collision.entryNumber} already exists for ${nextEmployeeName} on ${nextEntryDate}.`,
          },
          { status: 409 }
        );
      }
    }

    // Recalculate all totals & profit server-side
    const totals = calculateDailyCashLedgerTotals({
      cashIn: body.cashIn !== undefined ? body.cashIn : existing.cashIn,
      onlineIn: body.onlineIn !== undefined ? body.onlineIn : existing.onlineIn,
      cardIn: body.cardIn !== undefined ? body.cardIn : existing.cardIn,
      cashAdjustmentType:
        body.cashAdjustmentType !== undefined
          ? body.cashAdjustmentType
          : existing.cashAdjustmentType,
      cashAdjustmentAmount:
        body.cashAdjustmentAmount !== undefined
          ? body.cashAdjustmentAmount
          : existing.cashAdjustmentAmount,
      stockValueIn:
        body.stockValueIn !== undefined
          ? body.stockValueIn
          : existing.stockValueIn,
      stockValueOut:
        body.stockValueOut !== undefined
          ? body.stockValueOut
          : existing.stockValueOut,
      remainingBalancePaid:
        body.remainingBalancePaid !== undefined
          ? body.remainingBalancePaid
          : existing.remainingBalancePaid,
      stockAdjustmentType:
        body.stockAdjustmentType !== undefined
          ? body.stockAdjustmentType
          : existing.stockAdjustmentType,
      stockAdjustmentAmount:
        body.stockAdjustmentAmount !== undefined
          ? body.stockAdjustmentAmount
          : existing.stockAdjustmentAmount,
    });

    existing.employeeId = new Types.ObjectId(nextEmployeeId);
    existing.employeeName = nextEmployeeName;
    existing.branchId = nextBranchId;
    existing.branchName = nextBranchName;
    existing.entryDate = nextEntryDate;

    existing.cashIn = totals.cashIn;
    existing.onlineIn = totals.onlineIn;
    existing.cardIn = totals.cardIn;
    existing.cashAdjustmentType = totals.cashAdjustmentType;
    existing.cashAdjustmentAmount = totals.cashAdjustmentAmount;
    existing.totalReceived = totals.totalReceived;

    existing.stockValueIn = totals.stockValueIn;
    existing.stockValueOut = totals.stockValueOut;
    existing.remainingBalancePaid = totals.remainingBalancePaid;
    existing.stockAdjustmentType = totals.stockAdjustmentType;
    existing.stockAdjustmentAmount = totals.stockAdjustmentAmount;
    existing.totalNetSales = totals.totalNetSales;
    existing.profit = totals.profit;

    if (body.description !== undefined) {
      existing.description = String(body.description || "").trim().slice(0, 500);
    }
    if (body.note !== undefined) {
      existing.note = String(body.note || "").trim().slice(0, 4000);
    }
    if (body.receiptImages !== undefined) {
      existing.receiptImages = sanitizeReceiptImages(body.receiptImages);
    }

    // Status handling on Edit:
    // - If Salesman edits a Rejected entry -> automatically returns to Pending for re-approval.
    // - Only privileged roles may explicitly set Pending / Approved / Rejected.
    if (!isPrivileged) {
      if (existing.status === "Rejected") {
        existing.status = "Pending";
        existing.rejectedBy = null;
        existing.rejectedByName = "";
        existing.rejectedAt = null;
        existing.rejectionReason = "";
      }
    } else if (
      body.status === "Pending" ||
      body.status === "Approved" ||
      body.status === "Rejected"
    ) {
      if (body.status === "Approved" && existing.status !== "Approved") {
        const approverDoc: any = Types.ObjectId.isValid(auth.user.userId)
          ? await User.findById(auth.user.userId).select("name username").lean()
          : null;
        existing.status = "Approved";
        existing.approvedBy = new Types.ObjectId(auth.user.userId);
        existing.approvedByName = (
          approverDoc?.name ||
          auth.user.username ||
          auth.user.role
        ).trim();
        existing.approvedAt = new Date();
        existing.rejectedBy = null;
        existing.rejectedByName = "";
        existing.rejectedAt = null;
        existing.rejectionReason = "";
      } else if (body.status === "Rejected") {
        const rejectorDoc: any = Types.ObjectId.isValid(auth.user.userId)
          ? await User.findById(auth.user.userId).select("name username").lean()
          : null;
        existing.status = "Rejected";
        existing.rejectedBy = new Types.ObjectId(auth.user.userId);
        existing.rejectedByName = (
          rejectorDoc?.name ||
          auth.user.username ||
          auth.user.role
        ).trim();
        existing.rejectedAt = new Date();
        if (body.rejectionReason !== undefined) {
          existing.rejectionReason = String(body.rejectionReason || "")
            .trim()
            .slice(0, 500);
        }
        existing.approvedBy = null;
        existing.approvedByName = "";
        existing.approvedAt = null;
      } else if (body.status === "Pending" && existing.status !== "Pending") {
        existing.status = "Pending";
        existing.approvedBy = null;
        existing.approvedByName = "";
        existing.approvedAt = null;
        existing.rejectedBy = null;
        existing.rejectedByName = "";
        existing.rejectedAt = null;
        existing.rejectionReason = "";
      }
    }

    existing.updatedBy = new Types.ObjectId(auth.user.userId);
    await existing.save();

    return NextResponse.json({
      success: true,
      message: `Entry #${existing.entryNumber} updated successfully.`,
      data: existing,
    });
  } catch (error: any) {
    if (error?.code === 11000) {
      return NextResponse.json(
        {
          success: false,
          error: "An entry for this employee and date already exists.",
        },
        { status: 409 }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: safeServerError(
          "PATCH /api/daily-cash-ledger/[id]",
          error,
          "Failed to update ledger entry."
        ),
      },
      { status: 500 }
    );
  }
}
