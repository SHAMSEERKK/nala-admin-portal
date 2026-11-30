import { CircleAlert, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/Button";

interface FullPageErrorProps {
  title: string;
  message: string;
  onRetry?: () => void;
}

export function FullPageError({ title, message, onRetry }: FullPageErrorProps) {
  return (
    <main className="bg-canvas grid min-h-dvh place-items-center p-6">
      <div role="alert" className="max-w-sm text-center">
        <span className="bg-danger-50 text-danger-700 mx-auto mb-4 grid size-12 place-items-center rounded-xl">
          <CircleAlert className="size-6" aria-hidden="true" />
        </span>
        <h1 className="text-ink text-lg font-bold">{title}</h1>
        <p className="text-muted mt-1.5 text-sm">{message}</p>
        {onRetry && (
          <Button
            className="mt-5"
            variant="secondary"
            icon={<RefreshCw className="size-4" aria-hidden="true" />}
            onClick={onRetry}
          >
            Try again
          </Button>
        )}
      </div>
    </main>
  );
}
