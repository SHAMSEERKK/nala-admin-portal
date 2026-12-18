/**
 * The single HTTP client for the Admin Portal.
 *
 * - Attaches `Authorization: Bearer <access>` from memory.
 * - Attaches `X-CSRFToken` to unsafe requests (fetched once from the backend).
 * - On 401, refreshes the access token once (shared by all concurrent requests) and
 *   retries; if the refresh fails the session is ended and listeners are notified.
 *
 * - Attaches `X-Branch-ID` (the branch chosen in the selector) to admin requests.
 */
import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";

import { accessTokenStore } from "@/services/auth-token";
import { activeBranchStore, BRANCH_HEADER } from "@/services/branch-store";

const UNSAFE_METHODS = new Set(["post", "put", "patch", "delete"]);
const CSRF_URL = "/admin/auth/csrf/";
const REFRESH_URL = "/admin/auth/refresh/";

export const apiClient = axios.create({
  baseURL: `${import.meta.env.VITE_API_BASE_URL}/v1`,
  timeout: 15_000,
  withCredentials: true,
  headers: { Accept: "application/json" },
});

// --- CSRF ------------------------------------------------------------------------------

let csrfToken: string | null = null;
let csrfRequest: Promise<string> | null = null;

async function getCsrfToken(): Promise<string> {
  if (csrfToken) return csrfToken;
  csrfRequest ??= apiClient
    .get<{ csrfToken: string }>(CSRF_URL, { skipAuthRefresh: true })
    .then((response) => {
      csrfToken = response.data.csrfToken;
      return csrfToken;
    })
    .finally(() => {
      csrfRequest = null;
    });
  return csrfRequest;
}

function isCsrfFailure(error: AxiosError): boolean {
  const data = error.response?.data as { detail?: unknown } | undefined;
  return (
    error.response?.status === 403 &&
    typeof data?.detail === "string" &&
    data.detail.startsWith("CSRF failed")
  );
}

// --- Session expiry notifications ------------------------------------------------------

type Listener = () => void;
const sessionExpiredListeners = new Set<Listener>();

/** Subscribe to "the session can no longer be refreshed". Returns an unsubscribe fn. */
export function onSessionExpired(listener: Listener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

// --- Refused requests ------------------------------------------------------------------

const forbiddenListeners = new Set<Listener>();

/** Subscribe to "the server refused a request" (403): the person's access may have changed. */
export function onForbidden(listener: Listener): () => void {
  forbiddenListeners.add(listener);
  return () => {
    forbiddenListeners.delete(listener);
  };
}

// --- Token refresh (single flight) ------------------------------------------------------

let refreshRequest: Promise<string> | null = null;

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one call. */
export function refreshAccessToken(): Promise<string> {
  refreshRequest ??= apiClient
    .post<{ access: string }>(REFRESH_URL, null, { skipAuthRefresh: true })
    .then((response) => {
      accessTokenStore.set(response.data.access);
      return response.data.access;
    })
    .finally(() => {
      refreshRequest = null;
    });
  return refreshRequest;
}

// --- Interceptors -----------------------------------------------------------------------

apiClient.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const token = accessTokenStore.get();
  if (token && !config.headers.has("Authorization")) {
    config.headers.set("Authorization", `Bearer ${token}`);
  }
  // Branch context for every admin endpoint except authentication. The backend ignores
  // it where a resource is not branch-owned and requires it where it is.
  const branchId = activeBranchStore.get();
  const url = config.url ?? "";
  if (
    branchId &&
    url.startsWith("/admin/") &&
    !url.startsWith("/admin/auth/") &&
    !config.headers.has(BRANCH_HEADER)
  ) {
    config.headers.set(BRANCH_HEADER, branchId);
  }
  if (config.url !== CSRF_URL && UNSAFE_METHODS.has((config.method ?? "get").toLowerCase())) {
    config.headers.set("X-CSRFToken", await getCsrfToken());
  }
  return config;
});

apiClient.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error: unknown) => {
    if (!(error instanceof AxiosError) || !error.config) throw error;
    const config = error.config;

    if (isCsrfFailure(error) && !config._csrfRetried) {
      csrfToken = null;
      config._csrfRetried = true;
      config.headers.delete("X-CSRFToken");
      return apiClient(config);
    }

    if (error.response?.status === 403) {
      forbiddenListeners.forEach((listener) => {
        listener();
      });
    }

    if (error.response?.status !== 401 || config.skipAuthRefresh || config._authRetried) {
      throw error;
    }

    config._authRetried = true;
    try {
      const token = await refreshAccessToken();
      config.headers.set("Authorization", `Bearer ${token}`);
    } catch {
      accessTokenStore.clear();
      sessionExpiredListeners.forEach((listener) => {
        listener();
      });
      throw error;
    }
    return apiClient(config);
  },
);

/** Test-only: reset module state between tests. */
export function __resetApiClientState(): void {
  csrfToken = null;
  csrfRequest = null;
  refreshRequest = null;
  sessionExpiredListeners.clear();
  forbiddenListeners.clear();
  accessTokenStore.clear();
  activeBranchStore.clear();
}
