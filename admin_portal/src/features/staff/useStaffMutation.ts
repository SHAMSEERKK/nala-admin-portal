import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/components/ui/toast-context";
import { toApiError, type ApiError } from "@/services/api-error";

/**
 * Mutation for staff and roles. They aren't owned by one branch, so every ["staff", ...]
 * query is refreshed. Dialogs show the errors (`onError`).
 */
export function useStaffMutation<TVars>(
  fn: (vars: TVars) => Promise<unknown>,
  options: { success: string; onSuccess: () => void; onError: (error: ApiError) => void },
) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation<unknown, ApiError, TVars>({
    mutationFn: async (vars) => {
      try {
        return await fn(vars);
      } catch (error) {
        throw toApiError(error);
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["staff"] });
      toast.show(options.success);
      options.onSuccess();
    },
    onError: options.onError,
  });
}
