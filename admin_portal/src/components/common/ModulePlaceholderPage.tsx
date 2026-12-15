import { Construction } from "lucide-react";
import { NavLink } from "react-router";

import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { visibleChildren, type NavChild, type NavItem } from "@/config/navigation";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import { cn } from "@/utils/cn";

interface ModulePlaceholderPageProps {
  item: NavItem;
  child?: NavChild;
}

/**
 * Shared page for every module route that is not built yet. Driven entirely by the
 * navigation config, so adding a menu entry automatically gives it a valid page.
 */
export function ModulePlaceholderPage({ item, child }: ModulePlaceholderPageProps) {
  const Icon = item.icon;
  const title = child?.label ?? item.label;
  const { activeBranch } = useBranch();
  const { can } = useAccess();
  const pages = visibleChildren(item).filter((c) => can(c.permission ?? item.permission));

  return (
    <>
      <PageHeader
        {...(child ? { eyebrow: item.label } : {})}
        title={title}
        description={item.description}
      />

      <Card className="overflow-hidden">
        <div className="flex flex-col items-center px-6 py-14 text-center sm:py-20">
          <span className="bg-brand-50 text-brand-700 relative mb-5 grid size-16 place-items-center rounded-2xl">
            <Icon className="size-7" aria-hidden="true" />
            <span className="bg-gold-500 text-brand-900 absolute -right-1.5 -bottom-1.5 grid size-7 place-items-center rounded-full ring-4 ring-white">
              <Construction className="size-3.5" aria-hidden="true" />
            </span>
          </span>
          <Badge tone="gold">Planned for a future phase</Badge>
          <h2 className="text-ink mt-3 text-lg font-bold">{title} isn&apos;t available yet</h2>
          <p className="text-muted mt-1.5 max-w-md text-sm">
            This part of {item.label} will be built in an upcoming phase. When it is, this page will
            show data for <strong className="text-ink">{activeBranch.name}</strong>, the currently
            selected branch.
          </p>
        </div>

        {pages.length > 1 && (
          <div className="border-line bg-surface-muted border-t px-5 py-4">
            <p className="text-muted mb-2.5 text-[0.68rem] font-bold tracking-[0.12em] uppercase">
              Pages in {item.label}
            </p>
            <ul className="flex flex-wrap gap-2">
              {pages.map((c) => (
                <li key={c.id}>
                  <NavLink
                    to={c.path}
                    className={({ isActive }) =>
                      cn(
                        "inline-block rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                        isActive
                          ? "border-brand-900 bg-brand-900 text-white"
                          : "border-line bg-surface text-ink-soft hover:border-brand-700/40",
                      )
                    }
                  >
                    {c.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </>
  );
}
