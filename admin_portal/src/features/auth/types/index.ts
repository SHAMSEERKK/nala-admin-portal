/** Mirrors AdminUserSerializer in backend/apps/accounts/auth/serializers.py. */
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  is_active: boolean;
  is_staff: boolean;
  is_superuser: boolean;
  /** Signed in with a temporary password: nothing works until they choose their own. */
  must_change_password: boolean;
  access: UserAccess;
}

/** What this person may do (docs/architecture/rbac.md). */
export interface UserAccess {
  /** Permission codes held at every branch. */
  central: string[];
  /** By branch id: every code that applies there (central ones included) and role names. */
  branches: Record<string, { permissions: string[]; roles: string[] }>;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginResponse {
  access: string;
  user: AdminUser;
}
