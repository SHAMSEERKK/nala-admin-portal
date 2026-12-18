import { useQuery } from "@tanstack/react-query";
import { Building2, LogOut } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { Outlet } from "react-router";

import { FullPageError } from "@/components/feedback/FullPageError";
import { FullPageLoader } from "@/components/feedback/FullPageLoader";
import { Button } from "@/components/ui/Button";
import { fetchAccessibleBranches } from "@/features/branches/api/branchesApi";
import { useAuth } from "@/providers/auth-context";
import type { Permission } from "@/config/permissions";
import { AccessContext, type Access } from "@/providers/access-context";
import {
  BranchContext,
  BRANCHES_QUERY_KEY,
  type BranchContextValue,
} from "@/providers/branch-context";
import { activeBranchStore } from "@/services/branch-store";

function storageKeyFor(userId: string | undefined): string | null {
  return userId ? `rms.activeBranch.${userId}` : null;
}

function readStoredBranch(key: string | null): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storeBranch(key: string | null, branchId: string): void {
  if (!key) return;
  try {
    window.localStorage.setItem(key, branchId);
  } catch {
    // The choice simply isn't remembered across reloads.
  }
}

/**
 * Layout route that loads the admin's branches, picks the active one (remembered per
 * user, otherwise the first branch) and makes it available to the whole portal.
 * Nothing below renders until a branch is selected, so no request goes out without
 * branch context.
 */
export function BranchProvider() {
  const { user, signOut } = useAuth();
  const storageKey = storageKeyFor(user?.id);
  const [selectedId, setSelectedId] = useState<string | null>(() => readStoredBranch(storageKey));

  const branchesQuery = useQuery({
    queryKey: BRANCHES_QUERY_KEY,
    queryFn: fetchAccessibleBranches,
    staleTime: 5 * 60_000,
  });

  const branches = branchesQuery.data;
  const activeBranch = branches?.find((b) => b.id === selectedId) ?? branches?.[0] ?? null;

  // Layout effects run before any child's data fetching (which starts in passive
  // effects), so the API client always has the branch before the first request.
  useLayoutEffect(() => {
    if (activeBranch) activeBranchStore.set(activeBranch.id);
  }, [activeBranch]);

  const selectBranch = useCallback(
    (branchId: string) => {
      activeBranchStore.set(branchId); // before re-render, so refetches carry the new id
      setSelectedId(branchId);
      storeBranch(storageKey, branchId);
    },
    [storageKey],
  );

  const value = useMemo<BranchContextValue | null>(
    () => (branches && activeBranch ? { branches, activeBranch, selectBranch } : null),
    [branches, activeBranch, selectBranch],
  );

  const userAccess = user?.access;
  const activeBranchId = activeBranch?.id;
  const access = useMemo<Access>(() => {
    const here = activeBranchId ? userAccess?.branches[activeBranchId] : undefined;
    const codes = new Set(here?.permissions);
    const central = new Set(userAccess?.central);
    return {
      can: (permission: Permission) => codes.has(permission),
      canCentral: (permission: Permission) => central.has(permission),
      roles: here?.roles ?? [],
    };
  }, [userAccess, activeBranchId]);

  if (branchesQuery.isPending) return <FullPageLoader label="Loading your branches…" />;
  if (branchesQuery.isError) {
    return (
      <FullPageError
        title="We couldn't load your branches"
        message="Check your connection and try again."
        onRetry={() => void branchesQuery.refetch()}
      />
    );
  }
  if (!value) {
    return (
      <main className="bg-canvas grid min-h-dvh place-items-center p-6">
        <div className="max-w-sm text-center">
          <span className="bg-brand-50 text-brand-700 mx-auto mb-4 grid size-12 place-items-center rounded-xl">
            <Building2 className="size-6" aria-hidden="true" />
          </span>
          <h1 className="text-ink text-lg font-bold">No branch access yet</h1>
          <p className="text-muted mt-1.5 text-sm">
            Your account isn&apos;t assigned to any restaurant branch. Ask your manager to give you
            access.
          </p>
          <Button
            className="mt-5"
            variant="secondary"
            icon={<LogOut className="size-4" aria-hidden="true" />}
            onClick={() => void signOut()}
          >
            Sign out
          </Button>
        </div>
      </main>
    );
  }

  return (
    <BranchContext value={value}>
      <AccessContext value={access}>
        <Outlet />
      </AccessContext>
    </BranchContext>
  );
}
