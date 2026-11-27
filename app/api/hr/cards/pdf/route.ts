import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { EmployeeCard } from "@/models/EmployeeCard";
import "@/models/Employee";
import { HRSettings } from "@/models/HRSettings";
import { verifyRole } from "@/lib/auth/rbac";
import { escapeHtml, escapeJsString, sanitizeImageUrl, safeServerError } from "@/lib/security";
import fs from "fs";
import path from "path";
import cp from "child_process";
import util from "util";
import os from "os";

const execFileAsync = util.promisify(cp.execFile);

let cachedCardAssets: { logoB64: string; frontBgB64: string; backBgB64: string } | null = null;

async function getCardStaticAssets() {
  if (cachedCardAssets) return cachedCardAssets;
  const [logoBuf, frontBuf, backBuf] = await Promise.all([
    fs.promises.readFile(path.resolve("public/card/logo-trimmed.png")),
    fs.promises.readFile(path.resolve("public/card/front-bg.png")),
    fs.promises.readFile(path.resolve("public/card/back-bg.png")),
  ]);
  cachedCardAssets = {
    logoB64: logoBuf.toString("base64"),
    frontBgB64: frontBuf.toString("base64"),
    backBgB64: backBuf.toString("base64"),
  };
  return cachedCardAssets;
}

export async function GET(req: NextRequest) {
  let tempHtml = "";
  let tempPdf = "";
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "HR", "Warehouse"]);
    if (!auth.authorized) {
      return NextResponse.json(
        { success: false, error: auth.error || "Unauthorized." },
        { status: auth.status || 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const cardUid = searchParams.get("cardUid");

    if (!cardUid) {
      return NextResponse.json(
        { success: false, error: "cardUid parameter is required" },
        { status: 400 }
      );
    }

    const card = await EmployeeCard.findOne({ cardUid }).populate("employee");
    if (!card) {
      return NextResponse.json(
        { success: false, error: "Card not found" },
        { status: 404 }
      );
    }

    const emp = (card as any).employee;
    const empNameRaw = (emp?.name || "STAFF").toUpperCase();
    const empCodeRaw = String(emp?.employeeCode || "EMP-000");
    const designationRaw = (emp?.designation || "STAFF").toUpperCase();
    const safePhotoUrl = sanitizeImageUrl(emp?.photoUrl || "");

    const empName = escapeHtml(empNameRaw);
    const empCode = escapeHtml(empCodeRaw);
    const designation = escapeHtml(designationRaw);
    const safeCardUidHtml = escapeHtml(card.cardUid);
    const safeCardUidJs = escapeJsString(card.cardUid);
    const safeFilenameCode = empCodeRaw.replace(/[^A-Za-z0-9_-]/g, "");
    const safeFilenameUid = String(card.cardUid || "").replace(/[^A-Za-z0-9_-]/g, "");

    const issueDate = card.issueDate ? new Date(card.issueDate) : new Date();
    const issueDateStr = issueDate.toLocaleDateString("en-PK", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    const expiryDate = card.expiryDate
      ? new Date(card.expiryDate)
      : new Date(issueDate.getTime() + 365 * 24 * 60 * 60 * 1000);
    const expiryDateStr = expiryDate.toLocaleDateString("en-PK", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    // Role Color Mapping
    const isRoleAdmin = designation.includes("ADMIN");
    const isRoleManager = designation.includes("MANAGER");
    const roleBandBg = isRoleAdmin
      ? "#7B2FF7"
      : isRoleManager
      ? "#2563EB"
      : "#FFD400";
    const roleTextColor = isRoleAdmin || isRoleManager ? "#ffffff" : "#0a0a0a";

    // Load static card assets from in-memory cache (avoids repeated sync disk reads)
    const { logoB64, frontBgB64, backBgB64 } = await getCardStaticAssets();

    // Fetch dynamic signature from MongoDB HRSettings, fallback to private file (never public/)
    let signDataUrl = "";
    let signatoryTitle = "AUTHORIZED SIGN";
    try {
      const hrSettings = await HRSettings.findOne({ key: "HR_CARD_SETTINGS" }).lean();
      if (hrSettings?.signatureDataUrl) {
        signDataUrl = sanitizeImageUrl(hrSettings.signatureDataUrl);
      }
      if (hrSettings?.signatoryTitle) {
        signatoryTitle = escapeHtml(String(hrSettings.signatoryTitle).toUpperCase());
      }
    } catch (e) {
      console.warn("Could not load dynamic HR signature:", e);
    }

    if (!signDataUrl && fs.existsSync(path.resolve("private/card/admin-signature.png"))) {
      const b64 = (await fs.promises.readFile(path.resolve("private/card/admin-signature.png"))).toString("base64");
      signDataUrl = `data:image/png;base64,${b64}`;
    }

    const printHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>CR80 Production Print</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Rajdhani:wght@600;700;800&family=Inter:wght@400;600;700;900&family=JetBrains+Mono:wght@700;800&display=swap');

    @page {
      size: 85.6mm 54mm;
      margin: 0 !important;
    }

    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      box-sizing: border-box;
    }

    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 85.6mm !important;
      background: transparent !important;
      font-family: 'Inter', sans-serif;
    }

    .no-print {
      display: none !important;
    }

    .cr80-sheet-page {
      width: 85.6mm;
      height: 54mm;
      min-width: 85.6mm;
      min-height: 54mm;
      max-width: 85.6mm;
      max-height: 54mm;
      overflow: hidden;
      position: relative;
      page-break-inside: avoid;
      break-inside: avoid;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-sizing: border-box;
    }

    .cr80-sheet-page:not(:last-of-type) {
      page-break-after: always;
      break-after: page;
    }

    .cr80-sheet-page:last-of-type {
      page-break-after: avoid;
      break-after: avoid;
    }

    .angled-frame-outer {
      clip-path: polygon(0 0, 100% 0, 100% calc(100% - 6mm), calc(100% - 6mm) 100%, 0 100%);
      background: linear-gradient(135deg, #7B2FF7 0%, #00F0FF 45%, #FFD400 100%);
      padding: 0.6mm;
      box-sizing: border-box;
    }
    
    .angled-frame-inner {
      clip-path: polygon(0 0, 100% 0, 100% calc(100% - 5.7mm), calc(100% - 5.7mm) 100%, 0 100%);
      width: 100%;
      height: 100%;
      background: #070a16;
      overflow: hidden;
      position: relative;
    }

    .name-esports {
      font-family: 'Rajdhani', sans-serif;
      text-transform: uppercase;
      font-weight: 800;
      line-height: 0.9;
      letter-spacing: 0.02em;
    }
  </style>
</head>
<body>

  <!-- ===================== PAGE 1: FRONT SIDE (85.6mm x 54mm) ===================== -->
  <div class="cr80-sheet-page" style="background: linear-gradient(135deg, #050814 0%, #0a0f26 50%, #050712 100%);">
    <div class="absolute inset-0 pointer-events-none" style="background: linear-gradient(125deg, transparent 36%, rgba(123, 47, 247, 0.15) 40%, rgba(0, 240, 255, 0.35) 44%, rgba(255, 212, 0, 0.22) 47%, transparent 50%);"></div>
    <div class="absolute right-0 bottom-0 w-[52mm] h-[42mm] pointer-events-none opacity-30 bg-contain bg-no-repeat bg-right-bottom" style="background-image: url('data:image/png;base64,${frontBgB64}');"></div>

    <div class="relative z-10 w-full h-full flex items-center justify-between" style="padding: 3.2mm;">
      <!-- Photo -->
      <div class="angled-frame-outer shrink-0" style="width: 34mm; height: 46.8mm;">
        <div class="angled-frame-inner">
          ${
            safePhotoUrl
              ? `<img src="${escapeHtml(safePhotoUrl)}" alt="${empName}" class="w-full h-full object-cover block" />`
              : `<div class="w-full h-full bg-rose-950/85 border border-rose-500/70 flex flex-col items-center justify-center p-1 text-center">
                  <span class="text-[4.5pt] font-black uppercase text-rose-300 leading-tight">NO PHOTO</span>
                  <span class="text-[3.8pt] font-black uppercase text-rose-400 leading-none mt-0.5">PRINT BLOCKED</span>
                </div>`
          }
        </div>
      </div>

      <!-- Right Column -->
      <div class="flex-1 h-full pl-3.5 flex flex-col justify-between items-start text-left py-0.5">
        <div class="w-full flex justify-end">
          <img src="data:image/png;base64,${logoB64}" alt="PGS Logo" style="width: 24mm; height: 15mm; object-fit: contain; object-position: right top;" class="block filter drop-shadow-md" />
        </div>

        <div class="w-full space-y-1.5 pb-0.5">
          <div class="name-esports text-white text-[17pt] tracking-tight leading-none drop-shadow-lg truncate max-w-[42mm]">
            ${empName}
          </div>
          <div>
            <span class="inline-block px-2.5 py-0.8 rounded-xs text-[6.8pt] font-black uppercase shadow-xs truncate max-w-[42mm]" style="background: ${roleBandBg}; color: ${roleTextColor}; font-family: 'Rajdhani', sans-serif; letter-spacing: 0.08em;">
              ${designation}
            </span>
          </div>
          <div class="flex items-center gap-1 pt-0.5">
            <span class="text-[5pt] font-bold text-slate-400 font-mono">STAFF CODE:</span>
            <span class="font-mono text-[7pt] font-black text-cyan-300 tracking-wider">${empCode}</span>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ===================== PAGE 2: BACK SIDE (85.6mm x 54mm) ===================== -->
  <div class="cr80-sheet-page" style="background: linear-gradient(135deg, #050814 0%, #0a0f26 50%, #050712 100%); padding: 2.8mm;">
    <div class="absolute inset-0 pointer-events-none opacity-25 bg-cover bg-center" style="background-image: url('data:image/png;base64,${backBgB64}');"></div>

    <!-- 1. Center-Top Logo -->
    <div class="relative z-10 w-full flex flex-col items-center justify-center border-b border-purple-500/30 pb-0.5">
      <img src="data:image/png;base64,${logoB64}" alt="PGS Logo" style="width: 20mm; height: 9.5mm; object-fit: contain;" class="block filter drop-shadow-sm" />
      <span class="text-[4.8pt] font-black uppercase tracking-widest text-slate-300 mt-0.5" style="font-family: 'Rajdhani', sans-serif;">
        OFFICIAL IDENTIFICATION & GATE ACCESS CREDENTIAL
      </span>
    </div>

    <!-- 2. Terms -->
    <div class="relative z-10 bg-black/70 border border-white/10 rounded px-2 py-0.8 space-y-0.5 text-[5.4pt] text-slate-200 leading-snug">
      <p>1. Property of <strong>PGS Game Shop</strong>. Scan at gate on entry & exit.</p>
      <p>2. Non-transferable. If found, return to nearest branch or helpline.</p>
    </div>

    <!-- 3. Head Office, Helpline, Web -->
    <div class="relative z-10 rounded bg-slate-950/95 border border-cyan-400/40 px-2 py-0.8 text-[5.2pt]">
      <div class="flex items-center justify-between border-b border-white/10 pb-0.5">
        <span class="text-slate-300"><strong>Head Office:</strong> Karachi, Pakistan</span>
        <span class="text-slate-200">Web: <strong class="text-[#00F0FF] font-bold">www.pgsgameshop.online</strong></span>
      </div>
      <div class="flex items-center justify-between pt-0.5">
        <span class="whitespace-nowrap text-slate-200">Helpline: <strong class="text-cyan-300 font-mono font-black">+92 312 2319157</strong></span>
        <span class="text-slate-400 font-mono text-[4.8pt]">PGS GAME SHOP</span>
      </div>
    </div>

    <!-- 4. Footer: Dates + Sign -->
    <div class="relative z-10 flex items-end justify-between">
      <div class="bg-black/80 border border-white/15 rounded px-2 py-0.8 text-[5.2pt] space-y-0.5">
        <div>Issued: <strong class="font-mono text-cyan-300">${issueDateStr}</strong></div>
        <div>Valid Till: <strong class="font-mono text-emerald-300">${expiryDateStr}</strong></div>
      </div>

      <div class="flex flex-col items-center">
        <div class="bg-white/5 rounded-xs flex items-center justify-center p-0.5" style="width: 15mm; height: 7.2mm; border: 0.3mm solid rgba(255, 255, 255, 0.45); overflow: hidden;">
          ${signDataUrl ? `<img src="${escapeHtml(signDataUrl)}" alt="Admin Sign" style="width: 100%; height: 100%; object-fit: contain;" />` : ''}
        </div>
        <span class="text-[4.5pt] font-black uppercase tracking-wider text-slate-300 mt-0.5">${signatoryTitle}</span>
      </div>
    </div>

    <!-- 5. Barcode Bay -->
    <div class="relative z-10 bg-white rounded flex flex-col items-center justify-center shadow-xs" style="padding: 0.8mm 2.5mm 1mm 2.5mm;">
      <div class="w-full text-center text-[4.2pt] font-mono font-black text-slate-500 leading-none mb-0.5 tracking-wider">
        ┌ GATE ATTENDANCE SCAN ┐
      </div>
      <svg id="back-barcode" class="w-full max-h-[4.5mm] overflow-visible"></svg>
      <div class="font-mono text-[5.5pt] font-black tracking-widest text-slate-950 leading-none mt-0.5">
        ${safeCardUidHtml}
      </div>
    </div>
  </div>

  <script>
    JsBarcode("#back-barcode", ${safeCardUidJs}, {
      format: "CODE128",
      width: 1.4,
      height: 14,
      displayValue: false,
      margin: 0,
      background: "#ffffff",
      lineColor: "#000000"
    });
  </script>
</body>
</html>`;

    // Try generating PDF with headless Edge / Chrome
    const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    tempHtml = path.join(os.tmpdir(), `temp_card_${safeFilenameUid}_${uniqueSuffix}.html`);
    tempPdf = path.join(os.tmpdir(), `temp_card_${safeFilenameUid}_${uniqueSuffix}.pdf`);

    const browserCandidates = [
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/google-chrome",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    ];
    const browserPath = browserCandidates.find((p) => fs.existsSync(p)) || null;

    if (browserPath) {
      await fs.promises.writeFile(tempHtml, printHtml, "utf8");
      try {
        await execFileAsync(
          browserPath,
          [
            "--headless",
            "--disable-gpu",
            "--no-sandbox",
            "--no-pdf-header-footer",
            `--print-to-pdf=${tempPdf}`,
            `file:///${tempHtml.replace(/\\/g, "/")}`,
          ],
          { timeout: 15000 }
        );

        if (fs.existsSync(tempPdf)) {
          const pdfBuffer = await fs.promises.readFile(tempPdf);
          return new NextResponse(pdfBuffer, {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Disposition": `attachment; filename="ID_CARD_${safeFilenameCode}_${safeFilenameUid}.pdf"`,
            },
          });
        }
      } catch (err) {
        console.error("Headless PDF generation fallback:", err);
      }
    }

    // Fallback: If no local chromium binary, return the sanitized printable HTML
    return new NextResponse(printHtml, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/hr/cards/pdf", error, "Failed to generate card PDF.") },
      { status: 500 }
    );
  } finally {
    try {
      if (tempHtml && fs.existsSync(tempHtml)) fs.unlinkSync(tempHtml);
    } catch {}
    try {
      if (tempPdf && fs.existsSync(tempPdf)) fs.unlinkSync(tempPdf);
    } catch {}
  }
}

