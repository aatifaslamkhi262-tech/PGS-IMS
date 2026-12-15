export interface PurchaseMarginLineInput {
  product?: string;
  quantity: number;
  unitCost: number;
  minSellingPrice: number;
}

export interface PurchaseMarginSummary {
  totalCost: number;
  totalMinSelling: number;
  totalProfit: number;
  marginPercent: number | null;
}

function normalizeLineMetrics(line: PurchaseMarginLineInput) {
  if (line.product !== undefined && !String(line.product).trim()) {
    return { qty: 0, cost: 0, minSell: 0 };
  }
  const qty = Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 0;
  const cost = Number.isFinite(line.unitCost) && line.unitCost >= 0 ? line.unitCost : 0;
  const minSell =
    Number.isFinite(line.minSellingPrice) && line.minSellingPrice >= 0 ? line.minSellingPrice : 0;

  return { qty, cost, minSell };
}

/**
 * Calculates profit margin percentage for a single purchase invoice line using only
 * product, quantity, unitCost, and minSellingPrice:
 * ((quantity * minSellingPrice) - (quantity * unitCost)) / (quantity * minSellingPrice) * 100
 */
export function calculateLineMinMargin(line: PurchaseMarginLineInput): PurchaseMarginSummary {
  const { qty, cost, minSell } = normalizeLineMetrics(line);
  const totalCost = qty * cost;
  const totalMinSelling = qty * minSell;
  const totalProfit = totalMinSelling - totalCost;
  const marginPercent =
    qty > 0 && totalMinSelling > 0 ? (totalProfit / totalMinSelling) * 100 : null;

  return {
    totalCost,
    totalMinSelling,
    totalProfit,
    marginPercent,
  };
}

/**
 * Calculates quantity-weighted profit margin percentage across the entire purchase invoice
 * using only product lines' quantity, unitCost, and minSellingPrice.
 */
export function calculateInvoiceMinMargin(
  lines: PurchaseMarginLineInput[]
): PurchaseMarginSummary {
  let totalCost = 0;
  let totalMinSelling = 0;

  for (const line of lines) {
    const { qty, cost, minSell } = normalizeLineMetrics(line);
    if (qty <= 0) continue;
    totalCost += qty * cost;
    totalMinSelling += qty * minSell;
  }

  const totalProfit = totalMinSelling - totalCost;
  const marginPercent = totalMinSelling > 0 ? (totalProfit / totalMinSelling) * 100 : null;

  return {
    totalCost,
    totalMinSelling,
    totalProfit,
    marginPercent,
  };
}

export function formatMarginPercent(marginPercent: number | null): string {
  if (marginPercent === null || !Number.isFinite(marginPercent)) {
    return "—";
  }
  return `${marginPercent.toFixed(1)}%`;
}

export function getMarginToneClass(marginPercent: number | null): string {
  if (marginPercent === null || !Number.isFinite(marginPercent)) {
    return "text-slate-500";
  }
  if (marginPercent < 0) {
    return "text-rose-400";
  }
  if (marginPercent < 10) {
    return "text-amber-400";
  }
  return "text-emerald-400";
}
