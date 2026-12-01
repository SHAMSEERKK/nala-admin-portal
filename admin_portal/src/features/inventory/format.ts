/**
 * Display helpers for inventory: quantities, money in the branch currency, dates, units,
 * reasons and status styles. Decimals arrive from the API as strings.
 */
import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  PackageX,
  Recycle,
  type LucideIcon,
} from "lucide-react";

import type {
  AdjustmentReason,
  BatchStatus,
  StockStatus,
  StocktakeShift,
  Unit,
  UsageReason,
  WasteReason,
} from "@/features/inventory/types";

export const UNIT_OPTIONS: { value: Unit; label: string }[] = [
  { value: "kg", label: "Kilograms (kg)" },
  { value: "g", label: "Grams (g)" },
  { value: "l", label: "Litres (L)" },
  { value: "ml", label: "Millilitres (ml)" },
  { value: "pcs", label: "Pieces (pcs)" },
  { value: "dozen", label: "Dozen" },
  { value: "pack", label: "Packs" },
  { value: "box", label: "Boxes" },
  { value: "bottle", label: "Bottles" },
  { value: "can", label: "Cans" },
  { value: "bag", label: "Bags" },
  { value: "bunch", label: "Bunches" },
];

const UNIT_SHORT: Record<Unit, string> = {
  kg: "kg",
  g: "g",
  l: "L",
  ml: "ml",
  pcs: "pcs",
  dozen: "dozen",
  pack: "pack",
  box: "box",
  bottle: "bottle",
  can: "can",
  bag: "bag",
  bunch: "bunch",
};

export function unitShort(unit: Unit): string {
  return UNIT_SHORT[unit];
}

export function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** "10.500" -> "10.5 kg"; up to 3 decimals, no trailing zeros. */
export function formatQty(value: string | number | null | undefined, unit?: Unit): string {
  const text = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(toNumber(value));
  return unit ? `${text} ${unitShort(unit)}` : text;
}

export function formatMoney(value: string | number | null | undefined, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(toNumber(value));
}

/** Unit prices can have 4 decimals (e.g. £0.3333 per g); show at least 2. */
export function formatUnitCost(value: string | number | null | undefined, currency: string) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(toNumber(value));
}

/** "2026-12-04" -> "4 Dec 2026" (calendar date, no time zone shift). */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const [y, m, d] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)));
}

/** Whole or decimal number with at most `places` decimals (no sign). */
export function isDecimal(value: string, places = 3): boolean {
  return new RegExp(`^\\d+(\\.\\d{1,${String(places)}})?$`).test(value.trim());
}

export function expiryText(daysToExpiry: number | null): string {
  if (daysToExpiry === null) return "No expiry";
  if (daysToExpiry < 0) return `Expired ${String(-daysToExpiry)}d ago`;
  if (daysToExpiry === 0) return "Expired today";
  if (daysToExpiry === 1) return "Expires tomorrow";
  return `Expires in ${String(daysToExpiry)} days`;
}

// --- reasons ---------------------------------------------------------------------------

export const WASTE_REASONS: { value: WasteReason; label: string }[] = [
  { value: "expired", label: "Expired" },
  { value: "spoiled", label: "Spoiled" },
  { value: "overcooked", label: "Overcooked" },
  { value: "dropped", label: "Dropped" },
  { value: "damaged", label: "Damaged" },
  { value: "other", label: "Other" },
];

/** "Used, not logged" is set by the system (stocktakes, expiry reviews) only. */
export const USAGE_REASONS: { value: Exclude<UsageReason, "unrecorded">; label: string }[] = [
  { value: "kitchen", label: "Kitchen production" },
  { value: "staff_meal", label: "Staff meal" },
  { value: "complimentary", label: "Complimentary" },
  { value: "other", label: "Other" },
];

export const ADJUST_REASONS: {
  value: Exclude<AdjustmentReason, "stocktake_gain">;
  label: string;
}[] = [
  { value: "count_correction", label: "Count correction" },
  { value: "data_entry_error", label: "Data entry error" },
  { value: "found", label: "Stock found" },
  { value: "missing", label: "Stock missing" },
  { value: "other", label: "Other" },
];

export const SHIFT_LABEL: Record<StocktakeShift, string> = {
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
  closing: "Closing",
};

export const SOURCE_LABEL = {
  manual: "Manual",
  expired: "Expired automatically",
  expiry_review: "Expiry correction",
  stocktake: "Stocktake",
} as const;

// --- status styles ---------------------------------------------------------------------

interface Style {
  label: string;
  icon: LucideIcon;
  badge: string;
}

/** Status colours are always paired with an icon and a label (never colour alone). */
export const STOCK_STATUS_STYLE: Record<StockStatus, Style> = {
  in_stock: {
    label: "In stock",
    icon: CircleCheck,
    badge: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  },
  low_stock: {
    label: "Low stock",
    icon: CircleAlert,
    badge: "bg-amber-50 text-amber-800 ring-amber-600/25",
  },
  out_of_stock: {
    label: "Out of stock",
    icon: PackageX,
    badge: "bg-red-50 text-red-800 ring-red-600/20",
  },
  not_stocked: {
    label: "Not stocked here",
    icon: CircleDashed,
    badge: "bg-slate-50 text-slate-600 ring-slate-500/20",
  },
};

export const BATCH_STATUS_STYLE: Record<BatchStatus, Style> = {
  active: {
    label: "Active",
    icon: CircleCheck,
    badge: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  },
  depleted: {
    label: "Used up",
    icon: CircleSlash,
    badge: "bg-slate-100 text-slate-700 ring-slate-500/20",
  },
  wasted: { label: "Waste", icon: Recycle, badge: "bg-red-50 text-red-800 ring-red-600/20" },
  voided: { label: "Voided", icon: Ban, badge: "bg-slate-50 text-slate-500 ring-slate-400/20" },
};
