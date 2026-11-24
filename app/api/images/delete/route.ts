import { NextRequest, NextResponse } from "next/server";
import { deleteImageFromCloudinary } from "@/lib/cloudinary";
import { verifyRole } from "@/lib/auth/rbac";
import { safeServerError } from "@/lib/security";

export async function POST(req: NextRequest) {
  try {
    const auth = await verifyRole(["Admin", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || "Access Denied. Admin or Warehouse role required." },
        { status: auth.status || 403 }
      );
    }

    const body = await req.json();
    const { publicId } = body;

    if (!publicId || typeof publicId !== "string" || !publicId.trim()) {
      return NextResponse.json(
        { success: false, error: "Public ID is required" },
        { status: 400 }
      );
    }

    const cleanPublicId = publicId.trim();
    if (!cleanPublicId.startsWith("pgs-ims/") || cleanPublicId.startsWith("pgs-ims/branding/")) {
      return NextResponse.json(
        { success: false, error: "Invalid or protected Cloudinary asset ID." },
        { status: 400 }
      );
    }

    await deleteImageFromCloudinary(cleanPublicId);

    return NextResponse.json({
      success: true,
      message: "Image deleted successfully",
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/images/delete", error, "Failed to delete image.") },
      { status: 500 }
    );
  }
}
