import { AxiosError } from "axios";

import type { AdminUser, LoginCredentials, LoginResponse } from "@/features/auth/types";
import { apiClient, refreshAccessToken } from "@/services/api-client";
import { accessTokenStore } from "@/services/auth-token";

const AUTH = "/admin/auth";

export async function login(credentials: LoginCredentials): Promise<AdminUser> {
  const { data } = await apiClient.post<LoginResponse>(`${AUTH}/login/`, credentials, {
    skipAuthRefresh: true,
  });
  accessTokenStore.set(data.access);
  return data.user;
}

export async function fetchCurrentUser(): Promise<AdminUser> {
  const { data } = await apiClient.get<AdminUser>(`${AUTH}/me/`);
  return data;
}

/**
 * Restores a session after a page load using the HttpOnly refresh cookie.
 * Resolves to null when there is no valid session (not an error).
 */
export async function restoreSession(): Promise<AdminUser | null> {
  try {
    await refreshAccessToken();
  } catch (error) {
    if (error instanceof AxiosError && error.response?.status === 401) return null;
    throw error;
  }
  return fetchCurrentUser();
}

export async function logout(): Promise<void> {
  try {
    await apiClient.post(`${AUTH}/logout/`, null, { skipAuthRefresh: true });
  } finally {
    accessTokenStore.clear();
  }
}

export type LoginErrorKind = "invalid" | "throttled" | "network" | "unknown";

export function classifyLoginError(error: unknown): LoginErrorKind {
  if (!(error instanceof AxiosError)) return "unknown";
  if (!error.response) return "network";
  if (error.response.status === 400 || error.response.status === 401) return "invalid";
  if (error.response.status === 429) return "throttled";
  return "unknown";
}
