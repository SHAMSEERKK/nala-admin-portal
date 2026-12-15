import { ArrowRight } from "lucide-react";
import { Link } from "react-router";

import { Card, CardHeader } from "@/components/ui/Card";
import { allowedSections } from "@/config/navigation";
import { useAccess } from "@/providers/access-context";

export function QuickAccess() {
  const { can } = useAccess();
  const modules = allowedSections(can)
    .filter((section) => section.id !== "overview")
    .flatMap((section) => section.items);
  if (modules.length === 0) return null;

  return (
    <Card>
      <CardHeader title="Quick access" description="Jump to the modules you can use" />
      <ul className="grid gap-2 p-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {modules.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.id}>
              <Link
                to={item.children?.[0]?.path ?? item.path}
                className="group border-line hover:border-brand-700/30 hover:bg-brand-50/50 flex items-center gap-3 rounded-xl border p-3 transition-colors"
              >
                <span className="bg-brand-50 text-brand-700 group-hover:bg-brand-900 group-hover:text-gold-500 grid size-9 shrink-0 place-items-center rounded-lg transition-colors">
                  <Icon className="size-[1.05rem]" aria-hidden="true" />
                </span>
                <span className="text-ink min-w-0 flex-1 truncate text-[0.82rem] font-semibold">
                  {item.label}
                </span>
                <ArrowRight
                  className="text-muted size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden="true"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
