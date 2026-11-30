/**
 * The branch currently selected in the portal. The API client reads this to send
 * `X-Branch-ID` on every admin request; BranchProvider is the only writer.
 */
let activeBranchId: string | null = null;

export const BRANCH_HEADER = "X-Branch-ID";

export const activeBranchStore = {
  get: (): string | null => activeBranchId,
  set: (id: string): void => {
    activeBranchId = id;
  },
  clear: (): void => {
    activeBranchId = null;
  },
};
