import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Product } from "@/models/Product";
import { Inventory } from "@/models/Inventory";
import { Location } from "@/models/Location";
import {
  DEFAULT_PRODUCT_CONDITION,
  validateProductCondition,
  buildSkuDraft,
} from "@/lib/productCondition";
import { verifyRole } from "@/lib/auth/rbac";
import { invalidateStorefrontCache } from "@/lib/redis";

// Helper function to generate unique system barcode
async function generateSystemBarcode(): Promise<string> {
  let uniqueBarcode = "";
  let attempts = 0;
  const maxAttempts = 10;
  const prefix = "PGS";

  while (attempts < maxAttempts) {
    // Generate a 9-digit random number string
    const randomNum = Math.floor(100000000 + Math.random() * 900000000).toString();
    uniqueBarcode = `${prefix}-${randomNum}`;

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
    throw new Error("Failed to generate unique barcode. Please try again.");
  }

  return uniqueBarcode;
}

export async function GET(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Owner", "Accountant", "Branch", "Salesman"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);

    const minPrice = searchParams.get("minPrice");
    const maxPrice = searchParams.get("maxPrice");
    const search = searchParams.get("search") || "";
    const category = searchParams.get("category") || "";
    const productGroup = searchParams.get("productGroup") || "";
    const condition = searchParams.get("condition") || "";
    const status = searchParams.get("status") || "all";
    const sortBy = searchParams.get("sortBy") || "createdAt";
    const sortOrder: 1 | -1 = searchParams.get("sortOrder") === "asc" ? 1 : -1;
    const rawPage = parseInt(searchParams.get("page") || "1", 10);
    const rawLimit = parseInt(searchParams.get("limit") || "50", 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, rawLimit) : 50;

    const query: any = { isDeleted: false };

    // Streamlined Search filter (Multi-word across Name, SKU, Barcode, Brand, Model, Condition)
    if (search.trim()) {
      const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tokens = search.trim().split(/\s+/).filter(Boolean);
      const tokenConditions = tokens.map((token) => {
        const tokenRegex = new RegExp(escapeRegex(token), "i");
        return {
          $or: [
            { name: tokenRegex },
            { sku: tokenRegex },
            { barcode: token },
            { barcode: tokenRegex },
            { brand: tokenRegex },
            { modelNumber: tokenRegex },
            { model: tokenRegex },
            { condition: tokenRegex },
          ],
        };
      });
      if (tokenConditions.length === 1) {
        query.$or = tokenConditions[0].$or;
      } else if (tokenConditions.length > 1) {
        query.$and = tokenConditions;
      }
    }

    // Price Range Filter
    if (minPrice || maxPrice) {
      query.sellingPrice = {};
      if (minPrice && !isNaN(Number(minPrice))) {
        query.sellingPrice.$gte = Number(minPrice);
      }
      if (maxPrice && !isNaN(Number(maxPrice))) {
        query.sellingPrice.$lte = Number(maxPrice);
      }
    }

    // Category / Group / Condition / Status Filters
    if (category) query.category = category;
    if (productGroup) query.productGroup = productGroup;
    if (condition) {
      const conditionResult = validateProductCondition(condition);
      if (conditionResult.valid && conditionResult.condition) {
        query.condition = conditionResult.condition;
      }
    }
    if (status === "active") query.active = true;
    if (status === "inactive") query.active = false;

    // Sorting map
    const sortMap: any = {};
    if (sortBy === "name") sortMap.name = sortOrder;
    else if (sortBy === "sellingPrice" || sortBy === "price") sortMap.sellingPrice = sortOrder;
    else if (sortBy === "sku") sortMap.sku = sortOrder;
    else sortMap.createdAt = sortOrder;

    const skip = (page - 1) * limit;

    const [products, total] = await Promise.all([
      Product.find(query)
        .populate("category", "name code")
        .populate("productGroup", "name")
        .sort(sortMap)
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(query),
    ]);

    const { batchCalculateProductWeightedPricing, resolveProductEffectivePricing } = await import("@/lib/pricing");
    const productIds = products.map((p) => p._id.toString());

    // Batch query pricing, active locations, and inventory docs in parallel
    const [batchPricing, allLocations, inventoryDocs] = await Promise.all([
      batchCalculateProductWeightedPricing(productIds),
      Location.find({}).sort({ name: 1 }).select("_id name code type active").lean(),
      productIds.length > 0
        ? Inventory.find({ product: { $in: productIds } }).lean()
        : [],
    ]);

    // Group inventory records by product ID
    const productInventoryMap = new Map<string, Array<any>>();
    for (const inv of inventoryDocs) {
      const pId = inv.product?.toString();
      if (!pId) continue;
      if (!productInventoryMap.has(pId)) {
        productInventoryMap.set(pId, []);
      }
      productInventoryMap.get(pId)!.push(inv);
    }

    const productsWithPricing = products.map((p) => {
      const pStr = p._id.toString();
      const pricing = batchPricing[pStr] || {
        priceConfigured: false,
        avgCostPrice: null,
        avgSellingPrice: null,
        avgMinSellingPrice: null,
        lastInvoiceDate: null,
      };
      const effective = resolveProductEffectivePricing(p as any, pricing);

      const invLines = productInventoryMap.get(pStr) || [];
      const stockByLoc = new Map<string, number>();
      let totalStock = 0;

      for (const inv of invLines) {
        const locId = inv.location ? inv.location.toString() : "";
        const qty = Number(inv.quantity) || 0;
        if (locId) {
          stockByLoc.set(locId, (stockByLoc.get(locId) || 0) + qty);
        }
        totalStock += qty;
      }

      // Filter active locations, plus any inactive location that holds non-zero stock
      const stockBreakdown = allLocations
        .filter((loc: any) => loc.active || (stockByLoc.get(loc._id.toString()) || 0) > 0)
        .map((loc: any) => {
          const locId = loc._id.toString();
          const qty = stockByLoc.get(locId) || 0;
          return {
            locationId: locId,
            locationName: loc.name + (loc.active ? "" : " (Inactive)"),
            locationCode: loc.code,
            locationType: loc.type,
            quantity: qty,
          };
        });

      return {
        ...p,
        color: (p as any).color || "Unspecified",
        brand: (p as any).brand || "",
        modelNumber: (p as any).modelNumber || (p as any).model || "",
        priceConfigured: pricing.priceConfigured,
        costPrice: effective.costPrice,
        sellingPrice: effective.sellingPrice,
        minSellingPrice: effective.minSellingPrice,
        pricingSource: effective.source,
        weightedPricing: pricing,
        totalStock,
        stockBreakdown,
      };
    });

    return NextResponse.json({
      success: true,
      data: productsWithPricing,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to fetch products" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await dbConnect();
    const auth = await verifyRole(["Admin", "Warehouse", "Owner", "Accountant"]);
    if (!auth.authorized) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = await req.json();

    // Field Validations
    if (!body.name || !body.name.trim()) {
      return NextResponse.json(
        { success: false, error: "Product Name cannot be empty." },
        { status: 400 }
      );
    }

    const conditionResult = validateProductCondition(
      body.condition ?? DEFAULT_PRODUCT_CONDITION
    );
    if (!conditionResult.valid || !conditionResult.condition) {
      return NextResponse.json(
        { success: false, error: conditionResult.error },
        { status: 400 }
      );
    }

    const nameVal = body.name.trim();
    const brandVal = (body.brand || "").trim();
    const modelVal = (body.modelNumber || body.model || "").trim();
    const colorVal = (body.color || "").trim() || "Unspecified";

    // Duplicate Prevention Check:
    // Case 1 (Model Number provided): Name + Model Number + Color + Condition
    // Case 2 (Model Number blank): Name + Color + Condition
    const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const duplicateQuery: any = {
      isDeleted: false,
      name: new RegExp(`^${escapeRegex(nameVal)}$`, "i"),
      color: new RegExp(`^${escapeRegex(colorVal)}$`, "i"),
      condition: conditionResult.condition,
    };

    if (modelVal) {
      duplicateQuery.$or = [
        { modelNumber: new RegExp(`^${escapeRegex(modelVal)}$`, "i") },
        { model: new RegExp(`^${escapeRegex(modelVal)}$`, "i") },
      ];
    } else {
      duplicateQuery.$or = [
        { modelNumber: "" },
        { modelNumber: null },
        { modelNumber: { $exists: false } },
        { model: "" },
        { model: null },
        { model: { $exists: false } },
      ];
    }

    const existingVariant = await Product.findOne(duplicateQuery);
    if (existingVariant) {
      return NextResponse.json(
        { success: false, error: "This product variant already exists." },
        { status: 400 }
      );
    }

    // Auto-generate SKU from name and condition
    const cleanSku = buildSkuDraft(body.name.trim(), conditionResult.condition);

    // Validate SKU uniqueness
    const existingSku = await Product.findOne({ sku: cleanSku, isDeleted: false });
    if (existingSku) {
      return NextResponse.json(
        { success: false, error: `A product with SKU "${cleanSku}" already exists. Please modify the product name or condition.` },
        { status: 400 }
      );
    }

    // Always generate system barcode (no manual input allowed)
    const cleanBarcode = await generateSystemBarcode();

    // Validate Barcode uniqueness
    const existingBarcode = await Product.findOne({ barcode: cleanBarcode, isDeleted: false });
    if (existingBarcode) {
      return NextResponse.json(
        { success: false, error: `A product with Barcode "${cleanBarcode}" already exists.` },
        { status: 400 }
      );
    }

    // Price Validations
    const costPrice = Number(body.costPrice);
    const sellingPrice = Number(body.sellingPrice);
    const minSellingPrice = Number(body.minSellingPrice);

    if (isNaN(costPrice) || costPrice < 0) {
      return NextResponse.json(
        { success: false, error: "Cost Price must be a valid number >= 0." },
        { status: 400 }
      );
    }

    if (isNaN(sellingPrice) || sellingPrice < 0) {
      return NextResponse.json(
        { success: false, error: "Selling Price must be a valid number >= 0." },
        { status: 400 }
      );
    }

    if (isNaN(minSellingPrice) || minSellingPrice < 0) {
      return NextResponse.json(
        { success: false, error: "Minimum Selling Price must be a valid number >= 0." },
        { status: 400 }
      );
    }

    if (minSellingPrice > sellingPrice) {
      return NextResponse.json(
        {
          success: false,
          error: "Minimum Selling Price cannot be greater than Selling Price.",
        },
        { status: 400 }
      );
    }

    // Resolve Relationships (Category, ProductGroup)
    let categoryId = body.category || null;
    let productGroupId = body.productGroup || null;

    const product = await Product.create({
      name: body.name.trim(),
      category: categoryId || null,
      productGroup: productGroupId || null,
      brand: brandVal,
      modelNumber: modelVal,
      model: modelVal,
      color: colorVal,
      condition: conditionResult.condition,
      sku: cleanSku,
      barcode: cleanBarcode,
      serialTracking: body.serialTracking !== undefined ? Boolean(body.serialTracking) : false,
      costPrice,
      sellingPrice,
      minSellingPrice,
      images: Array.isArray(body.images) ? body.images : [],
      description: body.description ? body.description.trim() : null,
      active: body.active !== undefined ? Boolean(body.active) : true,
    });

    const populatedProduct = await Product.findById(product._id)
      .populate("category", "name code")
      .populate("productGroup", "name");

    invalidateStorefrontCache().catch(() => {});

    return NextResponse.json({ success: true, data: populatedProduct }, { status: 201 });
  } catch (error: any) {
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0] || "Field";
      return NextResponse.json(
        { success: false, error: `Duplicate value error on field: ${field}.` },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { success: false, error: error.message || "Failed to create product" },
      { status: 500 }
    );
  }
}
