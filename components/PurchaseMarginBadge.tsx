"use client";

import React, { useState } from "react";
import {
  PurchaseMarginSummary,
  formatMarginPercent,
  getMarginToneClass,
} from "@/lib/purchaseMargin";

interface PurchaseMarginBadgeProps {
  summary: PurchaseMarginSummary;
  label?: string;
  className?: string;
}

interface TooltipCoords {
  top: number;
  right: number;
  placeBelow: boolean;
}

function formatSignedPkr(value: number): string {
  const absFormatted = Math.abs(Math.round(value)).toLocaleString("en-PK");
  if (value > 0) return `+Rs. ${absFormatted}`;
  if (value < 0) return `-Rs. ${absFormatted}`;
  return "Rs. 0";
}

export function PurchaseMarginBadge({
  summary,
  label = "Min Profit",
  className = "",
}: PurchaseMarginBadgeProps) {
  const [coords, setCoords] = useState<TooltipCoords | null>(null);

  const openTooltip = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const placeBelow = rect.top < 120;
    setCoords({
      top: placeBelow ? rect.bottom + 8 : rect.top - 8,
      right: Math.max(8, window.innerWidth - rect.right),
      placeBelow,
    });
  };

  const closeTooltip = () => setCoords(null);

  const profitTone =
    summary.totalProfit > 0
      ? "text-emerald-400"
      : summary.totalProfit < 0
      ? "text-rose-400"
      : "text-amber-400";

  return (
    <span
      tabIndex={0}
      onMouseEnter={(e) => openTooltip(e.currentTarget)}
      onMouseLeave={closeTooltip}
      onFocus={(e) => openTooltip(e.currentTarget)}
      onBlur={closeTooltip}
      aria-label={
        summary.marginPercent !== null
          ? `${formatMarginPercent(summary.marginPercent)} (${label}: ${formatSignedPkr(
              summary.totalProfit
            )})`
          : "Enter Min Selling > 0 to calculate profit"
      }
      className={`inline-block font-bold font-mono cursor-help underline decoration-dotted decoration-slate-600 underline-offset-4 focus:outline-none ${getMarginToneClass(
        summary.marginPercent
      )} ${className}`}
    >
      {formatMarginPercent(summary.marginPercent)}

      {coords && (
        <span
          role="tooltip"
          style={{
            top: coords.top,
            right: coords.right,
            transform: coords.placeBelow ? "translateY(0)" : "translateY(-100%)",
          }}
          className="fixed z-50 pointer-events-none w-52 rounded-xl border border-slate-700 bg-slate-950/95 px-3 py-2.5 text-left shadow-2xl shadow-black/60 backdrop-blur-sm"
        >
          {summary.marginPercent !== null ? (
            <span className="block space-y-1.5 font-sans">
              <span className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {label}
                </span>
                <span className={`text-xs font-extrabold font-mono ${profitTone}`}>
                  {formatSignedPkr(summary.totalProfit)}
                </span>
              </span>
              <span className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Min Sell (Qty × Min):</span>
                <span className="font-mono font-semibold text-slate-200">
                  Rs. {Math.round(summary.totalMinSelling).toLocaleString("en-PK")}
                </span>
              </span>
              <span className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Cost (Qty × Rate):</span>
                <span className="font-mono font-semibold text-slate-200">
                  Rs. {Math.round(summary.totalCost).toLocaleString("en-PK")}
                </span>
              </span>
            </span>
          ) : (
            <span className="block space-y-1 font-sans">
              <span className="block text-[10px] font-semibold text-slate-300">
                Enter Min Selling &gt; 0 to calculate profit
              </span>
              {summary.totalCost > 0 && (
                <span className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Cost:</span>
                  <span className="font-mono font-semibold text-slate-200">
                    Rs. {Math.round(summary.totalCost).toLocaleString("en-PK")}
                  </span>
                </span>
              )}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
