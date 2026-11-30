import { Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { BranchSelector } from "@/components/navigation/BranchSelector";
import { Breadcrumbs } from "@/components/navigation/Breadcrumbs";
import { ProfileMenu } from "@/components/navigation/ProfileMenu";

interface AdminHeaderProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onOpenMobile: () => void;
  mobileOpen: boolean;
}

/*
 * Integration points reserved for later phases (intentionally not rendered as fake UI):
 * global search, notifications, account settings.
 */
export function AdminHeader({
  collapsed,
  onToggleCollapsed,
  onOpenMobile,
  mobileOpen,
}: AdminHeaderProps) {
  const CollapseIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <header className="h-header border-line bg-surface/95 sticky top-0 z-20 flex items-center gap-3 border-b px-4 backdrop-blur sm:px-6 lg:px-8">
      <button
        type="button"
        onClick={onOpenMobile}
        aria-label="Open navigation"
        aria-controls="admin-sidebar"
        aria-expanded={mobileOpen}
        className="bg-canvas text-ink-soft hover:bg-line grid size-10 shrink-0 place-items-center rounded-lg lg:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onToggleCollapsed}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-controls="admin-sidebar"
        aria-expanded={!collapsed}
        className="text-ink-soft hover:bg-canvas hidden size-10 shrink-0 place-items-center rounded-lg lg:grid"
      >
        <CollapseIcon className="size-5" aria-hidden="true" />
      </button>

      {/* On phones the page title names the page; the space goes to the branch selector. */}
      <div className="min-w-0 flex-1">
        <div className="hidden sm:block">
          <Breadcrumbs />
        </div>
      </div>

      {/* Shown where the sidebar's branch card isn't visible: mobile and the collapsed rail. */}
      <BranchSelector variant="header" className={collapsed ? "shrink-0" : "shrink-0 lg:hidden"} />
      <ProfileMenu />
    </header>
  );
}
