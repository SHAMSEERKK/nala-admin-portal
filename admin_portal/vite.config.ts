import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { configDefaults } from "vitest/config";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // In Docker the backend is reachable as http://backend:8000; locally on localhost.
  const proxyTarget = env.VITE_DEV_PROXY_TARGET ?? "http://localhost:8000";

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      host: true,
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": { target: proxyTarget, changeOrigin: true },
        // uploaded menu photos (the API returns /media/... paths)
        "/media": { target: proxyTarget, changeOrigin: true },
      },
      // File-change events don't reach some Docker VMs (Colima, Docker Desktop on some
      // setups) from bind mounts; polling makes hot reload reliable there.
      ...(env.VITE_USE_POLLING === "true" ? { watch: { usePolling: true, interval: 300 } } : {}),
    },
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      exclude: [...configDefaults.exclude, "e2e/**"],
      css: false,
      // Full click-through UI tests (forms, dialogs) can take a few seconds when all
      // files run in parallel; the 5 s default made them time out intermittently.
      testTimeout: 15_000,
    },
  };
});
