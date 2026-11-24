import { NextRequest, NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Product } from "@/models/Product";
import { Location } from "@/models/Location";
import "@/models/Category"; // Ensure Category model is registered for populate
import mongoose from "mongoose";
import { buildSafeRegex, clampPagination, safeServerError } from "@/lib/security";

export async function GET(req: NextRequest) {
  try {
    await dbConnect();

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || "";
    const category = searchParams.get("category") || "";
    const brand = searchParams.get("brand") || "";
    const condition = searchParams.get("condition") || "";
    const inStockOnly = searchParams.get("inStockOnly") === "true";
    const { page, limit, skip } = clampPagination(
      searchParams.get("page"),
      searchParams.get("limit"),
      24,
      100
    );

    // 1. Identify Central Warehouse Location
    let warehouseLocation = await Location.findOne({ type: "Warehouse", active: true }).lean();
    if (!warehouseLocation) {
      warehouseLocation = await Location.findOne({ active: true }).lean();
    }

    // 2. Build Base Match Query
    const matchQuery: any = {
      isDeleted: { $ne: true },
      active: { $ne: false },
    };

    if (search.trim()) {
      const term = search.trim();
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const searchRegex = new RegExp(escaped, "i");
      matchQuery.$or = [
        { sku: term.toUpperCase() },
        { barcode: term },
        { name: searchRegex },
        { sku: searchRegex },
        { barcode: searchRegex },
        { brand: searchRegex },
        { model: searchRegex },
      ];
    }

    if (category) {
      matchQuery.category = mongoose.Types.ObjectId.isValid(category)
        ? new mongoose.Types.ObjectId(category)
        : category;
    }

    if (brand) {
      matchQuery.brand = buildSafeRegex(brand);
    }

    if (condition) {
      matchQuery.condition = condition;
    }

    // 3. Early Filter for inStockOnly to avoid running massive $lookup across out-of-stock items
    const warehouseLocationId = warehouseLocation ? warehouseLocation._id : null;
    if (inStockOnly && warehouseLocationId) {
      const { Inventory } = await import("@/models/Inventory");
      const invFilter: any = {
        location: warehouseLocationId,
        quantity: { $gt: 0 },
      };
      if (condition) {
        invFilter.condition = condition;
      }
      const inStockProductIds = await Inventory.distinct("product", invFilter);
      matchQuery._id = { $in: inStockProductIds };
    }

    // 4. Build Aggregation Pipeline
    const pipeline: any[] = [{ $match: matchQuery }];

    if (warehouseLocationId) {
      const invMatch: any[] = [
        { $eq: ["$product", "$$productId"] },
        { $eq: ["$location", warehouseLocationId] },
      ];
      if (condition) {
        invMatch.push({ $eq: ["$condition", condition] });
      }

      pipeline.push({
        $lookup: {
          from: "inventories",
          let: { productId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $and: invMatch },
              },
            },
            {
              $project: {
                availableQty: {
                  $max: [
                    0,
                    {
                      $subtract: [
                        { $ifNull: ["$quantity", 0] },
                        { $ifNull: ["$reservedQuantity", 0] },
                      ],
                    },
                  ],
                },
              },
            },
            {
              $group: {
                _id: null,
                totalStock: { $sum: "$availableQty" },
              },
            },
          ],
          as: "invData",
        },
      });

      pipeline.push({
        $addFields: {
          warehouseStock: {
            $ifNull: [{ $arrayElemAt: ["$invData.totalStock", 0] }, 0],
          },
          inStock: {
            $gt: [{ $ifNull: [{ $arrayElemAt: ["$invData.totalStock", 0] }, 0] }, 0],
          },
        },
      });
    } else {
      pipeline.push({
        $addFields: {
          warehouseStock: 0,
          inStock: false,
        },
      });
    }

    if (inStockOnly) {
      pipeline.push({
        $match: { inStock: true },
      });
    }

    // 4. Facet Stage: Primary sort by stock status (inStock: true first), then latest created date BEFORE pagination
    pipeline.push({
      $facet: {
        metadata: [{ $count: "total" }],
        data: [
          { $sort: { inStock: -1, createdAt: -1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $lookup: {
              from: "categories",
              localField: "category",
              foreignField: "_id",
              as: "categoryDoc",
            },
          },
          {
            $unwind: { path: "$categoryDoc", preserveNullAndEmptyArrays: true },
          },
        ],
      },
    });

    const aggregateResult = await Product.aggregate(pipeline);
    const resultFacet = aggregateResult[0] || { metadata: [], data: [] };
    const total = resultFacet.metadata[0] ? resultFacet.metadata[0].total : 0;
    const products = resultFacet.data || [];

    // 5. Calculate Effective Dynamic Prices via Central Pricing Engine
    const { batchCalculateProductWeightedPricing, resolveProductEffectivePricing } = await import("@/lib/pricing");
    const productIds = products.map((p: any) => p._id.toString());
    const batchPricing = await batchCalculateProductWeightedPricing(productIds);

    const formattedProducts = products.map((p: any) => {
      const pStr = p._id.toString();
      const pricing = batchPricing[pStr] || {
        priceConfigured: false,
        avgCostPrice: null,
        avgSellingPrice: null,
        avgMinSellingPrice: null,
        lastInvoiceDate: null,
      };
      const effective = resolveProductEffectivePricing(p as any, pricing);

      const categoryObj = p.categoryDoc
        ? { _id: p.categoryDoc._id, name: p.categoryDoc.name, slug: p.categoryDoc.slug }
        : p.category;

      // Filter out dummy placeholder prices (e.g., sellingPrice <= 100) to safety-guard against Rs 1 placeholders
      const finalSellingPrice = effective.sellingPrice > 100 ? effective.sellingPrice : 0;
      const finalMinSellingPrice = effective.minSellingPrice > 100 ? effective.minSellingPrice : 0;

      return {
        _id: p._id,
        name: p.name,
        sku: p.sku,
        barcode: p.barcode,
        category: categoryObj,
        brand: p.brand || "",
        model: p.model || "",
        color: p.color || "Unspecified",
        condition: p.condition || "New",
        sellingPrice: finalSellingPrice,
        minSellingPrice: finalMinSellingPrice,
        originalPrice: p.sellingPrice && p.sellingPrice > finalSellingPrice ? p.sellingPrice : finalSellingPrice,
        priceConfigured: Boolean(pricing.priceConfigured && finalSellingPrice > 0),
        images: p.images || [],
        description: p.description || "",
        serialTracking: Boolean(p.serialTracking),
        warehouseStock: p.warehouseStock || 0,
        inStock: Boolean(p.inStock),
      };
    });

    return NextResponse.json(
      {
        success: true,
        data: formattedProducts,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      },
      {
        headers: {
          "Cache-Control": "public, max-age=60, s-maxage=120, stale-while-revalidate=300",
          "CDN-Cache-Control": "public, s-maxage=120, stale-while-revalidate=300",
          "Vercel-CDN-Cache-Control": "public, s-maxage=120, stale-while-revalidate=300",
        },
      }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: safeServerError("GET /api/public/products", error, "Failed to fetch public products.") },
      { status: 500 }
    );
  }
}
