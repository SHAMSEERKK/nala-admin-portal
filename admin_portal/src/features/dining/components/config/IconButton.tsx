import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "@/utils/cn";

/** Square icon-only button; `label` becomes the accessible name and tooltip. */
export function IconButton({
  label,
  children,
  tone = "default",
  className,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  label: string;
  children: ReactNode;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "focus-visible:ring-brand-700/30 grid size-9 place-items-center rounded-lg outline-none focus-visible:ring-4 disabled:opacity-40",
        tone === "danger"
          ? "text-danger-700 hover:bg-danger-50"
          : "text-muted hover:bg-canvas hover:text-ink",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
