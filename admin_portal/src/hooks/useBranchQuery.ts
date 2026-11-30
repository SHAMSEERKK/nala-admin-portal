import { useQuery, type UseQueryOptions } from "@tanstack/react-query";

import { branchQueryScope, useBranch } from "@/providers/branch-context";

type Options<T> = Omit<UseQueryOptions<T>, "queryKey" | "queryFn">;

/**
 * useQuery for branch-owned data. The query key is prefixed with the active branch id,
 * so switching branch fetches (and caches) that branch's data separately. The request
 * itself gets X-Branch-ID from the API client.
 *
 *   const summary = useBranchQuery(["dashboard", "summary"], fetchDashboardSummary);
 */
export function useBranchQuery<T>(
  key: readonly unknown[],
  queryFn: () => Promise<T>,
  options?: Options<T>,
) {
  const { activeBranch } = useBranch();
  return useQuery<T>({
    ...options,
    queryKey: [...branchQueryScope(activeBranch.id), ...key],
    queryFn,
  });
}
