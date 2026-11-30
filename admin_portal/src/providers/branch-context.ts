import { createContext, useContext } from "react";

import type { Branch } from "@/features/branches/types";

export const BRANCHES_QUERY_KEY = ["branches", "accessible"] as const;

/** Prefix for every branch-owned query, so switching branch switches the cache. */
export function branchQueryScope(branchId: string) {
  return ["branch", branchId] as const;
}

export interface BranchContextValue {
  branches: Branch[];
  activeBranch: Branch;
  selectBranch: (branchId: string) => void;
}

export const BranchContext = createContext<BranchContextValue | null>(null);

export function useBranch(): BranchContextValue {
  const value = useContext(BranchContext);
  if (!value) throw new Error("useBranch must be used inside <BranchProvider>");
  return value;
}
