import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, type ReactNode } from "react";

import { fetchCurrentUser, login, logout, restoreSession } from "@/features/auth/api/authApi";
import type { AdminUser, LoginCredentials } from "@/features/auth/types";
import {
  AuthContext,
  SESSION_QUERY_KEY,
  type AuthContextValue,
  type AuthStatus,
} from "@/providers/auth-context";
import { BRANCHES_QUERY_KEY } from "@/providers/branch-context";
import { onForbidden, onSessionExpired } from "@/services/api-client";
import { activeBranchStore } from "@/services/branch-store";

/** How often an open portal checks for changed permissions. */
const ACCESS_CHECK_MS = 60_000;

/** Drops every cached server response except the session entry, then marks signed out. */
function clearSignedInData(queryClient: QueryClient): void {
  activeBranchStore.clear();
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
  queryClient.setQueryData<AdminUser | null>(SESSION_QUERY_KEY, null);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  // Restores the session from the refresh cookie on first load. TanStack Query
  // de-duplicates this, so React StrictMode's double mount causes one refresh call.
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: restoreSession,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // Subscription to an external event source: the API client ends the session when a
  // refresh fails (expired / revoked refresh token).
  useEffect(
    () =>
      onSessionExpired(() => {
        clearSignedInData(queryClient);
      }),
    [queryClient],
  );

  const userId = session.data?.id;
  const refreshUser = useCallback(async () => {
    if (!userId) return;
    const before = queryClient.getQueryData<AdminUser | null>(SESSION_QUERY_KEY);
    const fresh = await fetchCurrentUser();
    const current = queryClient.getQueryData<AdminUser | null>(SESSION_QUERY_KEY);
    if (current?.id !== fresh.id) return; // signed out (or someone else in) meanwhile
    const saved = queryClient.setQueryData<AdminUser | null>(SESSION_QUERY_KEY, fresh);
    // Unchanged answers keep their identity, so this only runs when access changed.
    if (saved?.access !== before?.access) {
      await queryClient.invalidateQueries({ queryKey: BRANCHES_QUERY_KEY });
    }
  }, [queryClient, userId]);

  // Keeps the menus in step with permission changes made elsewhere: every minute, when the
  // window gets focus and after a refused request. The server checks each request anyway.
  useEffect(() => {
    if (!userId) return;
    let running = false;
    const check = () => {
      if (running || document.visibilityState === "hidden") return;
      running = true;
      refreshUser()
        .catch(() => undefined) // tried again at the next trigger
        .finally(() => {
          running = false;
        });
    };
    const timer = window.setInterval(check, ACCESS_CHECK_MS);
    window.addEventListener("focus", check);
    const unsubscribe = onForbidden(check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      unsubscribe();
    };
  }, [userId, refreshUser]);

  const value = useMemo<AuthContextValue>(() => {
    let status: AuthStatus;
    if (session.isPending) status = "loading";
    else if (session.isError) status = "error";
    else status = session.data ? "authenticated" : "unauthenticated";

    return {
      status,
      user: session.data ?? null,
      signIn: async (credentials: LoginCredentials) => {
        const user = await login(credentials);
        queryClient.setQueryData<AdminUser | null>(SESSION_QUERY_KEY, user);
      },
      signOut: async () => {
        try {
          await logout();
        } finally {
          clearSignedInData(queryClient);
        }
      },
      retry: () => {
        void session.refetch();
      },
      refreshUser,
    };
  }, [session, queryClient, refreshUser]);

  return <AuthContext value={value}>{children}</AuthContext>;
}
