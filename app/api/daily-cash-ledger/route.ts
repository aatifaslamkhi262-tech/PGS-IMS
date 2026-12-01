import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { dbConnect } from "@/lib/db";
import {
  DailyCashLedger,
  getNextDailyCashLedgerNumber,
} from "@/models/DailyCashLedger";
import { User } from "@/models/User";
import { Location } from "@/models/Location";
import { verifyRole } from "@/lib/auth/rbac";
import {
  DAILY_CASH_LEDGER_ROLES,
  calculateDailyCashLedgerTotals,
  getSalesmanAllowedDateBounds,
  isDateAllowedForRole,
  isPrivilegedLedgerRole,
  isValidYYYYMMDD,
} from "@/lib/dailyCashLedger";
import {
  clampPagination,
  safeServerError,
  sanitizeImageUrl,
} from "@/lib/security";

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

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole([...DAILY_CASH_LEDGER_ROLES]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const fromDate = (searchParams.get("fromDate") || "").trim();
    const toDate = (searchParams.get("toDate") || "").trim();
    const employeeIdParam = (searchParams.get("employeeId") || "").trim();
    const branchIdParam = (searchParams.get("branchId") || "").trim();
    const statusParam = (searchParams.get("status") || "").trim();
    const includeMeta = searchParams.get("includeMeta") !== "false";
    const metaOnly = searchParams.get("metaOnly") === "true";

    const { page, limit, skip } = clampPagination(
      searchParams.get("page"),
      searchParams.get("limit"),
      50,
      100
    );

    const isPrivileged = isPrivilegedLedgerRole(auth.user.role);
    const baseQuery: Record<string, any> = {};

    // Strict role scoping: Salesman can ONLY see their own entries
    if (!isPrivileged) {
      if (!Types.ObjectId.isValid(auth.user.userId)) {
        return NextResponse.json(
          { success: false, error: "Invalid user session." },
          { status: 400 }
        );
      }
      baseQuery.employeeId = new Types.ObjectId(auth.user.userId);
    } else {
      if (employeeIdParam && Types.ObjectId.isValid(employeeIdParam)) {
        baseQuery.employeeId = new Types.ObjectId(employeeIdParam);
      }
      if (branchIdParam && Types.ObjectId.isValid(branchIdParam)) {
        baseQuery.branchId = new Types.ObjectId(branchIdParam);
      }
    }

    if (fromDate || toDate) {
      const dateFilter: Record<string, string> = {};
      if (fromDate && isValidYYYYMMDD(fromDate)) {
        dateFilter.$gte = fromDate;
      }
      if (toDate && isValidYYYYMMDD(toDate)) {
        dateFilter.$lte = toDate;
      }
      if (Object.keys(dateFilter).length > 0) {
        baseQuery.entryDate = dateFilter;
      }
    }

    const listQuery: Record<string, any> = { ...baseQuery };
    if (
      statusParam === "Pending" ||
      statusParam === "Approved" ||
      statusParam === "Rejected"
    ) {
      listQuery.status = statusParam;
    }

    // Run ALL needed queries in ONE parallel batch (no sequential awaits, no extra .populate() round-trips)
    // KPI aggregation runs on baseQuery: main KPIs sum ONLY Approved entries; Pending values are returned separately; Rejected is excluded from both.
    const [entries, filteredTotalCount, summaryAgg, userDocs, locDocs, selfUserDoc] =
      await Promise.all([
        metaOnly
          ? Promise.resolve([])
          : DailyCashLedger.find(listQuery)
              .sort({ entryDate: -1, entryNumber: -1 })
              .skip(skip)
              .limit(limit)
              .lean(),
        metaOnly
          ? Promise.resolve(0)
          : statusParam
          ? DailyCashLedger.countDocuments(listQuery)
          : Promise.resolve(-1),
        metaOnly
          ? Promise.resolve([])
          : DailyCashLedger.aggregate([
              { $match: baseQuery },
              {
                $group: {
                  _id: null,
                  // Approved-Only KPI financial totals
                  totalCashIn: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "Approved"] }, "$cashIn", 0],
                    },
                  },
                  totalOnlineIn: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "Approved"] }, "$onlineIn", 0],
                    },
                  },
                  totalCardIn: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "Approved"] }, "$cardIn", 0],
                    },
                  },
                  totalReceived: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "Approved"] },
                        "$totalReceived",
                        0,
                      ],
                    },
                  },
                  totalStockIn: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "Approved"] },
                        "$stockValueIn",
                        0,
                      ],
                    },
                  },
                  totalStockOut: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "Approved"] },
                        "$stockValueOut",
                        0,
                      ],
                    },
                  },
                  totalNetSales: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "Approved"] },
                        "$totalNetSales",
                        0,
                      ],
                    },
                  },
                  totalProfit: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "Approved"] }, "$profit", 0],
                    },
                  },
                  // Pending-Only totals (shown in separate pending summary strip)
                  pendingReceived: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "Pending"] },
                        "$totalReceived",
                        0,
                      ],
                    },
                  },
                  pendingNetSales: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", "Pending"] },
                        "$totalNetSales",
                        0,
                      ],
                    },
                  },
                  pendingProfit: {
                    $sum: {
                      $cond: [{ $eq: ["$status", "Pending"] }, "$profit", 0],
                    },
                  },
                  // Status counts
                  count: { $sum: 1 },
                  pendingCount: {
                    $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] },
                  },
                  approvedCount: {
                    $sum: { $cond: [{ $eq: ["$status", "Approved"] }, 1, 0] },
                  },
                  rejectedCount: {
                    $sum: { $cond: [{ $eq: ["$status", "Rejected"] }, 1, 0] },
                  },
                },
              },
            ]),
        includeMeta && isPrivileged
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
        includeMeta
          ? Location.find({}).select("name code type").sort({ name: 1 }).lean()
          : Promise.resolve(null),
        includeMeta && !isPrivileged && Types.ObjectId.isValid(auth.user.userId)
          ? User.findById(auth.user.userId)
              .select("name username role assignedLocation")
              .lean()
          : Promise.resolve(null),
      ]);

    const agg = summaryAgg[0] || {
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
    };

    const totalForPagination =
      filteredTotalCount >= 0 ? filteredTotalCount : agg.count || 0;

    const locMap = new Map<string, { _id: string; name: string; code?: string }>();
    const branches: Array<{ _id: string; name: string; code?: string }> = [];
    if (Array.isArray(locDocs)) {
      for (const l of locDocs as any[]) {
        const idStr = l._id.toString();
        const item = { _id: idStr, name: l.name, code: l.code };
        locMap.set(idStr, item);
        branches.push(item);
      }
    }

    const employees: Array<{
      _id: string;
      name: string;
      username: string;
      role: string;
      branchId: string | null;
      branchName: string;
    }> = [];

    let currentUserFromUsers: any = selfUserDoc;
    if (Array.isArray(userDocs)) {
      for (const u of userDocs as any[]) {
        const idStr = u._id.toString();
        const locId = u.assignedLocation ? u.assignedLocation.toString() : null;
        const locObj = locId ? locMap.get(locId) : null;
        employees.push({
          _id: idStr,
          name: (u.name || u.username || "").trim(),
          username: u.username,
          role: u.role,
          branchId: locId,
          branchName: locObj?.name || "Unassigned",
        });
        if (idStr === auth.user.userId) {
          currentUserFromUsers = u;
        }
      }
    }

    const currentLocId = currentUserFromUsers?.assignedLocation
      ? currentUserFromUsers.assignedLocation.toString()
      : null;
    const currentLocObj = currentLocId ? locMap.get(currentLocId) : null;

    return NextResponse.json({
      success: true,
      data: {
        entries,
        pagination: {
          page,
          limit,
          total: totalForPagination,
          totalPages: Math.max(1, Math.ceil(totalForPagination / limit)),
        },
        summary: {
          totalCashIn: Math.round((agg.totalCashIn || 0) * 100) / 100,
          totalOnlineIn: Math.round((agg.totalOnlineIn || 0) * 100) / 100,
          totalCardIn: Math.round((agg.totalCardIn || 0) * 100) / 100,
          totalReceived: Math.round((agg.totalReceived || 0) * 100) / 100,
          totalStockIn: Math.round((agg.totalStockIn || 0) * 100) / 100,
          totalStockOut: Math.round((agg.totalStockOut || 0) * 100) / 100,
          totalNetSales: Math.round((agg.totalNetSales || 0) * 100) / 100,
          totalProfit: Math.round((agg.totalProfit || 0) * 100) / 100,
          pendingReceived: Math.round((agg.pendingReceived || 0) * 100) / 100,
          pendingNetSales: Math.round((agg.pendingNetSales || 0) * 100) / 100,
          pendingProfit: Math.round((agg.pendingProfit || 0) * 100) / 100,
          count: agg.count || 0,
          pendingCount: agg.pendingCount || 0,
          approvedCount: agg.approvedCount || 0,
          rejectedCount: agg.rejectedCount || 0,
        },
        ...(includeMeta
          ? {
              currentUser: {
                userId: auth.user.userId,
                username: auth.user.username,
                name:
                  currentUserFromUsers?.name?.trim() ||
                  auth.user.username ||
                  "User",
                role: auth.user.role,
                branchId: currentLocId,
                branchName: currentLocObj?.name || "Unassigned",
              },
              salesmanDateBounds: getSalesmanAllowedDateBounds(),
              employees,
              branches,
            }
          : {}),
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: safeServerError(
          "GET /api/daily-cash-ledger",
          error,
          "Failed to load daily cash ledger entries."
        ),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole([...DAILY_CASH_LEDGER_ROLES]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const body = await req.json();
    const isPrivileged = isPrivilegedLedgerRole(auth.user.role);

    const entryDate = String(body.entryDate || "").trim();
    const dateCheck = isDateAllowedForRole(auth.user.role, entryDate);
    if (!dateCheck.allowed) {
      return NextResponse.json(
        { success: false, error: dateCheck.error || "Invalid entry date." },
        { status: 400 }
      );
    }

    // Resolve target employee (Salesman is always locked to self)
    const targetEmployeeId = isPrivileged
      ? String(body.employeeId || auth.user.userId).trim()
      : auth.user.userId;

    if (!Types.ObjectId.isValid(targetEmployeeId)) {
      return NextResponse.json(
        { success: false, error: "Valid employee selection is required." },
        { status: 400 }
      );
    }

    const targetUser: any = await User.findById(targetEmployeeId)
      .select("name username role assignedLocation active")
      .populate("assignedLocation", "name code")
      .lean();

    if (!targetUser) {
      return NextResponse.json(
        { success: false, error: "Selected employee was not found." },
        { status: 404 }
      );
    }

    // Check duplicate (1 End-of-Day entry per employee per date) BEFORE taking a sequence number
    const existing = await DailyCashLedger.findOne({
      employeeId: new Types.ObjectId(targetEmployeeId),
      entryDate,
    })
      .select("_id entryNumber status")
      .lean();

    if (existing) {
      return NextResponse.json(
        {
          success: false,
          error: `An entry (#${existing.entryNumber}) already exists for ${
            targetUser.name || targetUser.username
          } on ${entryDate}. ${
            existing.status === "Pending"
              ? "Please edit the existing Pending entry instead."
              : "It is already Approved."
          }`,
        },
        { status: 409 }
      );
    }

    // Server-side recalculation of all totals & profit
    const totals = calculateDailyCashLedgerTotals(body);
    const receiptImages = sanitizeReceiptImages(body.receiptImages);
    const description = String(body.description || "").trim().slice(0, 500);
    const note = String(body.note || "").trim().slice(0, 4000);

    const entryNumber = await getNextDailyCashLedgerNumber();

    const created = await DailyCashLedger.create({
      entryNumber,
      employeeId: new Types.ObjectId(targetEmployeeId),
      employeeName: (targetUser.name || targetUser.username || "Staff").trim(),
      branchId: targetUser.assignedLocation?._id || null,
      branchName: targetUser.assignedLocation?.name || "Unassigned",
      entryDate,
      ...totals,
      description,
      note,
      receiptImages,
      status: "Pending",
      approvedBy: null,
      approvedByName: "",
      approvedAt: null,
      createdBy: new Types.ObjectId(auth.user.userId),
      updatedBy: null,
    });

    return NextResponse.json(
      {
        success: true,
        message: `Entry #${created.entryNumber} submitted (Pending Approval).`,
        data: created,
      },
      { status: 201 }
    );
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
          "POST /api/daily-cash-ledger",
          error,
          "Failed to create daily cash ledger entry."
        ),
      },
      { status: 500 }
    );
  }
}
