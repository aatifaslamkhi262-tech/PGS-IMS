import { NextRequest, NextResponse } from "next/server";
import { uploadImageToCloudinary, validateImageFile } from "@/lib/cloudinary";
import { verifyRole } from "@/lib/auth/rbac";
import { validateImageMagicBytes, safeServerError } from "@/lib/security";

const ALLOWED_CLOUDINARY_FOLDERS = new Set([
  "pgs-ims/products",
  "pgs-ims/employees",
  "pgs-ims/expenses",
  "pgs-ims/invoices",
  "pgs-ims/repairs",
]);

export async function POST(req: NextRequest) {
  try {
    const auth = await verifyRole(["Admin", "Warehouse", "HR", "Accountant", "Branch"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const rawFolder = String(formData.get("folder") || "pgs-ims/products").trim();
    const folder = ALLOWED_CLOUDINARY_FOLDERS.has(rawFolder) ? rawFolder : "pgs-ims/products";

    if (!file || typeof file.arrayBuffer !== "function") {
      return NextResponse.json(
        { success: false, error: "No file provided" },
        { status: 400 }
      );
    }

    // Validate MIME & file size
    const validation = validateImageFile(file);
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: 400 }
      );
    }

    // Verify true file magic bytes (prevents MIME spoofing / SVG XSS uploads)
    const buffer = Buffer.from(await file.arrayBuffer());
    const magicCheck = validateImageMagicBytes(buffer);
    if (!magicCheck.valid) {
      return NextResponse.json(
        { success: false, error: "Invalid image binary signature. Only genuine JPG, PNG, or WEBP files are allowed." },
        { status: 400 }
      );
    }

    // Upload to Cloudinary
    const uploadedImage = await uploadImageToCloudinary(file, folder);

    return NextResponse.json({
      success: true,
      data: uploadedImage,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/images/upload", error, "Failed to upload image.") },
      { status: 500 }
    );
  }
}
