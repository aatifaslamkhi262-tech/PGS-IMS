import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Category } from "@/models/Category";
import { verifyRole } from "@/lib/auth/rbac";
import { escapeRegex, safeServerError } from "@/lib/security";

export async function GET() {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const categories = await Category.find({ active: true }).sort({ name: 1 }).lean();
    return NextResponse.json({ success: true, data: categories });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/categories", error, "Failed to fetch categories.") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json(
        { success: false, error: "Category name is required" },
        { status: 400 }
      );
    }

    const trimmedName = body.name.trim();
    const existing = await Category.findOne({
      name: new RegExp(`^${escapeRegex(trimmedName)}$`, "i"),
    });
    if (existing) {
      return NextResponse.json({ success: true, data: existing });
    }

    const category = await Category.create({
      name: trimmedName,
      code: typeof body.code === "string" && body.code.trim() ? body.code.trim() : undefined,
    });

    return NextResponse.json({ success: true, data: category }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/categories", error, "Failed to create category.") },
      { status: 500 }
    );
  }
}
