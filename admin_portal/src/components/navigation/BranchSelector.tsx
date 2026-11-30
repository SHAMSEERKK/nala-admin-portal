import { Building2, Check, ChevronsUpDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { branchLocation } from "@/features/branches/api/branchesApi";
import { useDismiss } from "@/hooks/useDismiss";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";

interface BranchSelectorProps {
  /** "sidebar": dark card at the top of the sidebar. "header": compact pill in the top bar. */
  variant: "sidebar" | "header";
  className?: string;
}

export function BranchSelector({ variant, className }: BranchSelectorProps) {
  const { branches, activeBranch, selectBranch } = useBranch();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useDismiss(open, close, containerRef, triggerRef);

  // Focus the active branch when the menu opens.
  useEffect(() => {
    if (!open) return;
    const index = branches.findIndex((b) => b.id === activeBranch.id);
    itemRefs.current[Math.max(index, 0)]?.focus();
  }, [open, branches, activeBranch.id]);

  const choose = (branchId: string) => {
    if (branchId !== activeBranch.id) selectBranch(branchId);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter((el): el is HTMLButtonElement => el !== null);
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = (current + 1) % items.length;
    else if (event.key === "ArrowUp") next = (current - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Tab") setOpen(false);
    if (next !== null) {
      event.preventDefault();
      items[next]?.focus();
    }
  };

  const isSidebar = variant === "sidebar";

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Branch: ${activeBranch.name}. Change branch`}
        onClick={() => {
          setOpen((v) => !v);
        }}
        className={cn(
          "flex w-full items-center gap-2.5 text-left transition-colors",
          isSidebar
            ? "rounded-xl border border-white/15 bg-white/6 px-3 py-2.5 hover:bg-white/10"
            : "border-line bg-surface hover:border-line-strong rounded-lg border px-2.5 py-1.5",
        )}
      >
        <span
          className={cn(
            "grid shrink-0 place-items-center rounded-lg",
            isSidebar ? "bg-gold-500 text-brand-900 size-8" : "bg-brand-50 text-brand-700 size-7",
          )}
        >
          <Building2 className="size-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          {isSidebar && (
            <span className="text-sidebar-muted block text-[0.6rem] font-bold tracking-[0.12em] uppercase">
              Current branch
            </span>
          )}
          <span
            className={cn(
              "block truncate font-semibold",
              isSidebar ? "text-[0.85rem] text-white" : "text-ink max-w-36 text-[0.8rem]",
            )}
          >
            {activeBranch.name}
          </span>
        </span>
        <ChevronsUpDown
          aria-hidden="true"
          className={cn("size-4 shrink-0", isSidebar ? "text-[#afc6b8]" : "text-muted")}
        />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Select branch"
          onKeyDown={onMenuKeyDown}
          className={cn(
            "border-line bg-surface shadow-popover absolute z-40 mt-2 rounded-xl border p-1.5",
            isSidebar ? "inset-x-0" : "right-0 w-64 sm:left-0",
          )}
        >
          <p className="text-muted px-2.5 pt-1.5 pb-2 text-[0.65rem] font-bold tracking-[0.12em] uppercase">
            Switch branch
          </p>
          {branches.map((branch, index) => {
            const selected = branch.id === activeBranch.id;
            return (
              <button
                key={branch.id}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  choose(branch.id);
                }}
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left outline-none",
                  "hover:bg-canvas focus-visible:bg-canvas",
                  selected && "bg-brand-50",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="text-ink block truncate text-sm font-semibold">
                    {branch.name}
                  </span>
                  <span className="text-muted block truncate text-xs">
                    {branchLocation(branch)} · {branch.code}
                  </span>
                </span>
                {selected && <Check className="text-brand-700 size-4" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
