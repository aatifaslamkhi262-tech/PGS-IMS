import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { verifyApiKey } from "@/lib/auth/apiKey";
import { Product } from "@/models/Product";
import { Location } from "@/models/Location";
import { Sale } from "@/models/Sale";
import { lockIdempotencyKey, completeIdempotencyKey, failIdempotencyKey } from "@/lib/idempotencyEngine";
import { resolveOrCreateCustomer } from "@/lib/customerResolver";
import { sendOwnerOrderAlert, sendCustomerOrderConfirmation } from "@/lib/emailService";

export async function POST(req: NextRequest) {
  let idempotencyKeyHeader = "";
  try {
    await dbConnect();

    // 1. Verify API Key Header
    const auth = verifyApiKey(req);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    idempotencyKeyHeader = req.headers.get("x-idempotency-key") || body.idempotencyKey || "";

    // 2. Lock Idempotency Key to prevent duplicate web checkout orders
    if (idempotencyKeyHeader) {
      const lockRes = await lockIdempotencyKey(idempotencyKeyHeader, body, "/api/public/checkout");
      if (lockRes.isDuplicate) {
        return NextResponse.json(
          lockRes.responseBody || { success: false, error: lockRes.error },
          { status: lockRes.statusCode || 409 }
        );
      }
    }

    const {
      customerName,
      customerPhone,
      customerEmail,
      shippingAddress,
      city,
      paymentMethod,
      deliveryCharges,
      notes,
      items,
    } = body;

    // 3. Validate Payload
    if (!customerName || !customerName.trim()) {
      if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
      return NextResponse.json({ success: false, error: "Customer Name is required." }, { status: 400 });
    }
    if (!customerPhone || !customerPhone.trim()) {
      if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
      return NextResponse.json({ success: false, error: "Customer Phone is required." }, { status: 400 });
    }
    if (!shippingAddress || !shippingAddress.trim()) {
      if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
      return NextResponse.json({ success: false, error: "Shipping Address is required." }, { status: 400 });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
      return NextResponse.json({ success: false, error: "At least one order item is required." }, { status: 400 });
    }

    // 4. Find Best Fulfilling Location (Prefer Warehouse, or fallback to location with stock)
    const { Inventory } = await import("@/models/Inventory");
    let targetLocation = await Location.findOne({ type: "Warehouse", active: true }).lean();
    if (!targetLocation) {
      targetLocation = await Location.findOne({ active: true }).lean();
    }
    if (!targetLocation) {
      if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
      return NextResponse.json({ success: false, error: "No active fulfilling location configured." }, { status: 500 });
    }

    let locationHasStock = true;
    for (const item of items) {
      const q = Math.max(1, Number(item.quantity || 1));
      const invCheck = await Inventory.findOne({
        product: item.productId,
        location: targetLocation._id,
        quantity: { $gte: q },
      });
      if (!invCheck) {
        locationHasStock = false;
        break;
      }
    }

    if (!locationHasStock && items.length > 0) {
      const firstItem = items[0];
      const altInv = await Inventory.findOne({
        product: firstItem.productId,
        quantity: { $gte: Math.max(1, Number(firstItem.quantity || 1)) },
      }).lean();

      if (altInv) {
        const altLoc = await Location.findById(altInv.location).lean();
        if (altLoc && altLoc.active) {
          targetLocation = altLoc;
        }
      }
    }

    // 5. Auto-Resolve / Create Customer in CRM Database
    const customerObjId = await resolveOrCreateCustomer({
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerEmail: customerEmail ? customerEmail.trim() : undefined,
    });

    // 6. Validate and Process Order Line Items
    const validatedItems = [];
    let subtotal = 0;
    let totalCost = 0;

    for (const item of items) {
      if (!item.productId) {
        if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
        return NextResponse.json({ success: false, error: "Product ID is required for all line items." }, { status: 400 });
      }

      const qty = Math.max(1, Number(item.quantity || 1));
      const product = await Product.findById(item.productId);

      if (!product || !product.active || product.isDeleted) {
        if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
        return NextResponse.json(
          { success: false, error: `Product '${item.productId}' is not available.` },
          { status: 400 }
        );
      }

      const unitPrice = Number(item.unitPrice !== undefined ? item.unitPrice : product.sellingPrice || 0);
      const unitCost = Number(product.costPrice || 0);
      const minSellingPrice = Number(product.minSellingPrice || 0);
      const lineTotal = qty * unitPrice;
      const lineCost = qty * unitCost;
      const grossProfit = lineTotal - lineCost;

      subtotal += lineTotal;
      totalCost += lineCost;

      validatedItems.push({
        product: product._id,
        productName: product.name,
        sku: product.sku,
        barcode: product.barcode,
        condition: product.condition || "New",
        quantity: qty,
        unitCost,
        unitPrice,
        minSellingPrice,
        discountAmount: 0,
        lineTotal,
        grossProfit,
      });
    }

    const delFee = Math.max(0, Number(deliveryCharges || 0));
    const totalAmount = subtotal + delFee;
    const netProfit = subtotal - totalCost;

    // 7. Generate Unique Web Sale Number
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const saleNumber = `WEB-${dateStr}-${Math.floor(1000 + Math.random() * 9000)}`;

    const fullAddress = city && !shippingAddress.toLowerCase().includes(city.toLowerCase())
      ? `${shippingAddress.trim()}, ${city.trim()}`
      : shippingAddress.trim();
    const fullNotes = `Shipping Address: ${fullAddress}${notes ? ` | Notes: ${notes.trim()}` : ""}`;

    // 8. Create Sale Invoice Document in MongoDB
    const sale = new Sale({
      saleNumber,
      creationMode: "WAREHOUSE_QUICK_SALE",
      saleSource: "WEBSITE",
      location: targetLocation._id,
      locationName: targetLocation.name,
      customer: customerObjId,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerEmail: customerEmail ? customerEmail.trim() : "",
      items: validatedItems,
      subtotal,
      discountAmount: 0,
      taxAmount: 0,
      deliveryCharges: delFee,
      totalAmount,
      totalPaid: 0,
      balanceDue: totalAmount,
      totalCost,
      netProfit,
      status: "PAYMENT_PENDING", // Pushes directly to IMS Warehouse Queue live view
      paymentMethod: paymentMethod || "CASH",
      notes: fullNotes,
      createdBy: "ecommerce-web",
    });

    await sale.save();

    // Send owner alert & customer confirmation in parallel and await completion
    // so Vercel serverless does not freeze/kill in-flight Resend requests on response return.
    const emailTasks: Array<Promise<unknown>> = [
      sendOwnerOrderAlert({
        saleNumber: sale.saleNumber,
        saleSource: sale.saleSource,
        customerName: sale.customerName,
        customerPhone: sale.customerPhone,
        customerEmail: sale.customerEmail,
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
      }).catch((err) => console.error("[WebCheckout] Owner email notification error:", err)),
    ];

    if (sale.customerEmail) {
      emailTasks.push(
        sendCustomerOrderConfirmation({
          saleNumber: sale.saleNumber,
          saleSource: sale.saleSource,
          customerName: sale.customerName,
          customerPhone: sale.customerPhone,
          customerEmail: sale.customerEmail,
          shippingAddress: fullAddress,
          city: city ? city.trim() : "",
          paymentMethod: paymentMethod || "CASH",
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
        }).catch((err) => console.error("[WebCheckout] Customer confirmation email error:", err))
      );
    }

    await Promise.allSettled(emailTasks);

    const responseData = {
      success: true,
      data: {
        saleId: sale._id,
        saleNumber: sale.saleNumber,
        status: sale.status,
        totalAmount: sale.totalAmount,
        createdAt: sale.createdAt,
      },
    };

    if (idempotencyKeyHeader) {
      await completeIdempotencyKey(idempotencyKeyHeader, 200, responseData);
    }

    return NextResponse.json(responseData);
  } catch (error: any) {
    if (idempotencyKeyHeader) await failIdempotencyKey(idempotencyKeyHeader);
    return NextResponse.json(
      { success: false, error: error.message || "Failed to process web order checkout." },
      { status: 500 }
    );
  }
}
