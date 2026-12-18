import type { ButtonHTMLAttributes, ReactNode } from "react";

import { Spinner } from "@/components/ui/Spinner";
import type { Permission } from "@/config/permissions";
import { useAllowed } from "@/providers/access-context";
import { cn } from "@/utils/cn";

type Variant = "primary" | "secondary" | "ghost";
type Size = "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-brand-900 text-white hover:bg-brand-700 disabled:bg-brand-900/60",
  secondary:
    "border border-line bg-surface text-ink-soft hover:border-line-strong hover:bg-surface-muted",
  ghost: "text-ink-soft hover:bg-canvas",
};

const sizes: Record<Size, string> = {
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-5 text-[0.95rem]",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  /** Hide the button from people without this permission at the active branch. */
  allow?: Permission;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  className,
  children,
  disabled,
  type = "button",
  allow,
  ...rest
}: ButtonProps) {
  const allowed = useAllowed(allow);
  if (!allowed) return null;
  return (
    <button
      type={type}
      disabled={Boolean(disabled) || loading}
      aria-busy={loading || undefined}
      className={cn(
        "rounded-control inline-flex items-center justify-center gap-2 font-semibold transition-colors disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
}
