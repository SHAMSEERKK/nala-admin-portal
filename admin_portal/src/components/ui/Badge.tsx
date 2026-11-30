import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

type Tone = "neutral" | "success" | "warning" | "info" | "gold";

const tones: Record<Tone, string> = {
  neutral: "bg-canvas text-ink-soft",
  success: "bg-success-50 text-success-700",
  warning: "bg-warning-50 text-warning-700",
  info: "bg-info-50 text-info-700",
  gold: "bg-gold-100 text-[#59451e]",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-bold",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}
