import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";

import { ToastContext, type ToastTone } from "@/components/ui/toast-context";
import { cn } from "@/utils/cn";

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

const icons = { success: CircleCheck, error: CircleAlert, info: Info };
const tones = {
  success: "border-success-700/20 bg-success-50 text-success-700",
  error: "border-danger-600/25 bg-danger-50 text-danger-700",
  info: "border-info-700/20 bg-info-50 text-info-700",
};

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((items) => items.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (message: string, tone: ToastTone = "success") => {
      const id = nextId++;
      setToasts((items) => [...items.slice(-3), { id, tone, message }]);
      window.setTimeout(
        () => {
          dismiss(id);
        },
        tone === "error" ? 8000 : 4500,
      );
    },
    [dismiss],
  );

  const value = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col items-end gap-2"
      >
        {toasts.map((t) => {
          const Icon = icons[t.tone];
          return (
            <div
              key={t.id}
              role={t.tone === "error" ? "alert" : "status"}
              className={cn(
                "shadow-popover pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium",
                tones[t.tone],
              )}
            >
              <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p className="flex-1">{t.message}</p>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => {
                  dismiss(t.id);
                }}
                className="-mr-1 rounded opacity-70 hover:opacity-100"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext>
  );
}
