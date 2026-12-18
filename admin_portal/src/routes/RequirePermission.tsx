import { ArrowRight, Lock } from "lucide-react";
import { Link, Navigate, Outlet, useLocation } from "react-router";

import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  allowedSections,
  firstAllowedPath,
  pagePermission,
  type NavItem,
} from "@/config/navigation";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";

export function NoAccessPage() {
  const { can } = useAccess();
  const { activeBranch } = useBranch();
  const home = firstAllowedPath(can);
  return (
    <Card>
      <EmptyState
        icon={Lock}
        title="You don't have access to this page"
        description={`Your role at ${activeBranch.name} doesn't include it. Ask your manager if you need it.`}
        action={
          home && (
            <Link
              to={home}
              className="text-brand-700 inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
            >
              Go to your pages <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          )
        }
        className="py-16"
      />
    </Card>
  );
}

/**
 * Guards every portal page with the permission navigation.ts gives it, for the active
 * branch. The API refuses the data as well; this only avoids a page full of errors.
 */
export function RequirePermission() {
  const { pathname } = useLocation();
  const { can } = useAccess();
  const permission = pagePermission(pathname);
  if (permission && !can(permission)) {
    const home = firstAllowedPath(can);
    // "/" is where everyone lands after signing in, so move on instead of refusing.
    if (pathname === "/" && home) return <Navigate to={home} replace />;
    return <NoAccessPage />;
  }
  return <Outlet />;
}

/** A module's own address ("/orders"): opens its first page this person may see. */
export function ModuleIndex({ item }: { item: NavItem }) {
  const { can } = useAccess();
  const allowed = allowedSections(can)
    .flatMap((s) => s.items)
    .find((i) => i.id === item.id);
  const first = allowed?.children?.[0];
  return first ? <Navigate to={first.path} replace /> : <NoAccessPage />;
}
