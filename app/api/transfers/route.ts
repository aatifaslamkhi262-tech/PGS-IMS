import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { StockTransfer } from "@/models/StockTransfer";
import { generateTransferNumber, validateTransferSerials } from "@/lib/stockTransfer";
import { verifyRole } from "@/lib/auth/rbac";
import { buildSafeRegex } from "@/lib/security";

const CANCELLED_SYNC_THROTTLE_MS = 5 * 60 * 1000; // Run cancelled transfer stock sync at most once every 5 minutes
let lastCancelledSyncMs = 0;

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    // Auto-sync any unrestored stock for cancelled or rejected transfers (throttled)
    const nowMs = Date.now();
    if (nowMs - lastCancelledSyncMs >= CANCELLED_SYNC_THROTTLE_MS) {
      lastCancelledSyncMs = nowMs;
      const { syncUnrestoredCancelledTransfers } = await import("@/lib/stockTransfer");
      await syncUnrestoredCancelledTransfers().catch(console.error);
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || "";
    const status = searchParams.get("status") || "";
    const sourceLocation = searchParams.get("sourceLocation") || "";
    const destinationLocation = searchParams.get("destinationLocation") || "";
    const type = searchParams.get("type") || "";
    const olderThanDays = searchParams.get("olderThanDays") || searchParams.get("dispatchedOlderThanDays") || "";
    const startDate = searchParams.get("startDate") || "";
    const endDate = searchParams.get("endDate") || "";

    const query: any = {};
    if (search.trim()) {
      const searchRegex = buildSafeRegex(search);
      query.$or = [
        { transferNumber: searchRegex },
        { reason: searchRegex },
        { createdBy: searchRegex },
        { dispatchedBy: searchRegex },
        { carrierName: searchRegex },
        { receivedBy: searchRegex },
        { "items.serialNumbers": searchRegex },
      ];
    }
    if (status && status !== "ALL") {
      query.status = status;
    }
    if (sourceLocation) {
      query.sourceLocation = sourceLocation;
    }
    if (destinationLocation) {
      query.destinationLocation = destinationLocation;
    }
    if (type) {
      query.type = type;
    }
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) {
        query.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.createdAt.$lte = end;
      }
    }
    if (olderThanDays) {
      const days = parseInt(olderThanDays, 10);
      if (!isNaN(days) && days > 0) {
        const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        query.dispatchedAt = { $lte: cutoff };
      }
    }

    const rawLimit = parseInt(searchParams.get("limit") || "200", 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, rawLimit) : 200;

    const transfers = await StockTransfer.find(query)
      .populate("sourceLocation", "name code type")
      .populate("destinationLocation", "name code type")
      .populate("items.product", "name sku barcode serialTracking condition costPrice sellingPrice minSellingPrice manuallyEditedAt")
      .populate("carrierUser", "name username role")
      .populate("linkedOriginalTransfer", "transferNumber status")
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const { batchCalculateProductWeightedPricing, resolveProductEffectivePricing } = await import("@/lib/pricing");
    const allProductIds = Array.from(
      new Set(
        transfers.flatMap((t: any) =>
          (t.items || []).map((it: any) =>
            it.product?._id ? it.product._id.toString() : (it.product ? it.product.toString() : null)
          )
        ).filter(Boolean)
      )
    ) as string[];

    const batchPricing = await batchCalculateProductWeightedPricing(allProductIds);

    const transfersWithPricing = transfers.map((tr: any) => {
      const ageInDays = tr.dispatchedAt
        ? Math.floor((Date.now() - new Date(tr.dispatchedAt).getTime()) / (1000 * 60 * 60 * 24))
        : 0;

      return {
        ...tr,
        ageInDays,
        items: (tr.items || []).map((it: any) => {
          if (!it.product) return it;
          const pId = it.product._id ? it.product._id.toString() : it.product.toString();
          const pricing = batchPricing[pId];
          const effective = resolveProductEffectivePricing(it.product, pricing);
          const finalCost = (it.unitCost !== undefined && it.unitCost !== null && it.unitCost > 0)
            ? it.unitCost
            : (effective.costPrice || (it.product as any)?.costPrice || 0);

          return {
            ...it,
            unitCost: finalCost,
            product: {
              ...it.product,
              costPrice: finalCost,
              sellingPrice: effective.sellingPrice,
              minSellingPrice: effective.minSellingPrice,
              pricingSource: effective.source,
              weightedPricing: pricing,
            },
          };
        }),
      };
    });

    return NextResponse.json({ success: true, data: transfersWithPricing });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to fetch stock transfers." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const { sourceLocation, destinationLocation, items, reason, notes, status: requestedStatus } = body;

    if (!sourceLocation || !destinationLocation) {
      return NextResponse.json(
        { success: false, error: "Source location and Destination location are required." },
        { status: 400 }
      );
    }

    if (sourceLocation === destinationLocation) {
      return NextResponse.json(
        { success: false, error: "Source location and Destination location cannot be the same." },
        { status: 400 }
      );
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, error: "At least one item is required for stock transfer." },
        { status: 400 }
      );
    }

    // Validate item quantities and conditions
    for (const item of items) {
      if (!item.product || !item.quantity || item.quantity <= 0) {
        return NextResponse.json(
          { success: false, error: "Each item must have a valid product and positive quantity." },
          { status: 400 }
        );
      }
      if (!item.condition) {
        item.condition = "New";
      }
    }

    // Server-side Serial Number & Location Validation
    await validateTransferSerials({
      sourceLocationId: sourceLocation,
      items,
    });

    const transferNumber = await generateTransferNumber();
    const initialStatus = requestedStatus === "Approved" && ["Admin", "Warehouse"].includes(auth.user?.role || "")
      ? "Approved"
      : requestedStatus === "Pending_Approval"
      ? "Pending_Approval"
      : "Draft";

    const transfer = new StockTransfer({
      transferNumber,
      type: "Normal",
      sourceLocation,
      destinationLocation,
      status: initialStatus,
      items,
      reason: reason || "Stock Request",
      notes: notes || "",
      createdBy: auth.user?.username || "system",
      approvedBy: initialStatus === "Approved" ? auth.user?.username : undefined,
    });

    await transfer.save();

    const populatedTransfer = await StockTransfer.findById(transfer._id)
      .populate("sourceLocation", "name code type")
      .populate("destinationLocation", "name code type")
      .populate("items.product", "name sku barcode serialTracking condition");

    return NextResponse.json({ success: true, data: populatedTransfer }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to create stock transfer." },
      { status: 400 }
    );
  }
}
