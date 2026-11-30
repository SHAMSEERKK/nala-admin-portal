import type { Slot } from "@/features/dining/types";

/** "13:30-14:30", plus rule and why it can't be chosen. */
export function slotOptionLabel(s: Slot, allowFull = false): string {
  const rule = s.rule_name ? ` · ${s.rule_name}` : "";
  if (s.available) return `${s.label}${rule}`;
  const why = s.reason_text || "Unavailable";
  return `${s.label} — ${why}${allowFull && s.state === "full" ? " (override)" : ""}`;
}
