import { Sparkles } from "lucide-react";
import { Outlet } from "react-router";

import loginHall from "@/assets/login-hall.jpg";
import { brand } from "@/config/brand";

/** Split-screen layout for guest pages: imagery + brand on the left, form on the right. */
export function AuthLayout() {
  return (
    <div className="bg-canvas flex min-h-dvh">
      <aside className="bg-brand-900 relative hidden w-[46%] max-w-[760px] overflow-hidden lg:block">
        <img
          src={loginHall}
          alt=""
          className="absolute inset-0 size-full object-cover opacity-45"
        />
        <div className="from-brand-950/95 via-brand-900/70 to-brand-900/40 absolute inset-0 bg-gradient-to-t" />
        <div className="relative flex h-full flex-col justify-between p-10 text-white xl:p-14">
          <div className="flex items-center gap-3">
            <span className="bg-gold-500 text-brand-900 grid size-10 place-items-center rounded-xl">
              <Sparkles className="size-5" strokeWidth={2.4} aria-hidden="true" />
            </span>
            <div>
              <strong className="block text-lg leading-tight">
                {brand.name}
                <span className="text-gold-500">.</span> {brand.product}
              </strong>
              <small className="block text-[0.62rem] font-semibold tracking-[0.14em] whitespace-nowrap text-[#c9dbd0] uppercase">
                {brand.tagline}
              </small>
            </div>
          </div>
          <div className="max-w-md">
            <p className="text-gold-500 text-xs font-bold tracking-[0.16em] uppercase">
              Admin portal
            </p>
            <h2 className="mt-3 text-3xl leading-tight font-bold tracking-tight xl:text-4xl">
              Every branch, one place to run it.
            </h2>
            <p className="mt-4 text-[0.95rem] leading-relaxed text-[#d6e3db]">
              Orders, reservations, menus, stock and staff, managed from a single portal for your
              whole restaurant group.
            </p>
          </div>
        </div>
      </aside>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-8">
        <Outlet />
      </main>
    </div>
  );
}
