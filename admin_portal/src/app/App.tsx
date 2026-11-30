import { RouterProvider } from "react-router";

import { AppProviders } from "@/app/providers";
import { createQueryClient } from "@/app/query-client";
import { router } from "@/app/router";

const queryClient = createQueryClient();

export function App() {
  return (
    <AppProviders client={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
