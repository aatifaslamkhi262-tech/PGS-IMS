import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Sale } from "@/models/Sale";
import { createSaleInput, completeSale } from "@/lib/salesEngine";
import { SerialNumber } from "@/models/SerialNumber";
import { PaymentMethod } from "@/models/Payment";
import { sendOwnerOrderAlert } from "@/lib/emailService";
import { verifyRole } from "@/lib/auth/rbac";
import { safeServerError } from "@/lib/security";

export async function POST(request: Request) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const body = await request.json();

    const {
      saleSource, // WEBSITE | WHATSAPP | INSTAGRAM | PHONE
      locationId,
      customerName,
      customerPhone,
      items,
      deliveryCharges,
      notes,
    } = body;

    const saleResult = await createSaleInput({
      creationMode: "DIRECT_COUNTER",
      saleSource: saleSource || "WEBSITE",
      locationId,
      customerName,
      customerPhone,
      items,
      deliveryCharges,
      notes,
      createdBy: auth.user.username,
    });

    const sale = saleResult.sale;
    sale.status = "DRAFT"; // Received state
    await sale.save();

    // Await owner email alert so Vercel serverless completes the Resend API request before exiting
    await sendOwnerOrderAlert({
      saleNumber: sale.saleNumber,
      saleSource: sale.saleSource,
      customerName: sale.customerName,
      customerPhone: sale.customerPhone,
      items: (sale.items || []).map((it: any) => ({
        productName: it.productName,
        condition: it.condition,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
      })),
      subtotal: sale.subtotal,
      deliveryCharges: sale.deliveryCharges,
      totalAmount: sale.totalAmount,
      notes: sale.notes,
      createdAt: sale.createdAt,
    }).catch((err) => console.error("[OnlineOrder] Email notification error:", err));

    return NextResponse.json({
      success: true,
      data: sale,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/sales/online", error, "Failed to create online order.") },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const body = await request.json();
    const {
      saleId,
      action,
      trackingNumber,
      courierName,
      paymentMethod,
      paymentAllocations,
    } = body;

    const sale = await Sale.findById(saleId);
    if (!sale) {
      return NextResponse.json(
        { success: false, error: "Online order not found." },
        { status: 404 }
      );
    }

    // Action 1: PICK_PACK -> Reserve stock & serials (No SALE_OUT yet)
    if (action === "PICK_PACK") {
      sale.status = "CHECKOUT";
      for (const item of sale.items) {
        if (item.serialNumbers && item.serialNumbers.length > 0) {
          await SerialNumber.updateMany(
            { serialNumber: { $in: item.serialNumbers } },
            { $set: { status: "Reserved" } }
          );
        }
      }
      await sale.save();
      return NextResponse.json({ success: true, message: "Order picked & packed. Stock reserved.", data: sale });
    }

    // Action 2: DISPATCH -> Assign Courier & Tracking #
    if (action === "DISPATCH") {
      sale.status = "PAYMENT_PENDING";
      sale.notes = `Dispatched via ${courierName || "Courier"} (Tracking #: ${trackingNumber || "N/A"}). ${sale.notes || ""}`;
      await sale.save();
      return NextResponse.json({ success: true, message: "Order dispatched.", data: sale });
    }

    // Action 3: DELIVERED_COMPLETE -> Final Fulfillment & COD Settlement (Actual SALE_OUT occurs here!)
    if (action === "DELIVERED_COMPLETE") {
      // Unreserve serial numbers so completeSale can mark them 'Sold' and trigger SALE_OUT
      for (const item of sale.items) {
        if (item.serialNumbers && item.serialNumbers.length > 0) {
          await SerialNumber.updateMany(
            { serialNumber: { $in: item.serialNumbers } },
            { $set: { status: "Available" } }
          );
        }
      }

      const sanitizedAllocations: Array<{
        method: PaymentMethod;
        amount: number;
        referenceNumber?: string;
      }> =
        Array.isArray(paymentAllocations) && paymentAllocations.length > 0
          ? paymentAllocations
              .filter((a: any) => Number(a?.amount || 0) > 0)
              .map((a: any) => ({
                method: (a.method || "CASH") as PaymentMethod,
                amount: Number(a.amount || 0),
                referenceNumber: a.referenceNumber ? String(a.referenceNumber) : undefined,
              }))
          : [{ method: (paymentMethod || "CASH") as PaymentMethod, amount: sale.totalAmount }];

      const completedResult = await completeSale({
        saleId: sale._id.toString(),
        completedBy: auth.user.username,
        paymentAllocations: sanitizedAllocations,
      });

      return NextResponse.json({
        success: true,
        message: "Online order delivered & COD cash settled. Inventory SALE_OUT completed.",
        data: completedResult,
      });
    }

    return NextResponse.json(
      { success: false, error: "Invalid action specified." },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("PUT /api/sales/online", error, "Failed to update online order status.") },
      { status: 500 }
    );
  }
}
