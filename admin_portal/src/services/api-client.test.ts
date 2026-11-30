import {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetApiClientState,
  apiClient,
  onSessionExpired,
  refreshAccessToken,
} from "@/services/api-client";
import { accessTokenStore } from "@/services/auth-token";
import { activeBranchStore } from "@/services/branch-store";

type Handler = (config: InternalAxiosRequestConfig) => Promise<AxiosResponse>;

function respond(config: InternalAxiosRequestConfig, status: number, data: unknown) {
  const response: AxiosResponse = {
    data,
    status,
    statusText: String(status),
    headers: {},
    config,
  };
  if (status >= 400) {
    return Promise.reject(
      new AxiosError(`HTTP ${String(status)}`, "ERR_BAD_REQUEST", config, null, response),
    );
  }
  return Promise.resolve(response);
}

let calls: InternalAxiosRequestConfig[] = [];

function useAdapter(handler: Handler) {
  apiClient.defaults.adapter = (config) => {
    calls.push(config);
    return handler(config);
  };
}

const authHeader = (c: InternalAxiosRequestConfig) =>
  AxiosHeaders.from(c.headers).get("Authorization");

describe("api-client", () => {
  beforeEach(() => {
    __resetApiClientState();
    calls = [];
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("attaches the in-memory access token and a CSRF token on unsafe requests", async () => {
    accessTokenStore.set("access-1");
    useAdapter((c) =>
      c.url === "/admin/auth/csrf/"
        ? respond(c, 200, { csrfToken: "csrf-1" })
        : respond(c, 200, {}),
    );

    await apiClient.post("/admin/things/", {});

    const post = calls.find((c) => c.url === "/admin/things/");
    expect(post).toBeDefined();
    if (!post) return;
    expect(authHeader(post)).toBe("Bearer access-1");
    expect(AxiosHeaders.from(post.headers).get("X-CSRFToken")).toBe("csrf-1");
  });

  it("sends X-Branch-ID on admin requests but never on auth requests", async () => {
    activeBranchStore.set("82cfd0d5-2065-4463-a6cd-a7a7373e5ba8");
    useAdapter((c) => respond(c, 200, {}));

    await apiClient.get("/admin/dashboard/summary/");
    await apiClient.get("/admin/auth/me/");

    const branchHeader = (url: string) => {
      const call = calls.find((c) => c.url === url);
      return call ? AxiosHeaders.from(call.headers).get("X-Branch-ID") : "missing call";
    };
    expect(branchHeader("/admin/dashboard/summary/")).toBe("82cfd0d5-2065-4463-a6cd-a7a7373e5ba8");
    expect(branchHeader("/admin/auth/me/")).toBeUndefined();
  });

  it("refreshes once for concurrent 401s and retries every request", async () => {
    accessTokenStore.set("expired");
    useAdapter((c) => {
      if (c.url === "/admin/auth/csrf/") return respond(c, 200, { csrfToken: "csrf" });
      if (c.url === "/admin/auth/refresh/") return respond(c, 200, { access: "fresh" });
      return authHeader(c) === "Bearer fresh"
        ? respond(c, 200, { ok: c.url })
        : respond(c, 401, {});
    });

    const results = await Promise.all([
      apiClient.get("/admin/a/"),
      apiClient.get("/admin/b/"),
      apiClient.get("/admin/c/"),
    ]);

    expect(results.map((r) => (r.data as { ok: string }).ok)).toEqual([
      "/admin/a/",
      "/admin/b/",
      "/admin/c/",
    ]);
    expect(calls.filter((c) => c.url === "/admin/auth/refresh/")).toHaveLength(1);
    expect(accessTokenStore.get()).toBe("fresh");
  });

  it("ends the session (once, no loop) when the refresh token is rejected", async () => {
    accessTokenStore.set("expired");
    const listener = vi.fn();
    onSessionExpired(listener);
    useAdapter((c) => {
      if (c.url === "/admin/auth/csrf/") return respond(c, 200, { csrfToken: "csrf" });
      return respond(c, 401, { detail: "expired" });
    });

    await expect(apiClient.get("/admin/a/")).rejects.toBeInstanceOf(AxiosError);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(accessTokenStore.get()).toBeNull();
    expect(calls.filter((c) => c.url === "/admin/auth/refresh/")).toHaveLength(1);
  });

  it("does not try to refresh for requests that opt out", async () => {
    useAdapter((c) => respond(c, 401, {}));

    await expect(apiClient.get("/admin/x/", { skipAuthRefresh: true })).rejects.toBeInstanceOf(
      AxiosError,
    );

    expect(calls).toHaveLength(1);
  });

  it("shares a single refresh call between concurrent callers", async () => {
    useAdapter((c) =>
      c.url === "/admin/auth/csrf/"
        ? respond(c, 200, { csrfToken: "csrf" })
        : respond(c, 200, { access: "new" }),
    );

    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()]);

    expect(a).toBe("new");
    expect(b).toBe("new");
    expect(calls.filter((c) => c.url === "/admin/auth/refresh/")).toHaveLength(1);
  });

  it("re-fetches the CSRF token once if the server rejects it", async () => {
    let csrfFetches = 0;
    useAdapter((c) => {
      if (c.url === "/admin/auth/csrf/") {
        csrfFetches += 1;
        return respond(c, 200, { csrfToken: `csrf-${String(csrfFetches)}` });
      }
      const token = AxiosHeaders.from(c.headers).get("X-CSRFToken");
      return token === "csrf-2"
        ? respond(c, 204, null)
        : respond(c, 403, { detail: "CSRF failed: token incorrect." });
    });

    await apiClient.post("/admin/auth/logout/", null);

    expect(csrfFetches).toBe(2);
  });
});
