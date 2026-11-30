import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-8 text-center", className)}>
      <span className="bg-brand-50 text-brand-700 mb-3 grid size-11 place-items-center rounded-xl">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <p className="text-ink text-sm font-semibold">{title}</p>
      <p className="text-muted mt-1 max-w-xs text-xs leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
