import { NextRequest, NextResponse } from "next/server";
import { uploadImageToCloudinary, validateImageFile } from "@/lib/cloudinary";
import { verifyRole } from "@/lib/auth/rbac";
import { DAILY_CASH_LEDGER_ROLES } from "@/lib/dailyCashLedger";
import { safeServerError, validateImageMagicBytes } from "@/lib/security";

const LEDGER_UPLOAD_FOLDER = "pgs-ims/daily-cash-ledger";
const MAX_FILES_PER_REQUEST = 10;

export async function POST(req: NextRequest) {
  try {
    const auth = await verifyRole([...DAILY_CASH_LEDGER_ROLES]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const formData = await req.formData();
    const multiFiles = formData.getAll("files");
    const singleFile = formData.get("file");

    const rawFiles: File[] = [];
    for (const item of multiFiles) {
      if (item && typeof (item as any).arrayBuffer === "function") {
        rawFiles.push(item as File);
      }
    }
    if (
      rawFiles.length === 0 &&
      singleFile &&
      typeof (singleFile as any).arrayBuffer === "function"
    ) {
      rawFiles.push(singleFile as File);
    }

    if (rawFiles.length === 0) {
      return NextResponse.json(
        { success: false, error: "Please select at least one receipt image." },
        { status: 400 }
      );
    }

    if (rawFiles.length > MAX_FILES_PER_REQUEST) {
      return NextResponse.json(
        {
          success: false,
          error: `You can upload at most ${MAX_FILES_PER_REQUEST} images at a time.`,
        },
        { status: 400 }
      );
    }

    // Validate all files (MIME, size, and true binary magic bytes) before uploading
    for (const file of rawFiles) {
      const validation = validateImageFile(file);
      if (!validation.valid) {
        return NextResponse.json(
          { success: false, error: `${file.name}: ${validation.error}` },
          { status: 400 }
        );
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const magicCheck = validateImageMagicBytes(buffer);
      if (!magicCheck.valid) {
        return NextResponse.json(
          {
            success: false,
            error: `${file.name}: Invalid image file. Only genuine JPG, PNG, or WEBP images are allowed.`,
          },
          { status: 400 }
        );
      }
    }

    const uploaded: Array<{ url: string; publicId: string }> = [];
    for (const file of rawFiles) {
      const result = await uploadImageToCloudinary(file, LEDGER_UPLOAD_FOLDER);
      uploaded.push({
        url: result.url,
        publicId: result.publicId,
      });
    }

    return NextResponse.json({
      success: true,
      data: uploaded,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: safeServerError(
          "POST /api/daily-cash-ledger/upload",
          error,
          "Failed to upload receipt image(s)."
        ),
      },
      { status: 500 }
    );
  }
}
