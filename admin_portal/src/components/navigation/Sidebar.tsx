import { Sparkles, X } from "lucide-react";

import { BranchSelector } from "@/components/navigation/BranchSelector";
import { SidebarNavItem } from "@/components/navigation/SidebarNavItem";
import { brand } from "@/config/brand";
import { allowedSections } from "@/config/navigation";
import { useAccess } from "@/providers/access-context";
import { cn } from "@/utils/cn";

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({ collapsed, mobileOpen, onCloseMobile }: SidebarProps) {
  const { can } = useAccess();
  // The mobile drawer always shows the full sidebar.
  const railOnly = collapsed && !mobileOpen;

  return (
    <>
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={onCloseMobile}
          className="bg-brand-950/50 fixed inset-0 z-30 lg:hidden"
        />
      )}
      <aside
        id="admin-sidebar"
        aria-label="Sidebar"
        className={cn(
          "bg-brand-900 fixed inset-y-0 left-0 z-40 flex flex-col overflow-hidden text-white transition-[width,translate] duration-200",
          // Closed drawer is also invisible on mobile so its links leave the tab order.
          mobileOpen ? "translate-x-0" : "-translate-x-full max-lg:invisible lg:translate-x-0",
          railOnly
            ? "w-sidebar-collapsed"
            : mobileOpen
              ? "w-[min(20rem,86vw)] lg:w-sidebar"
              : "w-sidebar",
        )}
      >
        {/* Brand */}
        <div
          className={cn(
            "h-header flex shrink-0 items-center gap-3 border-b border-white/10",
            railOnly ? "justify-center px-2" : "px-5",
          )}
        >
          <span className="bg-gold-500 text-brand-900 grid size-9 shrink-0 place-items-center rounded-xl">
            <Sparkles className="size-[1.1rem]" strokeWidth={2.4} aria-hidden="true" />
          </span>
          {!railOnly && (
            <div className="min-w-0 flex-1">
              <strong className="block text-[1.05rem] leading-tight tracking-tight whitespace-nowrap">
                {brand.name}
                <span className="text-gold-500">.</span> {brand.product}
              </strong>
              <small className="block text-[0.6rem] font-semibold tracking-[0.12em] truncate text-[#afc6b8] uppercase">
                {brand.tagline}
              </small>
            </div>
          )}
          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="grid size-9 place-items-center rounded-lg text-[#c7d8ce] hover:bg-white/10 lg:hidden"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Branch selector: every page shows data for the branch chosen here. */}
        {!railOnly && (
          <div className="shrink-0 border-b border-white/10 px-3 pt-4 pb-3">
            <BranchSelector variant="sidebar" />
          </div>
        )}

        {/* Navigation */}
        <nav
          aria-label="Admin navigation"
          className="flex-1 overflow-x-hidden overflow-y-auto px-3 pt-2 pb-6 [scrollbar-width:thin]"
        >
          {allowedSections(can).map((section) => (
            <div key={section.id} className="mt-3">
              {railOnly ? (
                <hr className="mx-2 mb-2 border-white/10" />
              ) : (
                <p className="text-sidebar-muted px-3 pb-1.5 text-[0.62rem] font-bold tracking-[0.15em] uppercase">
                  {section.label}
                </p>
              )}
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <SidebarNavItem
                    key={item.id}
                    item={item}
                    collapsed={railOnly}
                    onNavigate={onCloseMobile}
                  />
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
}
