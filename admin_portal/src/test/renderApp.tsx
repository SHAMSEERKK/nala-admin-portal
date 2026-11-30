import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";

import { AppProviders } from "@/app/providers";
import { routes } from "@/app/routes";
import type { AdminUser } from "@/features/auth/types";
import { QueryClient } from "@tanstack/react-query";

export const testAdmin: AdminUser = {
  id: "7d5c1c1e-9a43-4c5b-9a59-6a8a8f6f0001",
  name: "Nala Admin",
  email: "nalaadmin@gmail.com",
  is_active: true,
  is_staff: true,
  is_superuser: true,
};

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
