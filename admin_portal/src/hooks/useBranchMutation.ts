import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/components/ui/toast-context";
import { branchQueryScope, useBranch } from "@/providers/branch-context";
import { toApiError, type ApiError } from "@/services/api-error";

/**
 * Mutation for branch-owned data (menu, orders, ...). On success every query of the active
 * branch is invalidated, so lists, counts and the dashboard never show stale data. Errors
 * are normalised to ApiError; `toastError: false` for forms that show errors inline.
 */
export function useBranchMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  options: {
    success?: string | ((result: TResult) => string);
    onSuccess?: (result: TResult) => void;
    onError?: (error: ApiError) => void;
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
