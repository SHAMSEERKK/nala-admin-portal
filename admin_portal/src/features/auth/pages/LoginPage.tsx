import { ShieldCheck, Sparkles } from "lucide-react";

import { brand } from "@/config/brand";
import { LoginForm } from "@/features/auth/components/LoginForm";

export function LoginPage() {
  return (
    <div className="w-full max-w-[420px]">
      {/* Brand mark for small screens, where the imagery panel is hidden. */}
      <div className="mb-8 flex items-center gap-3 lg:hidden">
        <span className="bg-brand-900 text-gold-500 grid size-10 place-items-center rounded-xl">
          <Sparkles className="size-5" strokeWidth={2.4} aria-hidden="true" />
        </span>
        <div>
          <strong className="text-ink block text-lg leading-tight">
            {brand.name}
            <span className="text-gold-600">.</span> {brand.product}
          </strong>
          <small className="text-muted block text-[0.62rem] font-semibold tracking-[0.18em] uppercase">
            {brand.tagline}
          </small>
        </div>
      </div>

      <div className="border-line bg-surface shadow-card rounded-2xl border p-6 sm:p-9">
        <h1 className="text-ink text-[1.65rem] font-bold tracking-tight">Welcome back</h1>
        <p className="text-muted mt-1.5 mb-7 text-sm">
          Sign in to the {brand.fullName} portal to manage your restaurants.
        </p>
        <LoginForm />
      </div>

      <p className="text-muted mt-6 flex items-center justify-center gap-1.5 text-xs">
        <ShieldCheck className="size-3.5" aria-hidden="true" />
        Access is restricted to authorised staff.
      </p>
    </div>
  );
}
