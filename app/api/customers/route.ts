import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Customer } from "@/models/Customer";
import { verifyRole } from "@/lib/auth/rbac";
import { buildSafeRegex, safeServerError } from "@/lib/security";

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Salesman", "Branch"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || "";

    const query: any = { active: true };
    if (search.trim()) {
      const searchRegex = buildSafeRegex(search);
      query.$or = [{ name: searchRegex }, { phone: searchRegex }, { email: searchRegex }];
    }

    const customers = await Customer.find(query).sort({ name: 1 }).limit(50).lean();
    return NextResponse.json({ success: true, data: customers });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/customers", error, "Failed to fetch customers.") },
      { status: 500 }
    );
  }
}

import { recordCustomerLedgerEntry } from "@/lib/customerLedgerEngine";

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Salesman", "Branch"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const { name, phone, email, address, notes, openingBalance, openingBalanceType } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ success: false, error: "Customer Name is required." }, { status: 400 });
    }
    if (!phone || !phone.trim()) {
      return NextResponse.json({ success: false, error: "Customer Phone is required." }, { status: 400 });
    }

    // Check existing by phone
    const existing = await Customer.findOne({ phone: phone.trim() });
    if (existing) {
      return NextResponse.json({ success: true, message: "Customer already exists.", data: existing });
    }

    const rawOpeningBal = Number(openingBalance || 0);
    const openingBal = isNaN(rawOpeningBal) ? 0 : Math.max(0, rawOpeningBal);
    const balType = openingBalanceType === "ADVANCE" ? "ADVANCE" : "DUE";

    const customer = new Customer({
      name: name.trim(),
      phone: phone.trim(),
      email: email?.trim(),
      address: address?.trim(),
      notes: notes?.trim(),
      outstandingBalance: 0,
      advanceBalance: 0,
    });

    await customer.save();

    if (openingBal > 0) {
      try {
        await recordCustomerLedgerEntry({
          customerId: customer._id.toString(),
          type: balType === "DUE" ? "DEBT_ADJUSTMENT" : "ADVANCE_DEPOSIT",
          amount: openingBal,
          referenceType: balType === "DUE" ? "DebtAdjustment" : "AdvanceBooking",
          referenceId: "OPENING-BAL",
          notes: `Opening Balance (${balType === "DUE" ? "Customer Baqaya / Udhar Due" : "Advance Deposit"})`,
          createdBy: auth.user?.username || "system",
        });
      } catch (ledgerErr) {
        console.error("Failed to record opening balance ledger entry:", ledgerErr);
      }
    }

    const finalCustomer = openingBal > 0 ? await Customer.findById(customer._id) : customer;
    return NextResponse.json({ success: true, message: "Customer created successfully.", data: finalCustomer });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to create customer." },
      { status: 500 }
    );
  }
}
