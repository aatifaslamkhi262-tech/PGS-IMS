import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { dbConnect } from "@/lib/db";
import { Product } from "@/models/Product";
import { verifyRole } from "@/lib/auth/rbac";
import { safeServerError } from "@/lib/security";

export async function generateSystemBarcode(prefix: string = "PGS"): Promise<string> {
  await dbConnect();
  let uniqueBarcode = "";
  let attempts = 0;
  const maxAttempts = 10;

  while (attempts < maxAttempts) {
    const randomNum = crypto.randomInt(100000000, 1000000000).toString();
    uniqueBarcode = `${prefix.toUpperCase()}-${randomNum}`;

    const existing = await Product.findOne({
      barcode: uniqueBarcode,
      isDeleted: false,
    });

    if (!existing) {
      break;
    }
    attempts++;
  }

  if (attempts >= maxAttempts) {
    throw new Error("Failed to generate unique system barcode after maximum attempts.");
  }

  return uniqueBarcode;
}

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const prefix = searchParams.get("prefix") || "PGS";

    const uniqueBarcode = await generateSystemBarcode(prefix);

    return NextResponse.json({
      success: true,
      barcode: uniqueBarcode,
      message: "Barcode generated successfully. Note: This barcode identifies the product, not individual units.",
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/barcodes/generate", error, "Failed to generate barcode.") },
      { status: 500 }
    );
  }
}
