import type { Branch } from "@/features/branches/types";
import { apiClient } from "@/services/api-client";

/** Branches the signed-in admin may switch between. */
export async function fetchAccessibleBranches(): Promise<Branch[]> {
  const { data } = await apiClient.get<Branch[]>("/admin/branches/");
  return data;
}

export function branchLocation(branch: Branch): string {
  return [branch.city, branch.region].filter(Boolean).join(", ") || branch.country;
}
