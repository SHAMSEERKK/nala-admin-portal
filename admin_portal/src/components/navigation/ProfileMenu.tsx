import { ChevronDown, KeyRound, LogOut } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { Overlay } from "@/components/ui/Overlay";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/toast-context";
import { ChangePasswordForm } from "@/features/auth/components/ChangePasswordForm";
import { useDismiss } from "@/hooks/useDismiss";
import { useAccess } from "@/providers/access-context";
import { useAuth } from "@/providers/auth-context";
import { cn } from "@/utils/cn";

export function ProfileMenu() {
  const { user, signOut } = useAuth();
  const { roles } = useAccess();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useDismiss(open, close, containerRef, triggerRef);

  useEffect(() => {
    if (open) firstItemRef.current?.focus();
  }, [open]);

  if (!user) return null;
  const roleLabel = user.is_superuser ? "Super Admin" : roles.join(", ") || "No role here";

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((v) => !v);
        }}
        className="hover:bg-canvas flex items-center gap-2.5 rounded-xl py-1.5 pr-2 pl-1.5 transition-colors"
      >
        <Avatar name={user.name} />
        <span className="hidden text-left md:block">
          <span className="text-ink block max-w-40 truncate text-[0.8rem] font-bold">
            {user.name}
          </span>
          <span className="text-muted block max-w-40 truncate text-[0.7rem]">{roleLabel}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn("text-muted size-4 transition-transform", open && "rotate-180")}
        />
        <span className="sr-only">Account menu</span>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Account"
          className="border-line bg-surface shadow-popover absolute top-full right-0 z-30 mt-2 w-64 rounded-xl border p-1.5"
        >
          <div className="border-line mb-1 border-b px-3 pt-2 pb-3">
            <p className="text-ink truncate text-sm font-bold">{user.name}</p>
            <p className="text-muted truncate text-xs">{user.email}</p>
            <p className="text-brand-700 mt-1.5 text-[0.68rem] font-bold tracking-wide uppercase">
              {roleLabel}
            </p>
          </div>
          <button
            ref={firstItemRef}
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setChangingPassword(true);
            }}
            className="text-ink-soft hover:bg-canvas focus:bg-canvas flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-semibold outline-none"
          >
            <KeyRound className="size-4" aria-hidden="true" />
            Change password
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={signingOut}
            onClick={() => {
              void handleSignOut();
            }}
            className="text-danger-700 hover:bg-danger-50 focus:bg-danger-50 flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-semibold outline-none disabled:opacity-60"
          >
            {signingOut ? <Spinner /> : <LogOut className="size-4" aria-hidden="true" />}
            Sign out
          </button>
        </div>
      )}
      <Overlay
        open={changingPassword}
        size="sm"
        title="Change password"
        description="Signs you out on your other devices."
        onClose={() => {
          setChangingPassword(false);
        }}
      >
        <ChangePasswordForm
          onDone={() => {
            setChangingPassword(false);
            toast.show("Password changed");
          }}
        />
      </Overlay>
    </div>
  );
}
