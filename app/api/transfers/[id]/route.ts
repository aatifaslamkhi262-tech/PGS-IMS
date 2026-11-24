import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { StockTransfer } from "@/models/StockTransfer";
import { verifyRole } from "@/lib/auth/rbac";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await params;
    const transfer = await StockTransfer.findById(id)
      .populate("sourceLocation", "name code type active")
      .populate("destinationLocation", "name code type active")
      .populate("items.product", "name sku barcode serialTracking condition costPrice sellingPrice minSellingPrice manuallyEditedAt")
      .populate("carrierUser", "name username role")
      .populate("linkedOriginalTransfer", "transferNumber status sourceLocation destinationLocation");

    if (!transfer) {
      return NextResponse.json({ success: false, error: "Stock transfer not found." }, { status: 404 });
    }

    const { batchCalculateProductWeightedPricing, resolveProductEffectivePricing } = await import("@/lib/pricing");
    const productIds = transfer.items
      .map((it) => (it.product as any)?._id ? (it.product as any)._id.toString() : (it.product ? it.product.toString() : null))
      .filter(Boolean) as string[];

    const batchPricing = await batchCalculateProductWeightedPricing(productIds);

    const transferObj = transfer.toObject();
    transferObj.items = transferObj.items.map((it: any) => {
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
    });

    return NextResponse.json({ success: true, data: transferObj });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to fetch stock transfer details." },
      { status: 500 }
    );
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await params;
    const transfer = await StockTransfer.findById(id);
    if (!transfer) {
      return NextResponse.json({ success: false, error: "Stock transfer not found." }, { status: 404 });
    }

    if (transfer.status !== "Draft" && transfer.status !== "Rejected" && transfer.status !== "Pending_Approval") {
      return NextResponse.json(
        { success: false, error: `Cannot edit transfer in '${transfer.status}' status.` },
        { status: 400 }
      );
    }

    const body = await req.json();
    const { sourceLocation, destinationLocation, items, reason, notes, status: requestedStatus } = body;

    // SECURITY: Block arbitrary status forgery (e.g. Draft -> Dispatched without deducting stock).
    // Only pre-approval draft transitions are allowed via PUT; workflow actions must use dedicated endpoints.
    if (requestedStatus !== undefined && requestedStatus !== transfer.status) {
      const allowedPutStatuses = new Set(["Draft", "Pending_Approval"]);
      if (!allowedPutStatuses.has(requestedStatus)) {
        return NextResponse.json(
          {
            success: false,
            error: `Direct status override to '${requestedStatus}' is not allowed. Use the dedicated approval, dispatch, receive, or cancel endpoints.`,
          },
          { status: 403 }
        );
      }
      transfer.status = requestedStatus;
    }

    if (sourceLocation) transfer.sourceLocation = sourceLocation;
    if (destinationLocation) transfer.destinationLocation = destinationLocation;
    if (items) transfer.items = items;
    if (reason) transfer.reason = reason;
    if (notes) transfer.notes = notes;

    // Server-side Serial Number & Location Validation
    const { validateTransferSerials } = await import("@/lib/stockTransfer");
    await validateTransferSerials({
      sourceLocationId: transfer.sourceLocation.toString(),
      items: transfer.items,
      currentTransferId: transfer._id.toString(),
    });

    await transfer.save();

    const updated = await StockTransfer.findById(transfer._id)
      .populate("sourceLocation", "name code type")
      .populate("destinationLocation", "name code type")
      .populate("items.product", "name sku barcode serialTracking condition");

    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to update stock transfer." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await params;
    const transfer = await StockTransfer.findById(id);
    if (!transfer) {
      return NextResponse.json({ success: false, error: "Stock transfer not found." }, { status: 404 });
    }

    if (transfer.status === "Received") {
      return NextResponse.json(
        { success: false, error: "Cannot delete a completed ('Received') transfer. Please process a Return to Source instead." },
        { status: 400 }
      );
    }

    if (transfer.status === "Dispatched") {
      const { executeCancelTransfer } = await import("@/lib/stockTransfer");
      await executeCancelTransfer({
        transferId: id,
        actionUsername: auth.user?.username || "admin",
        reason: "Transfer deleted by admin (stock restored)",
      });
    }

    await StockTransfer.findByIdAndDelete(id);
    return NextResponse.json({ success: true, message: "Transfer record deleted successfully." });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to delete transfer." },
      { status: 500 }
    );
  }
}
