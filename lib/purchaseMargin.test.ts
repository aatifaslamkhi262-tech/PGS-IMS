import { describe, it, expect } from "vitest";
import {
  calculateInvoiceMinMargin,
  calculateLineMinMargin,
  formatMarginPercent,
  getMarginToneClass,
} from "./purchaseMargin";

describe("purchaseMargin", () => {
  it("calculates single line margin percentage using product, quantity, unitCost, and minSellingPrice", () => {
    const res = calculateLineMinMargin({
      product: "prod-1",
      quantity: 3,
      unitCost: 800,
      minSellingPrice: 1000,
    });

    expect(res.totalCost).toBe(2400);
    expect(res.totalMinSelling).toBe(3000);
    expect(res.totalProfit).toBe(600);
    expect(res.marginPercent).toBeCloseTo(20, 5);
  });

  it("handles negative margin when minSellingPrice is below unitCost", () => {
    const res = calculateLineMinMargin({
      product: "prod-loss",
      quantity: 2,
      unitCost: 1000,
      minSellingPrice: 800,
    });

    expect(res.totalProfit).toBe(-400);
    expect(res.marginPercent).toBeCloseTo(-25, 5);
    expect(getMarginToneClass(res.marginPercent)).toBe("text-rose-400");
  });

  it("returns null marginPercent when quantity or minSellingPrice is zero", () => {
    expect(
      calculateLineMinMargin({
        product: "prod-0",
        quantity: 2,
        unitCost: 500,
        minSellingPrice: 0,
      }).marginPercent
    ).toBeNull();

    expect(
      calculateLineMinMargin({
        product: "prod-0",
        quantity: 0,
        unitCost: 500,
        minSellingPrice: 1000,
      }).marginPercent
    ).toBeNull();
  });

  it("calculates quantity-weighted invoice margin across multiple products", () => {
    // Product A: qty 10, cost 100, minSelling 200 -> cost 1000, minSell 2000 (50% margin)
    // Product B: qty 1, cost 9000, minSelling 10000 -> cost 9000, minSell 10000 (10% margin)
    // Combined: cost 10000, minSell 12000 -> profit 2000 -> 2000 / 12000 = 16.6667%
    const res = calculateInvoiceMinMargin([
      { product: "prod-a", quantity: 10, unitCost: 100, minSellingPrice: 200 },
      { product: "prod-b", quantity: 1, unitCost: 9000, minSellingPrice: 10000 },
    ]);

    expect(res.totalCost).toBe(10000);
    expect(res.totalMinSelling).toBe(12000);
    expect(res.totalProfit).toBe(2000);
    expect(res.marginPercent).toBeCloseTo(16.6667, 3);
  });

  it("ignores empty-product or zero-quantity lines and handles empty invoice", () => {
    expect(calculateInvoiceMinMargin([]).marginPercent).toBeNull();

    const res = calculateInvoiceMinMargin([
      { product: "", quantity: 5, unitCost: 100, minSellingPrice: 200 },
      { product: "prod-a", quantity: 0, unitCost: 100, minSellingPrice: 200 },
      { product: "prod-b", quantity: 2, unitCost: 750, minSellingPrice: 1000 },
    ]);

    expect(res.totalCost).toBe(1500);
    expect(res.totalMinSelling).toBe(2000);
    expect(res.marginPercent).toBeCloseTo(25, 5);
  });

  it("formats and styles margin percentages cleanly", () => {
    expect(formatMarginPercent(null)).toBe("—");
    expect(formatMarginPercent(16.6667)).toBe("16.7%");
    expect(getMarginToneClass(null)).toBe("text-slate-500");
    expect(getMarginToneClass(5)).toBe("text-amber-400");
    expect(getMarginToneClass(10)).toBe("text-emerald-400");
  });
});
