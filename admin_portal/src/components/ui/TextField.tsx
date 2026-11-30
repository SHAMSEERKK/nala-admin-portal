import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";

import { cn } from "@/utils/cn";

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
  icon?: ReactNode;
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function TextField({
  label,
  error,
  icon,
  trailing,
  className,
  id,
  ...rest
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;

  return (
    <div className={className}>
      <label htmlFor={inputId} className="text-ink mb-1.5 block text-[0.8rem] font-semibold">
        {label}
      </label>
      <div className="relative">
        {icon && (
          <span className="text-muted pointer-events-none absolute inset-y-0 left-3.5 flex items-center">
            {icon}
          </span>
        )}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            "rounded-control bg-surface text-ink placeholder:text-muted/70 h-12 w-full border text-[0.95rem] transition-colors outline-none",
            "focus:border-brand-700 focus:ring-brand-700/15 focus:ring-4",
            icon ? "pl-11" : "pl-3.5",
            trailing ? "pr-12" : "pr-3.5",
            error ? "border-danger-600" : "border-line-strong hover:border-brand-700/40",
          )}
          {...rest}
        />
        {trailing && (
          <span className="absolute inset-y-0 right-1.5 flex items-center">{trailing}</span>
        )}
      </div>
      {error && (
        <p id={errorId} className="text-danger-700 mt-1.5 text-xs font-medium">
          {error}
        </p>
      )}
    </div>
  );
}
