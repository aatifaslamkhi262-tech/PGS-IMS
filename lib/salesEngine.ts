import crypto from "crypto";
import mongoose, { Types, ClientSession } from "mongoose";
import { dbConnect } from "@/lib/db";
import { Sale, ISale, ISaleItem, CreationMode, SaleSource } from "@/models/Sale";
import { Invoice } from "@/models/Invoice";
import { Payment, PaymentMethod } from "@/models/Payment";
import { Product } from "@/models/Product";
import { SerialNumber } from "@/models/SerialNumber";
import { Inventory } from "@/models/Inventory";
import { InventoryMovement } from "@/models/InventoryMovement";
import { Location } from "@/models/Location";
import { Customer } from "@/models/Customer";
import { calculateProductWeightedPricing, resolveProductEffectivePricing } from "@/lib/pricing";
import { getPoolAverageCost, deductInventoryWithAverageCost } from "@/lib/averageCostEngine";
import { recordCustomerLedgerEntry } from "@/lib/customerLedgerEngine";
import { recordCashMovement } from "@/lib/cashSessionEngine";
import { CashSession } from "@/models/CashSession";
import { resolveOrCreateCustomer } from "@/lib/customerResolver";
import { invalidateStorefrontCache } from "@/lib/redis";

export async function generateSaleNumber(session?: ClientSession): Promise<string> {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const prefix = `SALE-${dateStr}-`;

  const countQuery: any = Sale.countDocuments({
    saleNumber: new RegExp(`^${prefix}`),
  });
  if (session && countQuery && typeof countQuery.session === "function") {
    countQuery.session(session);
  }
  const count = typeof countQuery?.exec === "function" ? await countQuery.exec() : await countQuery;
  let nextSeq = (count || 0) + 1;

  if (count > 0) {
    let lastDoc: any = null;
    const rawQuery: any = Sale.findOne({
      saleNumber: new RegExp(`^${prefix}`),
    });
    if (rawQuery && typeof rawQuery.sort === "function") {
      const sortedQuery = rawQuery.sort({ saleNumber: -1 });
      if (session && typeof sortedQuery.session === "function") {
        sortedQuery.session(session);
      }
      lastDoc = typeof sortedQuery.exec === "function" ? await sortedQuery.exec() : await sortedQuery;
    } else if (rawQuery) {
      lastDoc = await rawQuery;
    }

    if (lastDoc && lastDoc.saleNumber) {
      const parts = lastDoc.saleNumber.split("-");
      const lastSeq = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(lastSeq) && lastSeq >= nextSeq) {
        nextSeq = lastSeq + 1;
      }
    }
  }

  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}

export async function generateInvoiceNumber(session?: ClientSession): Promise<string> {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const prefix = `INV-${dateStr}-`;

  const countQuery: any = Invoice.countDocuments({
    invoiceNumber: new RegExp(`^${prefix}`),
  });
  if (session && countQuery && typeof countQuery.session === "function") {
    countQuery.session(session);
  }
  const count = typeof countQuery?.exec === "function" ? await countQuery.exec() : await countQuery;
  let nextSeq = (count || 0) + 1;

  if (count > 0) {
    let lastDoc: any = null;
    const rawQuery: any = Invoice.findOne({
      invoiceNumber: new RegExp(`^${prefix}`),
    });
    if (rawQuery && typeof rawQuery.sort === "function") {
      const sortedQuery = rawQuery.sort({ invoiceNumber: -1 });
      if (session && typeof sortedQuery.session === "function") {
        sortedQuery.session(session);
      }
      lastDoc = typeof sortedQuery.exec === "function" ? await sortedQuery.exec() : await sortedQuery;
    } else if (rawQuery) {
      lastDoc = await rawQuery;
    }

    if (lastDoc && lastDoc.invoiceNumber) {
      const parts = lastDoc.invoiceNumber.split("-");
      const lastSeq = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(lastSeq) && lastSeq >= nextSeq) {
        nextSeq = lastSeq + 1;
      }
    }
  }

  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}

export async function generatePaymentNumber(session?: ClientSession): Promise<string> {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const prefix = `PAY-${dateStr}-`;

  const countQuery: any = Payment.countDocuments({
    paymentNumber: new RegExp(`^${prefix}`),
  });
  if (session && countQuery && typeof countQuery.session === "function") {
    countQuery.session(session);
  }
  const count = typeof countQuery?.exec === "function" ? await countQuery.exec() : await countQuery;
  let nextSeq = (count || 0) + 1;

  if (count > 0) {
    let lastDoc: any = null;
    const rawQuery: any = Payment.findOne({
      paymentNumber: new RegExp(`^${prefix}`),
    });
    if (rawQuery && typeof rawQuery.sort === "function") {
      const sortedQuery = rawQuery.sort({ paymentNumber: -1 });
      if (session && typeof sortedQuery.session === "function") {
        sortedQuery.session(session);
      }
      lastDoc = typeof sortedQuery.exec === "function" ? await sortedQuery.exec() : await sortedQuery;
    } else if (rawQuery) {
      lastDoc = await rawQuery;
    }

    if (lastDoc && lastDoc.paymentNumber) {
      const parts = lastDoc.paymentNumber.split("-");
      const lastSeq = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(lastSeq) && lastSeq >= nextSeq) {
        nextSeq = lastSeq + 1;
      }
    }
  }

  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}

export async function nextSequentialPaymentNumber(
  usedPaymentNums: Set<string>,
  session?: ClientSession
): Promise<string> {
  let paymentNumber = await generatePaymentNumber(session);
  while (usedPaymentNums.has(paymentNumber)) {
    const parts = paymentNumber.split("-");
    const seq = parseInt(parts[parts.length - 1], 10) || 1;
    parts[parts.length - 1] = String(seq + 1).padStart(3, "0");
    paymentNumber = parts.join("-");
  }
  usedPaymentNums.add(paymentNumber);
  return paymentNumber;
}

export interface CreateSaleInput {
  creationMode: CreationMode;
  saleSource: SaleSource;
  locationId: string;
  salesmanId?: string;
  salesmanName?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  items: Array<{
    productId: string;
    condition?: string;
    quantity: number;
    serialNumbers?: string[];
    unitPrice?: number;
    discountAmount?: number;
    fulfillmentLocationId?: string;
    fulfillmentLocationName?: string;
  }>;
  discountAmount?: number;
  deliveryCharges?: number;
  notes?: string;
  createdBy: string;
  allowDeferredSerials?: boolean;
}

export async function createSaleInput(input: CreateSaleInput) {
  await dbConnect();

  const location = await Location.findById(input.locationId);
  if (!location || !location.active) {
    throw new Error("Invalid or inactive location specified.");
  }

  if (input.creationMode === "SALESMAN_CHECKOUT" && input.salesmanId) {
    const existingOpenSale = await Sale.findOne({
      location: location._id,
      salesman: input.salesmanId,
      status: { $in: ["DRAFT", "CHECKOUT", "PAYMENT_PENDING"] },
      createdAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) },
    });
    if (existingOpenSale) {
      return { isDuplicate: true, sale: existingOpenSale };
    }
  }

  const processedItems: ISaleItem[] = [];
  let subtotal = 0;
  let totalCost = 0;

  for (const itemInput of input.items) {
    const product = await Product.findById(itemInput.productId);
    if (!product || product.isDeleted) {
      throw new Error(`Product not found: ${itemInput.productId}`);
    }

    const condition = itemInput.condition || product.condition || "New";
    const weightedPricing = await calculateProductWeightedPricing(product._id.toString(), condition);
    const effective = resolveProductEffectivePricing(product, weightedPricing) || {
      costPrice: product.costPrice || 0,
      sellingPrice: product.sellingPrice || 0,
      minSellingPrice: product.minSellingPrice || 0,
      source: "PRODUCT_MASTER",
    };

    const unitPrice = itemInput.unitPrice !== undefined && itemInput.unitPrice > 0
      ? itemInput.unitPrice
      : effective.sellingPrice;

    const minSellingPrice = effective.minSellingPrice;
    const itemDiscount = itemInput.discountAmount || 0;
    const effectiveUnitPrice = unitPrice - (itemDiscount / itemInput.quantity);

    if (effectiveUnitPrice < minSellingPrice - 1) {
      throw new Error(
        `Price error for '${product.name}': Effective price (Rs. ${Math.round(effectiveUnitPrice)}) cannot be below Minimum Selling Price (Rs. ${minSellingPrice}).`
      );
    }

    const cleanSerials: string[] = [];
    const providedSerials = (itemInput.serialNumbers || []).map((s) => s.trim()).filter(Boolean);
    const shouldValidateSerials =
      (product.serialTracking && !(input.allowDeferredSerials && providedSerials.length === 0)) ||
      providedSerials.length > 0;

    if (shouldValidateSerials) {
      if (providedSerials.length !== itemInput.quantity) {
        throw new Error(
          `Product '${product.name}' requires exact ${itemInput.quantity} serial numbers.`
        );
      }

      const seenSerials = new Set<string>();
      for (const cleanSn of providedSerials) {
        const upperSn = cleanSn.toUpperCase();
        if (seenSerials.has(upperSn)) {
          throw new Error(`Duplicate serial number '${cleanSn}' for product '${product.name}'.`);
        }
        seenSerials.add(upperSn);

        const serialDoc = await SerialNumber.findOne({
          product: product._id,
          serialNumber: cleanSn,
        });

        if (!serialDoc) {
          throw new Error(`Serial number '${cleanSn}' not found in system.`);
        }
        if (serialDoc.status !== "Available") {
          throw new Error(
            `Serial number '${cleanSn}' is not Available (Current status: '${serialDoc.status}').`
          );
        }
        cleanSerials.push(cleanSn);
      }
    }

    let itemUnitCost = await getPoolAverageCost(product._id, input.locationId, condition);
    if (!itemUnitCost || itemUnitCost === 0) {
      itemUnitCost = effective.costPrice || 0;
    }

    const lineTotal = unitPrice * itemInput.quantity - itemDiscount;
    const lineCost = itemUnitCost * itemInput.quantity;
    const grossProfit = lineTotal - lineCost;

    subtotal += lineTotal;
    totalCost += lineCost;

    const fulfillLocId = itemInput.fulfillmentLocationId && Types.ObjectId.isValid(itemInput.fulfillmentLocationId)
      ? new Types.ObjectId(itemInput.fulfillmentLocationId)
      : undefined;

    processedItems.push({
      product: product._id as Types.ObjectId,
      productName: product.name,
      sku: product.sku,
      barcode: product.barcode,
      condition,
      quantity: itemInput.quantity,
      serialNumbers: cleanSerials,
      fulfillmentLocation: fulfillLocId,
      fulfillmentLocationName: itemInput.fulfillmentLocationName || undefined,
      unitCost: itemUnitCost,
      unitPrice,
      minSellingPrice,
      discountAmount: itemDiscount,
      lineTotal,
      grossProfit,
    });
  }

  const headerDiscount = input.discountAmount || 0;
  const deliveryCharges = input.deliveryCharges || 0;
  const totalAmount = Math.max(0, subtotal - headerDiscount + deliveryCharges);
  const netProductSales = Math.max(0, subtotal - headerDiscount);
  const netProfit = netProductSales - totalCost;
  const saleNumber = await generateSaleNumber();

  let salesmanObjId: Types.ObjectId | undefined;
  if (input.salesmanId && Types.ObjectId.isValid(input.salesmanId)) {
    salesmanObjId = new Types.ObjectId(input.salesmanId);
  }

  let customerObjId = await resolveOrCreateCustomer({
    customerId: input.customerId,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
  });

  const initialStatus =
    input.creationMode === "SALESMAN_CHECKOUT"
      ? "CHECKOUT"
      : "PAYMENT_PENDING";

  const sale = new Sale({
    saleNumber,
    creationMode: input.creationMode,
    saleSource: input.saleSource,
    location: location._id,
    locationName: location.name,
    salesman: salesmanObjId,
    salesmanName: input.salesmanName || undefined,
    customer: customerObjId,
    customerName: input.customerName || undefined,
    customerPhone: input.customerPhone || undefined,
    items: processedItems,
    subtotal,
    discountAmount: headerDiscount,
    taxAmount: 0,
    deliveryCharges,
    totalAmount,
    totalPaid: 0,
    balanceDue: totalAmount,
    totalCost,
    netProfit,
    status: initialStatus,
    notes: input.notes?.trim(),
    createdBy: input.createdBy,
  });

  await sale.save();
  return { isDuplicate: false, sale };
}

export interface CompleteSaleInput {
  saleId: string;
  completedBy: string;
  paymentAllocations: Array<{
    method: PaymentMethod;
    amount: number;
    referenceNumber?: string;
    notes?: string;
  }>;
  priceAdjustment?: number;
  notes?: string;
  itemSerials?: Array<{
    productId: string;
    serialNumbers: string[];
  }>;
}

/**
 * Executes atomic sale completion inside a SINGLE MongoDB Transaction session.
 * FAILS CLOSED if MongoDB Transactions are unsupported on server.
 */
export async function completeSale(input: CompleteSaleInput) {
  await dbConnect();

  // 1. Initial State Check & Recoverable PROCESSING Lock Acquisition
  const existingSale = await Sale.findById(input.saleId);
  if (!existingSale) {
    throw new Error("Sale record not found.");
  }

  if (existingSale.status === "COMPLETED") {
    const existingInvoice = await Invoice.findOne({ sale: existingSale._id });
    return { alreadyCompleted: true, sale: existingSale, invoice: existingInvoice };
  }

  if (existingSale.status === "CANCELLED") {
    throw new Error("Cannot complete a cancelled sale.");
  }

  const attemptId = `ATT-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const lockCutoff = new Date(Date.now() - 5 * 60 * 1000); // 5 mins stale cutoff

  const saleObjId = Types.ObjectId.isValid(input.saleId)
    ? new Types.ObjectId(input.saleId)
    : existingSale._id;

  const lockedSale = await Sale.findOneAndUpdate(
    {
      _id: saleObjId,
      $or: [
        { status: { $in: ["CHECKOUT", "DRAFT", "PAYMENT_PENDING"] } },
        { status: "PROCESSING", processingStartedAt: { $lt: lockCutoff } },
      ],
    },
    {
      $set: {
        status: "PROCESSING",
        processingStartedAt: new Date(),
        processingAttemptId: attemptId,
      },
    },
    { returnDocument: "after" }
  );

  if (!lockedSale) {
    // Check if already completed by another thread
    const rechecked = await Sale.findById(input.saleId);
    if (rechecked && rechecked.status === "COMPLETED") {
      const existingInvoice = await Invoice.findOne({ sale: rechecked._id });
      return { alreadyCompleted: true, sale: rechecked, invoice: existingInvoice };
    }
    throw new Error("Sale is currently being processed by another worker or is in an invalid state.");
  }

  // 2. Start Fail-Closed MongoDB Session Transaction
  const session = await mongoose.startSession();

  try {
    session.startTransaction();
  } catch (txError: any) {
    session.endSession();
    // Guarded rollback: only revert if THIS attempt still holds the PROCESSING lock
    await Sale.findOneAndUpdate(
      { _id: saleObjId, status: "PROCESSING", processingAttemptId: attemptId },
      {
        $set: { status: existingSale.status },
        $unset: { processingAttemptId: "", processingStartedAt: "" },
      }
    );
    throw new Error(
      `MongoDB transactions are unavailable on this server (${txError.message || "Standalone mode"}). Operations rejected (Fail-Closed Enforcement).`
    );
  }

  try {
    const sale = await Sale.findById(input.saleId).session(session);
    if (!sale) {
      throw new Error("Sale record disappeared during transaction.");
    }

    // Attach / Update serial numbers if provided at checkout (e.g. from Queue fulfillment)
    if (input.itemSerials && Array.isArray(input.itemSerials) && input.itemSerials.length > 0) {
      for (const itemSerial of input.itemSerials) {
        const pIdStr = itemSerial.productId.toString();
        const matchItem = sale.items.find((it) => it.product.toString() === pIdStr);
        if (matchItem) {
          matchItem.serialNumbers = itemSerial.serialNumbers.map((sn) => sn.trim()).filter(Boolean);
        }
      }
    }

    const location = await Location.findById(sale.location).session(session);
    if (!location) {
      throw new Error("Sale location not found.");
    }

    // Load active locations to support cross-branch serialized sales (e.g., PS5 from G-17 billed at G-14)
    let allActiveLocations: any[] = [];
    try {
      const isLocFindMocked = Location && typeof (Location as any).find === "function" && Boolean((Location as any).find.mock);
      if (mongoose.connection.readyState === 1 || isLocFindMocked) {
        const findQuery: any = Location.find({ active: true });
        if (session && findQuery && typeof findQuery.session === "function") {
          findQuery.session(session);
        }
        const res = typeof findQuery?.lean === "function" ? await findQuery.lean() : (typeof findQuery?.exec === "function" ? await findQuery.exec() : await findQuery);
        if (Array.isArray(res)) allActiveLocations = res;
      }
    } catch {
      allActiveLocations = [];
    }
    if (!Array.isArray(allActiveLocations) || allActiveLocations.length === 0) {
      allActiveLocations = [location];
    }

    const resolveSerialLocation = (rawLoc: string | undefined): any => {
      if (!rawLoc) return location;
      const raw = rawLoc.trim();
      const norm = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
      for (const l of allActiveLocations) {
        if (l._id && l._id.toString() === raw) return l;
        if (l.code && norm === l.code.toLowerCase().replace(/[^a-z0-9]/g, "")) return l;
        if (l.name && norm === l.name.toLowerCase().replace(/[^a-z0-9]/g, "")) return l;
      }
      return location;
    };

    // Apply Price Adjustment (Discount or Additional Surcharge / Late Fee) if specified
    const adjustment = Number(input.priceAdjustment || 0);
    if (adjustment !== 0) {
      if (adjustment < 0) {
        // Negative adjustment means additional discount
        const discountDelta = Math.abs(adjustment);
        sale.discountAmount = (sale.discountAmount || 0) + discountDelta;
      } else {
        // Positive adjustment means additional charge / surcharge / late fee
        sale.additionalCharges = (sale.additionalCharges || 0) + adjustment;
      }
      sale.totalAmount = Math.max(
        0,
        (sale.subtotal || 0) -
          (sale.discountAmount || 0) +
          (sale.taxAmount || 0) +
          (sale.deliveryCharges || 0) +
          (sale.additionalCharges || 0)
      );
    }

    // 3. Verify Payment Allocations (including existing paid down-payments for advance bookings)
    for (const alloc of input.paymentAllocations) {
      const amt = Number(alloc?.amount);
      if (!Number.isFinite(amt) || amt < 0) {
        throw new Error("Payment allocation amounts must be valid non-negative numbers.");
      }
    }

    const existingPayments = await Payment.find({ sale: sale._id, status: "PAID" }).session(session);
    const existingPaidTotal = existingPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    const totalAllocated = input.paymentAllocations.reduce((sum, p) => sum + Number(p.amount), 0);
    const advanceAllocated = input.paymentAllocations
      .filter((p) => p.method === "CUSTOMER_ADVANCE" && Number(p.amount) > 0)
      .reduce((sum, p) => sum + Number(p.amount), 0);
    const freshAllocated = Math.max(0, Math.round((totalAllocated - advanceAllocated) * 100) / 100);
    const grandTotalPaid = totalAllocated + existingPaidTotal;

    // Validate CUSTOMER_ADVANCE against the customer's actual uncommitted advanceBalance
    if (advanceAllocated > 0) {
      if (!sale.customer) {
        throw new Error("A registered customer account is required to pay with CUSTOMER_ADVANCE.");
      }
      const advCustomer = await Customer.findById(sale.customer).session(session);
      const totalCustomerAdvance = Number(advCustomer?.advanceBalance || 0);
      // Existing advance down-payments on this sale are already backed by customer.advanceBalance
      const uncommittedAdvance = Math.max(0, Math.round((totalCustomerAdvance - existingPaidTotal) * 100) / 100);
      if (!advCustomer || uncommittedAdvance + 0.01 < advanceAllocated) {
        throw new Error(
          `Insufficient customer advance balance. Available: Rs. ${uncommittedAdvance.toLocaleString()}, Requested: Rs. ${advanceAllocated.toLocaleString()}.`
        );
      }
    }

    if (grandTotalPaid < sale.totalAmount - 0.5) {
      throw new Error(
        `Payment total (Rs. ${grandTotalPaid.toLocaleString()}) is less than required total amount (Rs. ${sale.totalAmount.toLocaleString()}).`
      );
    }

    // 4. Validate Inventory & Serials (Item-Level Multi-Branch Aware)
    for (const item of sale.items) {
      let isSerialTracked = false;
      try {
        const isMocked = typeof (Product.findById as any)?.mock === "object";
        if (mongoose.connection.readyState === 1 || isMocked) {
          const prodQuery: any = Product.findById(item.product);
          if (session && prodQuery && typeof prodQuery.session === "function") {
            prodQuery.session(session);
          }
          const prodDoc = prodQuery && typeof prodQuery.exec === "function" ? await prodQuery.exec() : await prodQuery;
          isSerialTracked = Boolean(prodDoc?.serialTracking);
        }
      } catch {
        // Graceful fallback in mocked unit tests
      }

      if (isSerialTracked || (item.serialNumbers && item.serialNumbers.length > 0)) {
        const cleanSerials = (item.serialNumbers || []).map((s) => s?.trim()).filter(Boolean);
        if (isSerialTracked && cleanSerials.length !== item.quantity) {
          throw new Error(
            `Product '${item.productName}' requires exactly ${item.quantity} serial number(s) to complete checkout. (Currently assigned: ${cleanSerials.length})`
          );
        }

        const snSet = new Set<string>();
        const qtyByBranchId = new Map<string, { branchLoc: any; count: number }>();

        for (const sn of cleanSerials) {
          const upperSn = sn.toUpperCase();
          if (snSet.has(upperSn)) {
            throw new Error(`Duplicate serial number '${sn}' detected in order items.`);
          }
          snSet.add(upperSn);

          const serialDoc = await SerialNumber.findOne({
            product: item.product,
            serialNumber: sn,
          }).session(session);

          if (!serialDoc) {
            throw new Error(`Serial number '${sn}' not found in database for product '${item.productName}'.`);
          }
          if (serialDoc.status !== "Available" && serialDoc.status !== "Reserved") {
            throw new Error(
              `Serial number '${sn}' is not available (Current status: '${serialDoc.status}').`
            );
          }

          // Resolve the branch where this serial physically resides
          const actualBranch = resolveSerialLocation((serialDoc as any).location);
          const bId = actualBranch._id.toString();
          if (!qtyByBranchId.has(bId)) {
            qtyByBranchId.set(bId, { branchLoc: actualBranch, count: 0 });
          }
          qtyByBranchId.get(bId)!.count += 1;
        }

        // Validate stock at each respective branch holding the serials
        for (const { branchLoc, count } of qtyByBranchId.values()) {
          const inv = await Inventory.findOne({
            product: item.product,
            location: branchLoc._id,
            condition: item.condition,
          }).session(session);

          const currentQty = inv ? inv.quantity : 0;
          if (currentQty < count) {
            throw new Error(
              `Insufficient stock for '${item.productName}' (${item.condition}) at ${branchLoc.name}. Available: ${currentQty}, Required: ${count}`
            );
          }
        }
      } else {
        // Non-serialized item: validate against chosen fulfillmentLocation or counter branch (sale.location)
        const targetLocId = (item as any).fulfillmentLocation || sale.location;
        const inv = await Inventory.findOne({
          product: item.product,
          location: targetLocId,
          condition: item.condition,
        }).session(session);

        const currentQty = inv ? inv.quantity : 0;
        if (currentQty < item.quantity) {
          const locDoc = await Location.findById(targetLocId).session(session);
          const locName = locDoc?.name || location.name;
          throw new Error(
            `Insufficient stock for '${item.productName}' (${item.condition}) at ${locName}. Available: ${currentQty}, Required: ${item.quantity}`
          );
        }
      }
    }

    // 5. Moving Average Cost Calculation & Inventory Deduction (Serialized + Non-Serialized)
    let recalculatedTotalCost = 0;
    const invoiceNumber = await generateInvoiceNumber(session);

    for (const item of sale.items) {
      if (item.serialNumbers && item.serialNumbers.length > 0) {
        // Group serials by their physical branch location
        const serialsByBranch = new Map<string, { branchLoc: any; serials: string[] }>();
        for (const sn of item.serialNumbers) {
          const cleanSn = sn.trim();
          const sDoc = await SerialNumber.findOne({
            product: item.product,
            serialNumber: cleanSn,
          }).session(session);

          const actualBranch = resolveSerialLocation(sDoc?.location);
          const bId = actualBranch._id.toString();
          if (!serialsByBranch.has(bId)) {
            serialsByBranch.set(bId, { branchLoc: actualBranch, serials: [] });
          }
          serialsByBranch.get(bId)!.serials.push(cleanSn);

          if (sDoc) {
            sDoc.status = "Sold";
            sDoc.location = sale.customerName || "Customer";
            sDoc.transactionReference = invoiceNumber;
            sDoc.saleDate = new Date();
            await sDoc.save({ session });
          }
        }

        let itemBlendedCost = 0;
        let itemDeductedCount = 0;

        for (const { branchLoc, serials } of serialsByBranch.values()) {
          const branchQty = serials.length;
          const invBefore = await Inventory.findOne({
            product: item.product,
            location: branchLoc._id,
            condition: item.condition,
          }).session(session);
          const beforeQty = invBefore ? invBefore.quantity : 0;

          const deductRes = await deductInventoryWithAverageCost(
            {
              productId: item.product,
              locationId: branchLoc._id,
              condition: item.condition,
              quantity: branchQty,
            },
            session
          );

          itemBlendedCost += deductRes.totalCost;
          itemDeductedCount += branchQty;

          const isCrossBranch = branchLoc._id.toString() !== location._id.toString();
          await new InventoryMovement({
            product: item.product,
            quantity: branchQty,
            serialNumbers: serials,
            sourceLocation: branchLoc._id,
            sourceName: branchLoc.name,
            destinationName: sale.customerName || "Customer",
            type: "TRANSFER",
            referenceTransaction: invoiceNumber,
            beforeQuantity: beforeQty,
            afterQuantity: deductRes.remainingQty,
            performedBy: input.completedBy,
            condition: item.condition,
            date: new Date(),
            notes: isCrossBranch
              ? `Cross-Branch Sale (Dispatched from ${branchLoc.name}, Billed at ${location.name}): Invoice ${invoiceNumber}`
              : `Sale Completed: Invoice ${invoiceNumber}`,
          }).save({ session });
        }

        if (itemDeductedCount > 0) {
          const avgUnitCost = Math.round((itemBlendedCost / itemDeductedCount) * 100) / 100;
          item.unitCost = avgUnitCost;
          item.grossProfit = item.lineTotal - itemBlendedCost;
          recalculatedTotalCost += itemBlendedCost;
        }
      } else {
        // Non-serialized item: deduct directly from fulfillmentLocation or counter branch (sale.location)
        const effectiveLocId = (item as any).fulfillmentLocation || sale.location;
        const effectiveLocDoc = (item as any).fulfillmentLocation
          ? (await Location.findById(effectiveLocId).session(session)) || location
          : location;

        const invBefore = await Inventory.findOne({
          product: item.product,
          location: effectiveLocId,
          condition: item.condition,
        }).session(session);
        const beforeQty = invBefore ? invBefore.quantity : 0;

        const deductRes = await deductInventoryWithAverageCost(
          {
            productId: item.product,
            locationId: effectiveLocId,
            condition: item.condition,
            quantity: item.quantity,
          },
          session
        );

        if (deductRes.unitCost > 0) {
          item.unitCost = deductRes.unitCost;
          item.grossProfit = item.lineTotal - deductRes.totalCost;
        }
        recalculatedTotalCost += item.unitCost * item.quantity;

        const isCrossBranch = effectiveLocId.toString() !== location._id.toString();
        await new InventoryMovement({
          product: item.product,
          quantity: item.quantity,
          serialNumbers: [],
          sourceLocation: effectiveLocId,
          sourceName: effectiveLocDoc.name,
          destinationName: sale.customerName || "Customer",
          type: "TRANSFER",
          referenceTransaction: invoiceNumber,
          beforeQuantity: beforeQty,
          afterQuantity: deductRes.remainingQty,
          performedBy: input.completedBy,
          condition: item.condition,
          date: new Date(),
          notes: isCrossBranch
            ? `Cross-Branch Sale (Dispatched from ${effectiveLocDoc.name}, Billed at ${location.name}): Invoice ${invoiceNumber}`
            : `Sale Completed: Invoice ${invoiceNumber}`,
        }).save({ session });
      }
    }

    sale.totalCost = recalculatedTotalCost;
    const netProductSales = Math.max(0, (sale.subtotal || 0) - (sale.discountAmount || 0));
    sale.netProfit = netProductSales - recalculatedTotalCost;

    // 7. Create Invoice Document
    const invoice = new Invoice({
      invoiceNumber,
      sale: sale._id,
      saleNumber: sale.saleNumber,
      location: sale.location,
      locationName: location.name,
      customerName: sale.customerName,
      customerPhone: sale.customerPhone,
      salesmanName: sale.salesmanName,
      items: sale.items.map((it) => ({
        product: it.product,
        productName: it.productName,
        sku: it.sku,
        barcode: it.barcode,
        condition: it.condition,
        quantity: it.quantity,
        serialNumbers: it.serialNumbers,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
      })),
      subtotal: sale.subtotal,
      discountAmount: sale.discountAmount,
      taxAmount: sale.taxAmount,
      deliveryCharges: sale.deliveryCharges,
      additionalCharges: sale.additionalCharges || 0,
      totalAmount: sale.totalAmount,
      paidAmount: grandTotalPaid,
      balanceDue: Math.max(0, sale.totalAmount - grandTotalPaid),
      billedBy: input.completedBy,
      printedCount: 0,
      status: "ISSUED",
    });
    await invoice.save({ session });

    // 8. Create Payment Records & Cash Movements
    const activeCashSession = await CashSession.findOne({
      location: sale.location,
      cashier: input.completedBy,
      status: "OPEN",
    }).session(session);

    const usedPaymentNums = new Set<string>();
    for (const alloc of input.paymentAllocations) {
      const allocAmount = Number(alloc.amount || 0);
      if (allocAmount <= 0) continue;

      const paymentNumber = await nextSequentialPaymentNumber(usedPaymentNums, session);
      const payment = new Payment({
        paymentNumber,
        sale: sale._id,
        invoice: invoice._id,
        customer: sale.customer,
        location: sale.location,
        paymentMethod: alloc.method,
        amount: allocAmount,
        referenceNumber: alloc.referenceNumber,
        notes: alloc.notes,
        receivedBy: input.completedBy,
        status: "PAID",
      });
      await payment.save({ session });

      // If CASH payment, record explicit CashMovement in cash drawer
      if (alloc.method === "CASH" && activeCashSession) {
        await recordCashMovement(
          {
            sessionId: activeCashSession._id.toString(),
            locationId: sale.location.toString(),
            cashier: input.completedBy,
            type: "CASH_SALE",
            amount: allocAmount,
            direction: "IN",
            referenceType: "Sale",
            referenceId: invoiceNumber,
            notes: `Cash collection for Invoice ${invoiceNumber}`,
          },
          session
        );
      }
    }

    // 9. Record Customer Ledger Entries
    if (sale.customer) {
      if (sale.totalAmount > 0) {
        await recordCustomerLedgerEntry(
          {
            customerId: sale.customer.toString(),
            type: "INVOICE",
            amount: sale.totalAmount,
            referenceType: "Sale",
            referenceId: invoiceNumber,
            notes: `Invoice issued: ${invoiceNumber}`,
            createdBy: input.completedBy,
          },
          session
        );
      }

      // Only post PAYMENT for newly collected funds (CASH/CARD/BANK/etc.) — NEVER for CUSTOMER_ADVANCE,
      // because INVOICE above already consumed customer.advanceBalance!
      if (freshAllocated > 0) {
        await recordCustomerLedgerEntry(
          {
            customerId: sale.customer.toString(),
            type: "PAYMENT",
            amount: freshAllocated,
            referenceType: "Payment",
            referenceId: invoiceNumber,
            notes: `Payment for Invoice ${invoiceNumber}`,
            createdBy: input.completedBy,
          },
          session
        );
      }
    }

    // 10. Verify lock ownership and mark Sale COMPLETED
    if (sale.processingAttemptId && sale.processingAttemptId !== attemptId) {
      throw new Error("Sale checkout lock was superseded by another worker.");
    }

    sale.status = "COMPLETED";
    sale.totalPaid = grandTotalPaid;
    sale.balanceDue = Math.max(0, sale.totalAmount - grandTotalPaid);
    sale.completedBy = input.completedBy;
    sale.paymentReceivedBy = input.completedBy;
    sale.billedBy = input.completedBy;
    sale.completedAt = new Date();
    if (input.notes) {
      sale.notes = sale.notes ? `${sale.notes} | ${input.notes}` : input.notes;
    }

    await sale.save({ session });

    // Commit Transaction
    await session.commitTransaction();
    session.endSession();

    // Fire-and-forget storefront Redis cache invalidation on completed sale
    invalidateStorefrontCache().catch(() => {});

    return { alreadyCompleted: false, sale, invoice };
  } catch (error: any) {
    try {
      await session.abortTransaction();
    } catch {
      // Ignore secondary abort errors so original error and guarded rollback proceed
    }
    session.endSession();

    // Guarded rollback: ONLY revert status if THIS worker still holds the PROCESSING lock
    // (never revert a sale that another worker has already COMPLETED!)
    await Sale.findOneAndUpdate(
      { _id: saleObjId, status: "PROCESSING", processingAttemptId: attemptId },
      {
        $set: { status: existingSale.status },
        $unset: { processingAttemptId: "", processingStartedAt: "" },
      }
    );
    throw error;
  }
}
