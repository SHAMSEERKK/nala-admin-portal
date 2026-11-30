import { Navigate, Outlet, useLocation, type Location } from "react-router";

import { FullPageLoader } from "@/components/feedback/FullPageLoader";
import { useAuth } from "@/providers/auth-context";

interface LocationState {
  from?: Location;
}

/** Login and other guest-only pages. Signed-in users are sent back where they came from. */
export function GuestRoute() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "loading") return <FullPageLoader label="Checking your session…" />;
  if (status === "authenticated") {
    const from = (location.state as LocationState | null)?.from;
    const target = from && from.pathname !== "/login" ? from : "/";
    return <Navigate to={target} replace />;
  }
  return <Outlet />;
}
