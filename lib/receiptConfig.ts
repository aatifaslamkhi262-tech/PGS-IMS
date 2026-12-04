/**
 * Central Store Contact & Branding Configuration for ALL Thermal Prints
 * (Sale, Advance Booking, CD Rental/Swap, Returns, Trade-In, Repair, Purchase, Buyback, Purchase Return, Staff Handover)
 *
 * Edit values below anytime — all 5 thermal print templates update automatically.
 */

export interface ReceiptContactInfo {
  brandName: string;
  address: string;
  phone: string;
  website: string;
}

export const RECEIPT_COMPANY_INFO: ReceiptContactInfo = {
  brandName: "PGS GAME SHOP",
  address:
    "Shop G-17, Grace Shopping Mall, Opposite Bhayani Heights, Near Maskan Chowrangi, Karachi",
  phone: "+92 312 2319157",
  website: "www.pgsgameshop.online",
};

/**
 * Optional per-branch overrides (key = lowercase location name, e.g. "g-14", "g-19").
 * Leave empty to use the central company phone & address across all branches.
 */
export const BRANCH_RECEIPT_OVERRIDES: Record<
  string,
  Partial<ReceiptContactInfo>
> = {
  // Example:
  // "g-14": {
  //   address: "Shop G-14, Grace Shopping Mall, Opposite Bhayani Heights, Near Maskan Chowrangi, Karachi",
  //   phone: "+92 312 2319157",
  // },
};

export function getReceiptContactInfo(locationName?: string): ReceiptContactInfo {
  if (!locationName) return RECEIPT_COMPANY_INFO;
  const key = locationName.trim().toLowerCase();
  const override = BRANCH_RECEIPT_OVERRIDES[key];
  if (!override) return RECEIPT_COMPANY_INFO;
  return {
    ...RECEIPT_COMPANY_INFO,
    ...override,
  };
}
