import { useLocation } from "react-router";

import { findNavTrail } from "@/config/navigation";

export interface Crumb {
  label: string;
  to?: string;
}

export function useBreadcrumbs(): Crumb[] {
  const { pathname } = useLocation();
  const trail = findNavTrail(pathname);
  if (!trail) return [{ label: "Page not found" }];

  const crumbs: Crumb[] = [{ label: trail.section.label }];
  if (trail.child) {
    crumbs.push({ label: trail.item.label, to: trail.item.path });
    crumbs.push({ label: trail.child.label });
  } else {
    crumbs.push({ label: trail.item.label });
  }
  return crumbs;
}
