import {
  Ban,
  CalendarCheck,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  Clock,
  Hourglass,
  Sparkles,
  UserCheck,
  UserX,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import type { ReservationStatus, TableState } from "@/features/dining/types";

/** Single source of truth for status colours. Always shown with an icon and a label. */
export const TABLE_STATE_STYLE: Record<
  TableState,
  { label: string; icon: LucideIcon; badge: string; card: string; dot: string }
> = {
  available: {
    label: "Available",
    icon: CircleCheck,
    badge: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
    card: "border-emerald-300 bg-emerald-50/60",
    dot: "bg-emerald-500",
  },
  reserved: {
    label: "Reserved",
    icon: CalendarCheck,
    badge: "bg-blue-50 text-blue-800 ring-blue-600/20",
    card: "border-blue-300 bg-blue-50/60",
    dot: "bg-blue-500",
  },
  occupied: {
    label: "Occupied",
    icon: UserCheck,
    badge: "bg-violet-50 text-violet-800 ring-violet-600/20",
    card: "border-violet-300 bg-violet-50/60",
    dot: "bg-violet-500",
  },
  pending: {
    label: "Pending / hold",
    icon: Hourglass,
    badge: "bg-amber-50 text-amber-900 ring-amber-600/25",
    card: "border-amber-300 bg-amber-50/60",
    dot: "bg-amber-500",
  },
  cleaning: {
    label: "Cleaning",
    icon: Sparkles,
    badge: "bg-cyan-50 text-cyan-900 ring-cyan-600/25",
    card: "border-cyan-300 bg-cyan-50/60",
    dot: "bg-cyan-500",
  },
  blocked: {
    label: "Maintenance / blocked",
    icon: Wrench,
    badge: "bg-red-50 text-red-800 ring-red-600/20",
    card: "border-red-300 bg-red-50/60",
    dot: "bg-red-500",
  },
  inactive: {
    label: "Unavailable",
    icon: CircleSlash,
    badge: "bg-slate-100 text-slate-700 ring-slate-500/20",
    card: "border-slate-300 bg-slate-50",
    dot: "bg-slate-400",
  },
};

export const RESERVATION_STATUS_STYLE: Record<
  ReservationStatus,
  { label: string; icon: LucideIcon; badge: string; bar: string }
> = {
  pending_approval: {
    label: "Pending approval",
    icon: Hourglass,
    badge: "bg-amber-50 text-amber-900 ring-amber-600/25",
    bar: "bg-amber-100 border-amber-400 text-amber-950",
  },
  held: {
    label: "Held",
    icon: Clock,
    badge: "bg-amber-50 text-amber-900 ring-amber-600/25",
    bar: "bg-amber-100 border-amber-400 text-amber-950",
  },
  confirmed: {
    label: "Confirmed",
    icon: CalendarCheck,
    badge: "bg-blue-50 text-blue-800 ring-blue-600/20",
    bar: "bg-blue-100 border-blue-400 text-blue-950",
  },
  checked_in: {
    label: "Checked in",
    icon: UserCheck,
    badge: "bg-violet-50 text-violet-800 ring-violet-600/20",
    bar: "bg-violet-100 border-violet-400 text-violet-950",
  },
  completed: {
    label: "Completed",
    icon: CircleCheck,
    badge: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
    bar: "bg-emerald-50 border-emerald-300 text-emerald-900",
  },
  cancelled: {
    label: "Cancelled",
    icon: XCircle,
    badge: "bg-slate-100 text-slate-700 ring-slate-500/20",
    bar: "bg-slate-100 border-slate-300 text-slate-700",
  },
  rejected: {
    label: "Rejected",
    icon: Ban,
    badge: "bg-slate-100 text-slate-700 ring-slate-500/20",
    bar: "bg-slate-100 border-slate-300 text-slate-700",
  },
  no_show: {
    label: "No-show",
    icon: UserX,
    badge: "bg-red-50 text-red-800 ring-red-600/20",
    bar: "bg-red-50 border-red-300 text-red-900",
  },
  expired: {
    label: "Expired",
    icon: CircleDashed,
    badge: "bg-slate-100 text-slate-700 ring-slate-500/20",
    bar: "bg-slate-100 border-slate-300 text-slate-700",
  },
};

export const SOURCE_LABEL = {
  website: "Website",
  admin: "Admin",
  phone: "Phone",
  walk_in: "Walk-in",
} as const;

export const BLOCK_REASON_LABEL = {
  maintenance: "Maintenance",
  cleaning: "Cleaning",
  private_event: "Private event",
  operational: "Operational",
  other: "Other",
} as const;

/** Guest details are optional for walk-ins; never show a blank or placeholder name. */
export const WALK_IN_GUEST = "Walk-in Guest";
export function guestName(name: string | null | undefined): string {
  return name?.trim() || WALK_IN_GUEST;
}
