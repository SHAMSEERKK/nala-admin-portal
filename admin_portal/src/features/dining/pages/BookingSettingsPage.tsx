import { CalendarDays, CalendarRange, ChevronRight, ListChecks } from "lucide-react";
import { useCallback, useState, type ComponentType } from "react";
import { Link } from "react-router";

import { PageHeader } from "@/components/ui/PageHeader";
import {
  BookingRulesForm,
  type PreviewChanges,
} from "@/features/dining/components/config/BookingRulesForm";
import { SlotPreview } from "@/features/dining/components/config/SlotPreview";
import { useBranch } from "@/providers/branch-context";

const LINKS: {
  to: string;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}[] = [
  {
    to: "/tables/weekly-schedule",
    title: "Weekly Schedule",
    description: "Recurring opening hours for each weekday.",
    icon: CalendarRange,
  },
  {
    to: "/tables/calendar",
    title: "Calendar & Overrides",
    description: "Holidays, closures and special hours on dates.",
    icon: CalendarDays,
  },
  {
    to: "/tables/booking-rules",
    title: "Booking Rules",
    description: "Breakfast, lunch or dinner intervals and durations.",
    icon: ListChecks,
  },
];

/** Branch booking settings with a live preview of the generated time slots. */
export function BookingSettingsPage() {
  const { activeBranch } = useBranch();
  const [changes, setChanges] = useState<PreviewChanges>({});
  const onPreviewChange = useCallback((next: PreviewChanges) => {
    setChanges(next);
  }, []);

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Booking Settings"
        description={`Booking intervals, dining durations and allocation for ${activeBranch.name}. Times are in ${activeBranch.timezone}.`}
      />
      <nav aria-label="Schedule pages" className="mb-6 grid gap-3 sm:grid-cols-3">
        {LINKS.map(({ to, title, description, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="rounded-card border-line bg-surface shadow-card hover:border-brand-700/40 focus-visible:ring-brand-700/30 group flex items-center gap-3 border p-4 outline-none focus-visible:ring-4"
          >
            <span className="bg-brand-50 text-brand-700 grid size-10 shrink-0 place-items-center rounded-xl">
              <Icon className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="text-ink block text-sm font-bold">{title}</span>
              <span className="text-muted block text-xs">{description}</span>
            </span>
            <ChevronRight
              className="text-muted group-hover:text-brand-700 size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        ))}
      </nav>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <BookingRulesForm key={`form-${activeBranch.id}`} onPreviewChange={onPreviewChange} />
        <SlotPreview key={`preview-${activeBranch.id}`} changes={changes} />
      </div>
    </>
  );
}
