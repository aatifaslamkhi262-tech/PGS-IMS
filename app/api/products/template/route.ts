import { NextResponse } from "next/server";
import { generateExcelTemplateBuffer } from "@/lib/productBulkImport";
import { verifyRole } from "@/lib/auth/rbac";
import { safeServerError } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const buffer = await generateExcelTemplateBuffer();
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="Product_Import_Template.xlsx"',
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/products/template", error, "Failed to generate Excel template.") },
      { status: 500 }
    );
  }
}
