import {
  CalendarClock,
  CalendarX2,
  CircleCheck,
  CircleSlash,
  PartyPopper,
  type LucideIcon,
} from "lucide-react";

import type { ScheduleSource } from "@/features/dining/types";

/** Calendar status colours: always paired with an icon and a text label. */
export const SOURCE_STYLE: Record<
  ScheduleSource,
  { label: string; icon: LucideIcon; chip: string; dot: string }
> = {
  weekly: {
    label: "Regular",
    icon: CircleCheck,
    chip: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
    dot: "bg-emerald-500",
  },
  special_hours: {
    label: "Special hours",
    icon: CalendarClock,
    chip: "bg-blue-50 text-blue-800 ring-blue-600/20",
    dot: "bg-blue-500",
  },
  holiday: {
    label: "Holiday",
    icon: PartyPopper,
    chip: "bg-red-50 text-red-800 ring-red-600/20",
    dot: "bg-red-500",
  },
  closed: {
    label: "Closed",
    icon: CalendarX2,
    chip: "bg-red-50 text-red-800 ring-red-600/20",
    dot: "bg-red-400",
  },
  none: {
    label: "No hours",
    icon: CircleSlash,
    chip: "bg-slate-100 text-slate-600 ring-slate-400/30",
    dot: "bg-slate-400",
  },
};
