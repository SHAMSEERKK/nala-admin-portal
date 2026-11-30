import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/components/ui/toast-context";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { branchQueryScope, useBranch } from "@/providers/branch-context";
import { toApiError, type ApiError } from "@/services/api-error";

/** Branch-scoped dining query; key = ["branch", <id>, "dining", ...key]. */
export function useDiningQuery<T>(
  key: readonly unknown[],
  fn: () => Promise<T>,
  options: { enabled?: boolean; refetchInterval?: number | false } = {},
) {
  return useBranchQuery<T>(["dining", ...key], fn, options);
}

/**
 * Mutation for anything that changes dining data. On success every query of the active
 * branch is invalidated (tables, timeline, stats, reservations, dashboard), so no screen
 * shows stale availability after a change. Errors are normalised to ApiError.
 */
export function useDiningMutation<TVars, TResult>(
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
      if (options.toastError !== false && error.conflicts.length === 0)
        toast.show(error.detail, "error");
      options.onError?.(error);
    },
  });
}
