import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { NavLink, useLocation } from "react-router";

import { Tooltip } from "@/components/ui/Tooltip";
import { isPathInItem, visibleChildren, type NavItem } from "@/config/navigation";
import { cn } from "@/utils/cn";

interface SidebarNavItemProps {
  item: NavItem;
  collapsed: boolean;
  onNavigate: () => void;
}

const rowBase =
  "group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[0.84rem] font-medium transition-colors";
const rowIdle = "text-sidebar-text hover:bg-white/8 hover:text-white";
const rowActive = "bg-[#f4f7f4] font-bold text-brand-900 shadow-[0_4px_12px_#0b291d33]";

export function SidebarNavItem({ item, collapsed, onNavigate }: SidebarNavItemProps) {
  const { pathname } = useLocation();
  const active = isPathInItem(pathname, item);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? active; // groups containing the current page start open
  const Icon = item.icon;
  const groupId = `nav-group-${item.id}`;

  // Collapsed rail, or a module without sub-pages: a single link.
  if (collapsed || !item.children) {
    return (
      <li>
        <Tooltip label={item.label} enabled={collapsed}>
          {(handlers) => (
            <NavLink
              to={item.children?.[0]?.path ?? item.path}
              end={item.path === "/"}
              onClick={onNavigate}
              aria-label={collapsed ? item.label : undefined}
              aria-current={active ? "page" : undefined}
              className={cn(
                rowBase,
                active ? rowActive : rowIdle,
                collapsed && "justify-center px-0",
              )}
              {...handlers}
            >
              <Icon className="size-[1.15rem] shrink-0" strokeWidth={1.9} aria-hidden="true" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          )}
        </Tooltip>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={groupId}
        onClick={() => {
          setToggled(!open);
        }}
        className={cn(rowBase, active ? "text-white" : rowIdle, active && "bg-white/8")}
      >
        <Icon className="size-[1.15rem] shrink-0" strokeWidth={1.9} aria-hidden="true" />
        <span className="flex-1 truncate">{item.label}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 opacity-70 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <ul id={groupId} className="mt-0.5 mb-1 ml-[1.35rem] border-l border-white/12 pl-3">
          {visibleChildren(item).map((child) => (
            <li key={child.id}>
              <NavLink
                to={child.path}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    "my-px block truncate rounded-md px-3 py-2 text-[0.8rem] transition-colors",
                    isActive
                      ? "text-brand-900 bg-[#f4f7f4] font-bold"
                      : "text-sidebar-text hover:bg-white/8 hover:text-white",
                  )
                }
              >
                {child.label}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
