import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { ProductGroup } from "@/models/ProductGroup";
import "@/models/Category";
import { verifyRole } from "@/lib/auth/rbac";
import { escapeRegex, safeServerError } from "@/lib/security";

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const category = searchParams.get("category");

    const query: any = { active: true };
    if (category) query.category = category;

    const groups = await ProductGroup.find(query)
      .populate("category", "name")
      .sort({ name: 1 })
      .lean();

    return NextResponse.json({ success: true, data: groups });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/product-groups", error, "Failed to fetch product groups.") },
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
        { success: false, error: "Product Group name is required" },
        { status: 400 }
      );
    }

    const trimmedName = body.name.trim();
    const existing = await ProductGroup.findOne({
      name: new RegExp(`^${escapeRegex(trimmedName)}$`, "i"),
    });

    if (existing) {
      return NextResponse.json({ success: true, data: existing });
    }

    const group = await ProductGroup.create({
      name: trimmedName,
      category: body.category || undefined,
      description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : undefined,
    });

    const populatedGroup = await ProductGroup.findById(group._id)
      .populate("category", "name");

    return NextResponse.json({ success: true, data: populatedGroup }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/product-groups", error, "Failed to create product group.") },
      { status: 500 }
    );
  }
}
