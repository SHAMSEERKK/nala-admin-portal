import { useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface TooltipProps {
  label: string;
  /** Tooltip is only rendered when enabled (e.g. collapsed sidebar). */
  enabled?: boolean;
  children: (handlers: TooltipHandlers) => ReactElement;
}

export interface TooltipHandlers {
  onMouseEnter: (event: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave: () => void;
  onFocus: (event: React.FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
}

/**
 * Right-side tooltip rendered in a portal with fixed positioning, so it is not clipped
 * by the scrollable sidebar.
 */
export function Tooltip({ label, enabled = true, children }: TooltipProps): ReactNode {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  const show = (element: HTMLElement) => {
    if (!enabled) return;
    const rect = element.getBoundingClientRect();
    setPosition({ top: rect.top + rect.height / 2, left: rect.right + 10 });
  };
  const hide = () => {
    setPosition(null);
  };

  return (
    <>
      {children({
        onMouseEnter: (e) => {
          show(e.currentTarget);
        },
        onMouseLeave: hide,
        onFocus: (e) => {
          show(e.currentTarget);
        },
        onBlur: hide,
      })}
      {enabled &&
        position &&
        createPortal(
          <span
            role="tooltip"
            style={{ top: position.top, left: position.left }}
            className="bg-ink shadow-popover pointer-events-none fixed z-50 -translate-y-1/2 rounded-md px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-white"
          >
            {label}
          </span>,
          document.body,
        )}
    </>
  );
}
