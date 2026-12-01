/** "£12.50" in the branch's currency. */
export function formatMoney(amount: string | number, currency: string): string {
  const value = typeof amount === "string" ? Number(amount) : amount;
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(
    Number.isFinite(value) ? value : 0,
  );
}

/** A money amount typed by staff: "12", "12.5", "12.50" → "12.50"; null when invalid. */
export function parseMoney(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(trimmed)) return null;
  return Number(trimmed).toFixed(2);
}
