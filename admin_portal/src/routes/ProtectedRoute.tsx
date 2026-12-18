import { Navigate, Outlet, useLocation } from "react-router";

import { FullPageError } from "@/components/feedback/FullPageError";
import { FullPageLoader } from "@/components/feedback/FullPageLoader";
import { ChangePasswordPage } from "@/features/auth/pages/ChangePasswordPage";
import { useAuth } from "@/providers/auth-context";

/** Renders child routes only for an authenticated Admin Portal user. */
export function ProtectedRoute() {
  const { status, user, retry } = useAuth();
  const location = useLocation();

  if (status === "loading") return <FullPageLoader label="Checking your session…" />;
  if (status === "error") {
    return (
      <FullPageError
        title="We couldn't verify your session"
        message="The server didn't respond as expected. Check your connection and try again."
        onRetry={retry}
      />
    );
  }
  if (status === "unauthenticated") {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (user?.must_change_password) return <ChangePasswordPage />;
  return <Outlet />;
}
