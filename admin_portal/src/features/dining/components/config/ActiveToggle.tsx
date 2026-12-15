import type { Permission } from "@/config/permissions";
import { useAllowed } from "@/providers/access-context";
import { cn } from "@/utils/cn";

/** Compact on/off switch for list rows; the accessible name says what it controls. */
export function ActiveToggle({
  checked,
  label,
  disabled,
  onChange,
  allow,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  /** Read-only for people without this permission at the active branch. */
  allow?: Permission;
}) {
  const allowed = useAllowed(allow);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled === true || !allowed}
      onClick={() => {
        onChange(!checked);
      }}
      className={cn(
        "focus-visible:ring-brand-700/30 relative h-6 w-11 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-4 disabled:opacity-50",
        checked ? "bg-brand-700" : "bg-line-strong",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}
