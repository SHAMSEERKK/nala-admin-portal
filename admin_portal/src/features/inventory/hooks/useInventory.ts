import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/components/ui/toast-context";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { branchQueryScope, useBranch } from "@/providers/branch-context";
import { toApiError, type ApiError } from "@/services/api-error";

/** Branch-scoped inventory query; key = ["branch", <id>, "inventory", ...key]. */
export function useInventoryQuery<T>(
  key: readonly unknown[],
  fn: () => Promise<T>,
  options: { enabled?: boolean; refetchInterval?: number | false } = {},
) {
  return useBranchQuery<T>(["inventory", ...key], fn, options);
}

/**
 * Mutation for anything that changes stock or the catalogue. On success every query of
 * the active branch is invalidated (stock levels, alerts, reports, dashboard), so no
 * screen shows a stale quantity. Errors are normalised to ApiError.
 */
export function useInventoryMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  options: {
    success?: string | ((result: TResult) => string);
    onSuccess?: (result: TResult) => void;
    onError?: (error: ApiError) => void;
    /** Show the error as a toast (default true). Forms that render errors inline pass false. */
    toastError?: boolean;
  } = {},
) {
  const queryClient = useQueryClient();
  const { activeBranch } = useBranch();
  const toast = useToast();
  return useMutation<TResult, ApiError, TVars>({
    mutationFn: async (vars) => {
      try {
        return await fn(vars);
      } catch (error) {
        throw toApiError(error);
      }
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: branchQueryScope(activeBranch.id) });
      if (options.success) {
        toast.show(
          typeof options.success === "function" ? options.success(result) : options.success,
        );
      }
      options.onSuccess?.(result);
    },
    onError: (error) => {
      if (options.toastError !== false) toast.show(error.detail, "error");
      options.onError?.(error);
    },
  });
}
