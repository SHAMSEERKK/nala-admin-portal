import { createContext, useContext } from "react";

import type { Permission } from "@/config/permissions";

export type Can = (permission: Permission) => boolean;

export interface Access {
  /** May the signed-in person do this at the branch chosen in the selector? */
  can: Can;
  /** May they do it at every branch (needed to change shared things such as roles)? */
  canCentral: Can;
  /** Their role names at the active branch. */
  roles: string[];
}

export const AccessContext = createContext<Access | null>(null);

export function useAccess(): Access {
  const value = useContext(AccessContext);
  if (!value) throw new Error("useAccess must be used inside <BranchProvider>");
  return value;
}

/**
 * For shared controls that take an `allow` permission: hide the control when the person
 * doesn't hold it. Without `allow` the control always shows.
 */
export function useAllowed(allow: Permission | undefined): boolean {
  const access = useContext(AccessContext);
  return allow === undefined || (access?.can(allow) ?? false);
}
