/** Mirrors AdminUserSerializer in backend/apps/accounts/auth/serializers.py. */
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  is_active: boolean;
  is_staff: boolean;
  is_superuser: boolean;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginResponse {
  access: string;
  user: AdminUser;
}
