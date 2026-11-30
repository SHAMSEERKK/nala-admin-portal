import { isRouteErrorResponse, useRouteError } from "react-router";

import { FullPageError } from "@/components/feedback/FullPageError";

export function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${String(error.status)} ${error.statusText}`
    : "Something went wrong while loading this page.";

  return (
    <FullPageError
      title="Unexpected error"
      message={message}
      onRetry={() => {
        window.location.reload();
      }}
    />
  );
}
