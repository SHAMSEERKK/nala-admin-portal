import { ChevronLeft, ChevronRight, CircleAlert, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/utils/cn";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("bg-line animate-pulse rounded-md", className)} />;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="border-danger-600/25 bg-danger-50 text-danger-700 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm"
    >
      <CircleAlert className="size-4 shrink-0" aria-hidden="true" />
      <p className="flex-1">{message}</p>
      {onRetry && (
        <Button
          variant="secondary"
          icon={<RefreshCw className="size-4" aria-hidden="true" />}
          onClick={onRetry}
        >
          Retry
        </Button>
      )}
    </div>
  );
}

export interface TabOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="bg-canvas border-line inline-flex rounded-xl border p-1"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => {
            onChange(o.value);
          }}
          className={cn(
            "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[0.8rem] font-semibold transition-colors",
            value === o.value ? "bg-surface text-brand-900 shadow-sm" : "text-muted hover:text-ink",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Pagination({
  page,
  count,
  pageSize,
  onPage,
}: {
  page: number;
  count: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const from = count === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(count, page * pageSize);
  return (
    <nav
      aria-label="Pagination"
      className="text-muted flex items-center justify-between gap-3 px-4 py-3 text-xs"
    >
      <span>
        Showing {from}–{to} of {count}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => {
            onPage(page - 1);
          }}
          className="hover:bg-canvas grid size-8 place-items-center rounded-lg disabled:opacity-40"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <span className="text-ink px-2 font-semibold">
          {page} / {pages}
        </span>
        <button
          type="button"
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => {
            onPage(page + 1);
          }}
          className="hover:bg-canvas grid size-8 place-items-center rounded-lg disabled:opacity-40"
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
  tone?: "neutral" | "success" | "info" | "violet" | "warning" | "danger" | "muted";
}) {
  const toneClass = {
    neutral: "bg-brand-50 text-brand-700",
    success: "bg-emerald-50 text-emerald-700",
    info: "bg-blue-50 text-blue-700",
    violet: "bg-violet-50 text-violet-700",
    warning: "bg-amber-50 text-amber-800",
    danger: "bg-red-50 text-red-700",
    muted: "bg-slate-100 text-slate-600",
  }[tone];
  return (
    <div className="rounded-card border-line bg-surface shadow-card border p-4">
      <div className="text-muted flex items-center justify-between gap-2 text-xs font-semibold">
        <span>{label}</span>
        {icon && (
          <span className={cn("grid size-8 place-items-center rounded-lg", toneClass)}>{icon}</span>
        )}
      </div>
      <p className="text-ink mt-2 text-2xl font-extrabold tracking-tight">{value}</p>
      {hint && <p className="text-muted mt-0.5 text-[0.7rem]">{hint}</p>}
    </div>
  );
}
