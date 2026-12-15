import { useId, type ReactNode } from "react";

import type { Permission } from "@/config/permissions";
import { useAllowed } from "@/providers/access-context";
import { cn } from "@/utils/cn";

/**
 * Shared layout pieces so every inventory and wastage page looks the same:
 * stats in a responsive grid, filters inside the list card, one summary line, and table
 * cell styles that never wrap codes or squash badges.
 */

/** Stat cards: two per row on phones, up to `cols` on wide screens. */
export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 }) {
  return (
    <section
      aria-label="Summary"
      className={cn(
        "mb-6 grid grid-cols-2 gap-3 sm:gap-4",
        cols === 3 && "lg:grid-cols-3",
        cols === 4 && "lg:grid-cols-4",
        cols === 5 && "md:grid-cols-3 xl:grid-cols-5",
      )}
    >
      {children}
    </section>
  );
}

/** Filter row at the top of a list card (inside the card, above the table). */
export function FilterBar({ children, summary }: { children: ReactNode; summary?: ReactNode }) {
  return (
    <div className="border-line border-b p-4">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
        {children}
      </div>
      {summary && <p className="text-muted mt-3 text-xs font-medium">{summary}</p>}
    </div>
  );
}

/** A labelled on/off filter that lines up with the inputs next to it. */
export function ToggleFilter({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div>
      <span id={id} className="text-ink mb-1.5 block text-[0.78rem] font-semibold">
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        onClick={() => {
          onChange(!checked);
        }}
        className="border-line-strong bg-surface rounded-control flex h-10 w-full items-center gap-3 border px-3 text-sm"
      >
        <span
          className={cn(
            "relative h-5 w-9 shrink-0 rounded-full transition-colors",
            checked ? "bg-brand-700" : "bg-line-strong",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform",
              checked && "translate-x-4",
            )}
          />
        </span>
        <span className="text-ink-soft">{checked ? "Shown" : "Hidden"}</span>
      </button>
    </div>
  );
}

/** Item name as the row heading (opens a drawer when `onClick` is given). */
export function ItemName({
  name,
  sub,
  onClick,
}: {
  name: string;
  sub?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <span className="block min-w-[8rem]">
      {onClick ? (
        <button
          type="button"
          className="text-ink hover:text-brand-700 text-left font-semibold hover:underline"
          onClick={onClick}
        >
          {name}
        </button>
      ) : (
        <span className="text-ink font-semibold">{name}</span>
      )}
      {sub && <span className="text-muted block text-xs font-normal">{sub}</span>}
    </span>
  );
}

/** Batch code link (never wraps). */
export function BatchLink({ code, onClick }: { code: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="text-brand-700 font-mono text-xs font-semibold whitespace-nowrap hover:underline"
      onClick={onClick}
    >
      {code}
    </button>
  );
}

/** Small secondary row action button. */
export function RowAction({
  children,
  onClick,
  label,
  icon,
  allow,
}: {
  children: ReactNode;
  onClick: () => void;
  label?: string;
  icon?: ReactNode;
  /** Hide the action from people without this permission at the active branch. */
  allow?: Permission;
}) {
  const allowed = useAllowed(allow);
  if (!allowed) return null;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="border-line bg-surface text-ink-soft hover:border-line-strong hover:bg-surface-muted inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap"
    >
      {icon}
      {children}
    </button>
  );
}
