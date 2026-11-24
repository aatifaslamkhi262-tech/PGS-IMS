import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { HRSettings } from "@/models/HRSettings";
import { verifyRole } from "@/lib/auth/rbac";
import { validateImageMagicBytes, safeServerError } from "@/lib/security";
import fs from "fs";
import path from "path";

const MAX_SIGNATURE_BYTES = 512 * 1024; // 512 KB

export async function GET() {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "HR", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const setting = await HRSettings.findOne({ key: "HR_CARD_SETTINGS" }).lean();
    let signatureDataUrl = setting?.signatureDataUrl || "";
    const signatoryTitle = setting?.signatoryTitle || "AUTHORIZED SIGN";

    if (!signatureDataUrl) {
      const fallbackFile = path.resolve("private/card/admin-signature.png");
      if (fs.existsSync(fallbackFile)) {
        const b64 = fs.readFileSync(fallbackFile).toString("base64");
        signatureDataUrl = `data:image/png;base64,${b64}`;
      }
    }

    return NextResponse.json({
      success: true,
      signatureDataUrl,
      signatoryTitle,
      updatedAt: setting?.updatedAt || null,
      updatedBy: setting?.updatedBy || null,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/hr/cards/signature", error, "Failed to load signature.") },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "HR"]);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { success: false, error: auth.error || "Only Admin and HR can update signature" },
        { status: auth.status || 403 }
      );
    }

    const body = await req.json();
    const { signatureDataUrl, signatoryTitle } = body;

    if (!signatureDataUrl || typeof signatureDataUrl !== "string") {
      return NextResponse.json(
        { success: false, error: "signatureDataUrl is required" },
        { status: 400 }
      );
    }

    // Strict allowlist: PNG, JPEG, or WEBP base64 data URL only (blocks SVG XSS and arbitrary files)
    const matches = signatureDataUrl
      .trim()
      .match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!matches) {
      return NextResponse.json(
        { success: false, error: "Only base64 PNG, JPG, or WEBP signature images are allowed (SVG is prohibited)." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(matches[2], "base64");
    if (buffer.length === 0 || buffer.length > MAX_SIGNATURE_BYTES) {
      return NextResponse.json(
        { success: false, error: "Signature image must be under 512 KB." },
        { status: 400 }
      );
    }

    const magicCheck = validateImageMagicBytes(buffer);
    if (!magicCheck.valid || !magicCheck.mime) {
      return NextResponse.json(
        { success: false, error: "Invalid image file content. Upload a genuine PNG, JPG, or WEBP image." },
        { status: 400 }
      );
    }

    const canonicalDataUrl = `data:${magicCheck.mime};base64,${buffer.toString("base64")}`;
    const cleanTitle =
      typeof signatoryTitle === "string" && signatoryTitle.trim()
        ? signatoryTitle.trim().slice(0, 60)
        : "AUTHORIZED SIGN";

    // Store securely in MongoDB only (never write to public/ directory)
    const setting = await HRSettings.findOneAndUpdate(
      { key: "HR_CARD_SETTINGS" },
      {
        signatureDataUrl: canonicalDataUrl,
        signatoryTitle: cleanTitle,
        updatedBy: auth.user.username,
        updatedAt: new Date(),
      },
      { upsert: true, returnDocument: "after" }
    );

    return NextResponse.json({
      success: true,
      message: "Authorized signature updated successfully!",
      setting,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("POST /api/hr/cards/signature", error, "Failed to update signature.") },
      { status: 500 }
    );
  }
}
