import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";

import { AppProviders } from "@/app/providers";
import { routes } from "@/app/routes";
import { ALL_PERMISSIONS, type Permission } from "@/config/permissions";
import type { AdminUser } from "@/features/auth/types";
import { testBranches } from "@/test/fixtures";
import { QueryClient } from "@tanstack/react-query";

function accessWith(permissions: readonly string[], role: string): AdminUser["access"] {
  const here = { permissions: [...permissions], roles: [role] };
  return {
    central: [...permissions],
    branches: Object.fromEntries(testBranches.map((b) => [b.id, here])),
  };
}

export const testAdmin: AdminUser = {
  id: "7d5c1c1e-9a43-4c5b-9a59-6a8a8f6f0001",
  name: "Nala Admin",
  email: "nalaadmin@gmail.com",
  is_active: true,
  is_staff: true,
  is_superuser: true,
  must_change_password: false,
  access: accessWith(ALL_PERMISSIONS, "Super Admin"),
};

/** Someone with exactly `permissions`, at every test branch. */
export function staffWith(...permissions: Permission[]): AdminUser {
  return { ...testAdmin, is_superuser: false, access: accessWith(permissions, "Test Role") };
}

/** Renders the full app (providers + real routes) at the given path. */
export function renderApp(path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const utils = render(
    <AppProviders client={client}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...utils, router, user, client };
}
