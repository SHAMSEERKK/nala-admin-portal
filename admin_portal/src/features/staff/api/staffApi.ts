/** Typed client for staff, roles and permissions (docs/architecture/rbac.md, section 5). */
import type { Permission } from "@/config/permissions";
import { apiClient } from "@/services/api-client";

interface Ref {
  id: string;
  name: string;
}

export interface CataloguePermission {
  code: Permission;
  label: string;
  description: string;
  requires: Permission[];
  /** Affects every branch: only all-branch roles can include it. */
  central: boolean;
  /** Whether the signed-in person may put it in a role. */
  grantable: boolean;
}

export interface CatalogueModule {
  key: string;
  label: string;
  permissions: CataloguePermission[];
}

export interface Role {
  id: string;
  name: string;
  description: string;
  scope: "branch" | "all";
  is_system: boolean;
  grants_all: boolean;
  permissions: Permission[];
  people: number;
  editable: boolean;
}

export type RoleInput = Pick<Role, "name" | "description" | "scope" | "permissions">;

export interface StaffMember {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  is_active: boolean;
  is_superuser: boolean;
  must_change_password: boolean;
  last_login: string | null;
  /** Roles at branches the signed-in person may see; `branch` null = all branches. */
  access: { role: Ref; branch: Ref | null; revocable: boolean }[];
  /** Also works somewhere the signed-in person can't see. */
  has_other_access: boolean;
  is_self: boolean;
  /** May the signed-in person change the account itself (name, password, active)? */
  manageable: boolean;
}

/** One role at one branch (ids); `branch` null = all branches. */
export interface Grant {
  role: string;
  branch: string | null;
}

export interface StaffInput {
  full_name: string;
  email: string;
  phone: string;
}

type RoleOption = Ref & { description: string };

/** What the signed-in person may grant. */
export interface StaffOptions {
  branches: (Ref & { roles: RoleOption[] })[];
  all_branches: RoleOption[];
}

const A = "/admin";

export async function fetchCatalogue(): Promise<CatalogueModule[]> {
  return (await apiClient.get<CatalogueModule[]>(`${A}/permissions/`)).data;
}
export async function fetchRoles(): Promise<Role[]> {
  return (await apiClient.get<Role[]>(`${A}/roles/`)).data;
}
export async function saveRole(id: string | null, body: RoleInput): Promise<Role> {
  return id
    ? (await apiClient.patch<Role>(`${A}/roles/${id}/`, body)).data
    : (await apiClient.post<Role>(`${A}/roles/`, body)).data;
}
export async function deleteRole(id: string): Promise<void> {
  await apiClient.delete(`${A}/roles/${id}/`);
}

export async function fetchStaff(params: {
  branch?: string;
  role?: string;
  active?: string;
  search?: string;
}): Promise<StaffMember[]> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  return (await apiClient.get<StaffMember[]>(`${A}/staff/`, { params: clean })).data;
}
export async function fetchStaffOptions(): Promise<StaffOptions> {
  return (await apiClient.get<StaffOptions>(`${A}/staff/options/`)).data;
}
export async function createStaff(
  body: StaffInput & { password: string; access: Grant[] },
): Promise<void> {
  await apiClient.post(`${A}/staff/`, body);
}
export async function updateStaff(id: string, body: StaffInput): Promise<void> {
  await apiClient.patch(`${A}/staff/${id}/`, body);
}
export async function setStaffAccess(id: string, access: Grant[]): Promise<void> {
  await apiClient.put(`${A}/staff/${id}/access/`, { access });
}
export async function setStaffActive(id: string, active: boolean): Promise<void> {
  await apiClient.post(`${A}/staff/${id}/${active ? "activate" : "deactivate"}/`);
}
export async function resetStaffPassword(id: string, password: string): Promise<void> {
  await apiClient.post(`${A}/staff/${id}/reset-password/`, { password });
}
