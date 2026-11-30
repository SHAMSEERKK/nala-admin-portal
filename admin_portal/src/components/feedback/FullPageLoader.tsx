import { Spinner } from "@/components/ui/Spinner";

export function FullPageLoader({ label }: { label: string }) {
  return (
    <div role="status" className="bg-canvas grid min-h-dvh place-items-center">
      <div className="text-muted flex items-center gap-3 text-sm font-medium">
        <Spinner className="text-brand-700 size-5" />
        {label}
      </div>
    </div>
  );
}
