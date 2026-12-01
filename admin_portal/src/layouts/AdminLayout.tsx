import { useEffect, useState } from "react";
import { Outlet } from "react-router";

import { AdminHeader } from "@/components/navigation/AdminHeader";
import { Sidebar } from "@/components/navigation/Sidebar";
import { DiningOverlayHost } from "@/features/dining/components/DiningOverlayHost";
import { InventoryOverlayHost } from "@/features/inventory/components/InventoryOverlayHost";
import { usePersistentBoolean } from "@/hooks/usePersistentState";
import { cn } from "@/utils/cn";

export function AdminLayout() {
  const [collapsed, setCollapsed] = usePersistentBoolean("rms.sidebar.collapsed", false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Escape closes the mobile drawer (document-level keyboard subscription).
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  return (
    <div className="bg-canvas min-h-dvh">
      <a
        href="#main-content"
        className="bg-brand-900 sr-only z-50 rounded-lg px-4 py-2 text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={() => {
          setMobileOpen(false);
        }}
      />
      <div
        className={cn(
          "flex min-h-dvh min-w-0 flex-col transition-[padding] duration-200",
          collapsed ? "lg:pl-sidebar-collapsed" : "lg:pl-sidebar",
        )}
      >
        <AdminHeader
          collapsed={collapsed}
          onToggleCollapsed={() => {
            setCollapsed(!collapsed);
          }}
          mobileOpen={mobileOpen}
          onOpenMobile={() => {
            setMobileOpen(true);
          }}
        />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8"
        >
          <Outlet />
        </main>
        <DiningOverlayHost />
        <InventoryOverlayHost />
      </div>
    </div>
  );
}
