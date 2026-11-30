import { initialsOf } from "@/utils/user";
import { cn } from "@/utils/cn";

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-gold-500 text-brand-900 grid size-9 shrink-0 place-items-center rounded-full text-xs font-extrabold",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
