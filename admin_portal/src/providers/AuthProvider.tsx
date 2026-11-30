import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, type ReactNode } from "react";

import { login, logout, restoreSession } from "@/features/auth/api/authApi";
import type { AdminUser, LoginCredentials } from "@/features/auth/types";
import {
  AuthContext,
  SESSION_QUERY_KEY,
  type AuthContextValue,
  type AuthStatus,
} from "@/providers/auth-context";
import { onSessionExpired } from "@/services/api-client";
import { activeBranchStore } from "@/services/branch-store";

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
    };
  }, [session, queryClient]);

  return <AuthContext value={value}>{children}</AuthContext>;
}
