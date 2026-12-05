# Table management & reservations

Status: implemented. Backend: `backend/apps/dining`. Admin UI: `admin_portal/src/features/dining`. Customer site: `web_app/`.
This replaces the "seat-count per slot" design that was sketched in `database.md` §3.3.

## 1. Concepts

| Concept | Meaning |
|---|---|
| Table | Physical inventory. Has min/max capacity, a section, a shape, an online-booking flag, a "combinable" flag, active/archived status and an optional floor position. |
| Section | A configurable seating area per branch: Indoor, Outdoor, Family area, VIP, Private dining, Rooftop… |
| Combination | A predefined, physically valid set of tables with an *effective* capacity, which may differ from the sum of the tables. It is **not** inventory: booking it books every member table. |
| Reservation | A booking with a start and end time (UTC), a party size, a source and a status. It is linked to 0–n tables through `ReservationTable`. Zero tables happens only for a manager-override "overbooked" booking. |
| ReservationTable | One table assigned to a reservation, with `blocked_range = [start, end + cleaning buffer)`. |
| Block | Takes a single table out of availability for a period: maintenance, cleaning, private event, operational, other. |
| Booking settings | Per-branch rules. See §4. |
| Operating periods | Weekly opening periods, several per day allowed. Closing at or before opening means the period runs past midnight. **Special days** override a date: either closed, or with their own periods. |

All tables carry a `branch` foreign key. Every admin endpoint goes through `BranchScopedMixin`, which resolves `X-Branch-ID`, checks the user may access that branch, and filters every query by `request.branch`. A branch the user can't access returns 404.

## 2. Availability (computed on demand, never pre-created)

`services/availability.py` builds a **snapshot** for a branch and time window with two queries: the active reservation-table ranges and the active blocks. It then answers "is table X free for [start, end)?" in memory, so generating a whole day of slots costs the same as checking one.

Overlap rule (half-open ranges): `a.start < b.end AND a.end > b.start`. Both sides include the cleaning buffer.

```
existing 09:00–10:00, buffer 15 → occupies [09:00, 10:15)
request  10:00–11:00            → needs    [10:00, 11:15) → overlaps → unavailable
request  10:15–11:15            → needs    [10:15, 11:30) → free
request  08:00–08:50            → needs    [08:00, 09:05) → overlaps → unavailable (its own buffer)
```

Special cases:
- **Held and pending-approval bookings** stop counting once `hold_expires_at` passes. This is evaluated at read time, so it doesn't depend on the background job.
- **Overrun:** a checked-in party still seated past its end time keeps the table busy until now + 15 min + buffer, until staff press **Complete**. A table is never treated as free just because its scheduled end has passed.
- **Completion:** the table frees up at `completed_at + buffer`. This handles both early finishes and overruns.
- **Released bookings:** cancelled, rejected, no-show and expired bookings deactivate their table rows.

**Slots** (`services/slots.py`) are generated on request, never stored. The resolver (§2a) splits each operating period into **segments**, each with its own configuration (branch defaults or a booking rule). Start times step from each segment's start (the anchor, so an 11:15 opening gives 11:15, 11:30, …) by that segment's interval. A start is kept when the whole dining period fits the schedule: the closing policy, the service-period restriction and any closures. It is **available** when the allocation engine can seat the party for `[start, start + duration)` plus the new booking's own cleaning buffer. Every slot carries `id` (= `start_at`, an ISO instant with offset), `state`, `reason`/`reason_text`, `duration_minutes`, `cleaning_buffer_minutes`, `release_at` and `rule_name`. Online requests also apply the minimum advance time, the maximum advance days and the online group limit. Slots after midnight belong to the previous day's service.

**Gap-aware availability.** Availability checks the continuous free range of real tables, so a short gap between two bookings is offered whenever an *allowed* duration plus its buffer fits it and a grid start lands inside it. A requested duration is never silently shortened. Shorter durations appear only as explicit alternatives (§2b). Customers and walk-ins always book on the grid. Staff phone and admin bookings may use a custom start time; this is the authorised custom-time policy.

## 2a. Schedule resolution (`services/schedule.py`), rules and closures

One resolver is used by slots, availability, every booking path, the timeline, calendar, dashboard and the public API. For a branch and service date it resolves:

1. the branch IANA time zone (an invalid zone gives a 422 `invalid_branch_timezone`);
2. the weekly recurring periods for that weekday (`OperatingPeriod`; split hours allowed; `closes_at <= opens_at` means the period ends after midnight, the next day);
3. a **date override** (`SpecialOperatingDay`, kind `special_hours`), which *replaces* the weekly periods;
4. a **holiday or full-day closure** (`SpecialOperatingDay`, kind `holiday`/`closed`), which wins over everything;
5. **partial-day closures** (`ScheduleClosure`, kind `partial_closure`: nobody can book or be seated) and **online booking blocks** (kind `booking_block`: the website can't book; staff still can). These are removed from availability;
6. **booking rules** (`BookingRule`): date rule > weekday rule > every-day rule > branch defaults, evaluated at the booking's start time. Rules of the same level can't overlap on a shared day (422 `conflicting_rules`), so resolution is always unambiguous. Empty rule fields inherit the branch default. `restrict_to_period` makes bookings end inside the rule's window.

`ScheduleData` loads everything for a date range in four queries and resolves dates in memory. It can also resolve a *proposed* schedule (changed weekly hours, overrides or closures) without saving, which is what the impact previews use.

**Durations.** With flexible duration off, every booking lasts the default duration. With it on, only the configured `allowed_durations` are accepted, all within min to max, and they must include the default (422 `invalid_duration` lists the allowed values). Extensions and table reassignments keep the agreed booking. Rescheduling to a new time or length follows the current policy.

**Cleaning buffer snapshot.** Each reservation stores the `cleaning_buffer_minutes` (and `booking_rule_name`) that applied when it was booked. Its table rows' `blocked_range` already includes that buffer. Settings or rule changes therefore apply prospectively only. Closing policy: `dining_within_hours` (default) or `cleaning_within_hours` (the buffer must also end by closing time).

**Schedule changes vs existing bookings** (`services/schedule_admin.py`). Weekly hours, date overrides (holiday, close, special hours, restore) and partial closures are checked against every upcoming reservation using the resolver on the proposed schedule. Any conflict refuses the change with 409 `schedule_conflicts`, listing reference, guest, date, time, tables and the reason. Every mutation accepts `dry_run: true` and returns that preview without saving. Nothing is cancelled or moved automatically: staff reschedule or cancel the listed bookings, then apply. A weekday-scoped calendar change ("every Sunday") updates the weekly schedule; it never creates per-date rows. Online booking blocks never invalidate existing bookings.

**Schedule lock.** Bookings take a `FOR SHARE` lock on the branch's settings row and re-validate the schedule inside their transaction. Schedule changes take `FOR UPDATE` on that row. A booking can therefore never be confirmed against hours that are being closed at the same moment: whichever transaction commits second sees the other's result. Lock order is always settings row → reservation row → table rows (ascending id).

## 2b. Alternatives (`services/alternatives.py`)

When a request can't be met, or when asked, the same engine suggests: earlier and later start times on the same date with the same duration (nearest first); the same start with a shorter allowed duration (explicit); and other dates within `alternative_search_days`, with the same duration around the same time. Nothing is selected automatically. Admin responses add release times and rule names; public responses don't. Returned in 409 `no_availability` as `suggestions` (plus the older `alternatives` list), and by `GET availability/` and the public availability endpoint when nothing is free.

## 3. Allocation engine (`services/allocation.py`, pure functions)

Inputs: party size, time window, strategy, online flag, optional section, whether combinations are enabled, plus a reservation id and table ids to exclude (used when reassigning).

A table is eligible if it is active, not archived, online-enabled for online bookings, in the requested section (if any), fits `min_capacity ≤ guests ≤ max_capacity`, and is free for the whole window. A combination is eligible if `min_capacity ≤ guests ≤ capacity` and **every** member table is combinable, eligible and free. Only predefined combinations are ever considered, so the cost is O(tables + combinations).

Smart gap optimization (setting, on by default) is a secondary key inside each strategy. Among options that are equally good on capacity and table count, the one whose free gap the booking fills most tightly wins (least free time left before and after it on the table). A 30-minute booking therefore goes into T01's 30-minute gap rather than splitting T02's two free hours. Existing bookings are never moved, and it is a ranking heuristic only. Booking snapshots span the whole service day so the gaps are visible.

| Strategy | Ranking |
|---|---|
| **Single table priority** (default) | 1. Smallest fitting single table (an exact fit is the smallest possible); ties broken by display order, then code. 2. Otherwise the combination with the smallest capacity, then fewest tables, then priority, then id. |
| **Minimum wasted seats** | Single tables and combinations ranked together by unused seats, then number of tables, then priority (display order for tables), then a deterministic id. |

Worked example from the brief (6 guests; T1 = 8, T2 = 4, T3 = 2; T2+T3 = 6 allowed). Single table priority picks **T1**. Minimum wasted seats picks **T2+T3**, leaving T1 free.

Manually chosen tables (staff) must be either one table that fits or **exactly** an active combination.

## 4. Booking settings (per branch, defaults)

| Setting | Default | Notes |
|---|---|---|
| Slot interval | 15 min (new branches) | 5/10/15/20/30/45/60. How often a start time is offered |
| Dining duration | 60 min | Default length |
| Flexible duration | on; min 30, max 120; allowed 30/45/60/90/120 | Existing branches kept their default duration in the allowed list (migration 0003) |
| Cleaning buffer | 5 min (new branches) | 0 allowed; snapshotted per booking |
| Smart gap optimization | on | Ranking tie-breaker |
| Closing policy | dining must end by closing | Or dining + cleaning |
| Alternative search days | 7 | Other-date suggestions |
| Walk-in slot selection | manual (fixed) | Never auto-selected |
| Min advance / max advance | 60 min / 30 days | Online only (staff can book from now) |
| Min / max guests | 1 / 20 | |
| Max online guests | 6 | Group threshold: larger parties see "call the branch" (earlier decision) |
| Online booking enabled, combinations enabled | on, on | |
| Confirmation mode | **Hybrid** | Automatic, manual or hybrid; see §6 |
| Allocation strategy | Single table priority | |
| Checkout hold | 5 min | Customer flow |
| Pending-approval hold | 120 min | Manual mode: the request holds its table this long, then expires |
| Late-arrival grace / no-show grace | 15 / 30 min | No-show can be recorded only after the grace period |
| Cancellation policy | text | Shown to customers |

## 5. Concurrency: never two overlapping bookings on one physical table

Every operation that changes inventory follows **one protocol** (`services/reservations.py`). This covers online holds, admin, phone and walk-in bookings, reassignment, rescheduling, early check-in, combination bookings, blocks, and capacity or activation changes.

1. Choose candidate tables from an unlocked snapshot (cheap; may be out of date).
2. Inside a transaction, `SELECT … FOR UPDATE` the candidate **table rows in ascending id order**. Everyone locks in the same order, so lock-order deadlocks can't happen.
3. While holding the locks: expire stale holds on those tables, rebuild the snapshot for just those tables, and **re-check availability**. This is the authoritative check.
4. Write the reservation and its `ReservationTable` rows.

**Database safety net:** a GiST **exclusion constraint** on `ReservationTable (table WITH =, blocked_range WITH &&) WHERE is_active` makes an overlapping booking of a physical table impossible, whatever code path writes it.

If a race is lost (another request took the table between steps 1 and 2), or the database reports an exclusion violation or deadlock, the booking is retried with a fresh allocation up to 5 times. After that the response is 409 "The selected time slot is no longer available. Please choose another available time." Manually chosen tables are not swapped for others.

**Idempotency:** an `Idempotency-Key` header (unique per branch) makes repeated submissions return the original reservation; concurrent duplicates resolve to the winner. Customer hold confirmation is idempotent too.

**No transaction ever waits on anything external.** Holds work as reservations with an expiry, so a future payment step can confirm a hold without keeping a transaction open.

These are tested with real threads against PostgreSQL (`tests/test_concurrency.py`):
- 8 simultaneous requests competing for 2 suitable tables → exactly 2 bookings;
- 6 requests for one table → exactly 1;
- 5 duplicate submissions → 1 reservation;
- an overlapping row written directly, bypassing the service → rejected by the database.

## 6. Lifecycle

```
held ──► confirmed / pending_approval / expired / cancelled
pending_approval ──► confirmed / rejected / expired / cancelled
confirmed ──► checked_in / cancelled / no_show
checked_in ──► completed
completed ──(staff: cleaning done)──► tables released early (status stays completed)
completed, cancelled, rejected, no_show, expired: final
```

- `set_status()` is the only code path that changes a status. Invalid transitions return 409 `invalid_transition`.
- Every change is recorded in `ReservationEvent` with the from and to status, the person who made it, the time, the reason and any data. That table serves as both the status log and the activity log.
- **Confirmation modes:**
  - **Automatic / hybrid:** online bookings are confirmed immediately. Hybrid differs only in that staff routinely reassign and reschedule.
  - **Manual:** online bookings become `pending_approval` and hold their tables for the pending-approval hold time. Approving an expired request returns 409 and the request stays expired.
  - Staff-created bookings are always confirmed. Walk-ins are confirmed, or checked in when staff use "Confirm & seat guests" (see §6a).
- **Scheduled vs actual times:** `start_at` / `end_at` are always the scheduled (chosen) times. `checked_in_at`, `completed_at` and `cleaning_completed_at` record what actually happened.
- **Early check-in** keeps the scheduled start; the tables are occupied from the actual check-in time, which is allowed only if they are free until the booking starts (409 `table_unavailable` otherwise).
- **Overrun:** a seated party past its scheduled end stays "occupied" (with an overdue flag) until staff complete it. Availability assumes at least 15 more minutes plus cleaning. If the table's next booking is due before then, the table reports `next_conflict` and staff reassign that booking. Nothing is cancelled automatically.
- **Extend:** `extend` lengthens a booking on its current tables. It fails with 409 if another booking or block needs them; nothing changes then.
- **Cleaning:** completing a booking blocks its tables for the cleaning buffer counted from the actual finish time. "Mark cleaning done" releases them before the buffer ends.
- **Manager override (Dining spec §6):** staff with confirm permission may accept a booking into a full time as **overbooked**, with no table assigned. It never shares a table. It appears in an "unassigned" lane on the timeline until tables are assigned.

## 6a. Walk-in bookings

- **Guest details are optional.** Walk-ins need only the number of guests, a date and a time slot. Name, phone and email are stored as NULL when not given (never placeholder values) and shown as "Walk-in Guest". Phone and email formats are checked only when a value is given (backend `GuestDetailsMixin`, mirrored in the form). Phone and admin bookings still need a name.
- **The slot is always chosen by staff.** The API requires `start_at` (`"Select a time slot."` otherwise). It must be one of the branch's slots (`invalid_slot` otherwise). Neither the form nor the server ever fills in "now".
- **Slots come from the same engine as online booking:** `GET slots/?walk_in=true`. Walk-in mode keeps the slot that is currently in progress selectable until a full slot interval has passed, and marks each slot `seatable_now`. Each slot carries `release_at` (end + cleaning buffer) and a branch-local `label`.
- **Two confirm actions:**
  - **Confirm & seat guests** (`seat_now: true`): allowed only when the server clock is within one slot interval of the slot start (`seat_now_not_current` otherwise). The booking is created as `checked_in` with `checked_in_at = now`. If that is before the slot, the tables are occupied from now.
  - **Confirm booking:** `confirmed` for the chosen slot. The table shows as reserved, never occupied, until check-in.
- **Tables:** automatic allocation uses the branch strategy. `availability/tables/` returns the `suggested` allocation, plus `reason` (busy, blocked, too small) and `next_booking` for each table. Manual choices are validated and locked exactly like automatic ones.
- **Conflicts:** a walk-in's `ReservationTable` rows block the same physical tables (and every combination that contains them) for online, phone, admin and other walk-in bookings, from start to end + buffer. Other tables stay bookable. Races get the same 409 (`slot_taken`, `table_unavailable`, `no_availability`), and the form then refreshes slots and tables. Walk-ins can't be overbooked.

## 6b. Time zones

- Every branch has an IANA time zone (`Branch.timezone`, validated). An invalid zone gives 422 `invalid_branch_timezone`.
- Opening hours are local wall-clock times. They are resolved in the branch zone and converted to UTC immediately (`schedule.local_datetime`), and all slot arithmetic happens in UTC. Python adds times to same-zone aware datetimes by wall clock, which would make a 60-minute slot last 0 or 120 minutes across a DST change.
- **DST:**
  - a nonexistent local time (spring-forward gap) resolves to the instant one hour later on the clock;
  - an ambiguous local time (fall-back) resolves to the first occurrence;
  - every slot lasts its real duration. Tests cover both UK changes on an overnight 18:00–03:00 schedule.
- **API:**
  - slot ids are ISO-8601 instants with an offset, so they're unambiguous;
  - timestamps are stored in UTC (`timestamptz`);
  - the admin UI formats every time in the branch zone, never the browser's;
  - the slot labels are generated by the server.

## 7. Rules that protect existing bookings (all return 409 with the affected reservations listed)

- Deactivating or archiving a table that has upcoming reservations.
- Reducing a table's capacity below an upcoming solo booking on it.
- Turning off "combinable" while upcoming combined bookings use the table.
- Changing a combination's tables, or lowering its capacity, while bookings use it; deleting a combination that is in use.
- Creating a block that overlaps reservations. **Customer reservations are never cancelled automatically.**
- Adding a closed special day leaves existing reservations untouched; the UI reports how many are affected.

## 8. API

Admin endpoints are under `/api/v1/admin/dining/`. They need a JWT, an admin-portal user, the relevant `dining.*` permission and the `X-Branch-ID` header. Errors are `{"detail", "code", …}`: 400 field errors, 401, 403 (permission), 404 (also for other branches' objects), 409 conflict (`conflicts`, `alternatives`), 422 business rule, 429 (`code: rate_limited`), 503 temporary database error. Clients never see stack traces.

| Method & path | Permission | Purpose |
|---|---|---|
| GET `stats/?at=` | view_tables | Table counts by status at a moment (`is_now`), capacity, today's figures |
| GET `timeline/?date&section&min_capacity` | view_reservations | Per-table reservations, blocks and buffers for a service date, plus unassigned overbookings |
| GET `slots/?date&guests&section&duration_minutes&walk_in` | view_reservations | Staff slot availability (`walk_in=true`: current slot stays selectable, `seatable_now` per slot) |
| GET `slot-overview/?date` | view_reservations | Per-slot booked / total seats, OPEN / FULL / OVERBOOKED |
| GET `availability/tables/?start_at&duration_minutes&guests&exclude_reservation` | view_reservations | Free / fitting tables and combinations with reasons and next booking, plus the automatic `suggested` allocation |
| GET, POST `sections/`; PATCH, DELETE `sections/{id}/` | view / manage_tables | Seating areas (DELETE archives the area) |
| GET `tables/?at&search&section&min_capacity&state&active&online&ordering&page` | view_tables | List with each table's status, current and next booking |
| POST `tables/`; GET, PATCH `tables/{id}/` | manage_tables | Create, details (upcoming, history, combinations, blocks, activity, day timeline), edit |
| POST `tables/{id}/activate|deactivate|archive/` | archive_tables | Operational status |
| PUT `tables/layout/` | manage_tables | Save floor positions |
| GET, POST `combinations/`; PATCH, DELETE `combinations/{id}/` | view / manage_combinations | Combinations |
| GET, PATCH `settings/` | view_tables / manage_booking_settings | Branch booking settings (validated duration policy) |
| POST `settings/preview/` `{…draft settings, date, duration_minutes?}` | view_tables | Slots for **unsaved** settings from the real generator |
| GET, PUT `hours/` `{periods, dry_run?}` | view / manage_booking_settings | Weekly schedule; 409 `schedule_conflicts` or a dry-run impact |
| GET `schedule/day/?date` | view_reservations | Effective schedule: periods, closures, segments and config |
| GET `calendar/?from&to` (≤ 62 days); GET `calendar/day/?date` | view_tables | Calendar: source, hours, closures, rules, reservation counts, conflicts, blocks |
| POST `calendar/overrides/` `{action: special_hours\|close\|holiday\|restore, scope: date\|dates\|range\|weekday, dates?, start_date?, end_date?, weekday?, periods?, note?, dry_run?}` | manage_booking_settings | Date overrides, or a weekly change for `weekday` scope |
| GET, POST `closures/` `{kind, scope, start_time, end_time, reason, dry_run?}`; POST `closures/{id}/cancel/` | view / manage_booking_settings | Partial-day closures and online booking blocks |
| GET, POST `booking-rules/`; PATCH, DELETE `booking-rules/{id}/` | view / manage_booking_settings | Service-period booking rules |
| GET `availability/?date&guests&duration_minutes&section&walk_in&exclude_reservation&alternatives&around` | view_reservations | Authoritative availability + config + reasons + alternatives |
| GET, POST `special-days/`; DELETE `special-days/{id}/` | view / manage_booking_settings | Older single-date endpoint (now goes through the conflict-checked override service) |
| GET, POST `blocks/`; POST `blocks/{id}/cancel/` | view / manage_blocks | Blocks |
| GET, POST `reservations/` | view / create_reservations (+confirm for `allow_overbook`) | List with filters; create admin, phone or walk-in (`Idempotency-Key`; walk-ins: `start_at` required, `seat_now`, guest details optional) |
| GET, PATCH `reservations/{id}/` | view / create_reservations | Details with history; edit contact details and notes |
| POST `reservations/{id}/confirm|reject|check-in|complete|cleaning-done/` | confirm_reservations | Lifecycle; `cleaning-done` releases a completed booking's tables early |
| POST `reservations/{id}/extend/` `{minutes: 5-240}` | reschedule_reservations | Lengthen on the same tables (409 if they're needed) |
| POST `reservations/{id}/cancel|no-show/` | cancel_reservations | Lifecycle |
| POST `reservations/{id}/reassign/` `{tables}` | reassign_reservations | Change tables atomically |
| POST `reservations/{id}/reschedule/` `{start_at, duration_minutes?, guest_count?, section?, tables?}` | reschedule_reservations | Change time, length, party size or tables atomically |

Public (customer) endpoints are under `/api/v1/public/`. They need no login and are rate limited: availability 60/min, booking 10/min per IP.

| Method & path | Purpose |
|---|---|
| GET `branches/` | Bookable branches (each with its `id`) and their online limits |
| GET `branches/{branch}/` | One branch's name, phone, time zone and online limits, for that branch's own website. `{branch}` in every public URL is the **branch id** (the public UUID the admin portal sends as `X-Branch-ID`); the slug is still accepted for older links. Unknown or archived → 404 |
| GET `branches/{slug}/availability/?date&guests&duration_minutes` | Slots (time zone, periods, allowed durations, reasons); `alternatives` when nothing is free; `group_booking_required` and the branch phone above the limit. No rule names or table data |
| POST `branches/{branch}/holds/` `{start_at, guest_count, duration_minutes?}` | Hold a table for 5 minutes. The **backend allocates the table** (branch strategy, locked protocol); a request that names a table (`table`, `tables`, `table_id`, `combination_id` …) is refused with 400. Returns `hold_id` and `hold_token` (shown once), never tables |
| POST `holds/{id}/confirm/` `{hold_token, customer_name, customer_phone, customer_email, special_requests?}` | Confirm (or create a pending request in manual mode). Idempotent. Returns the reference, status and times; never tables or internal notes |
| POST `holds/{id}/release/` `{hold_token}` | Give the hold back |

## 9. Permissions

These are Django model permissions:
- on tables: `dining.view_tables`, `manage_tables`, `archive_tables`, `manage_combinations`, `manage_booking_settings`, `manage_blocks`;
- on reservations: `view_reservations`, `create_reservations`, `confirm_reservations`, `cancel_reservations`, `reassign_reservations`, `reschedule_reservations`, `view_reservation_reports`.

Super Admins hold all of them. The Roles & Permissions phase will grant them to staff through groups, and adds branch assignments in `Branch.objects.accessible_to()`.

## 10. Audit

Table, section, combination, block, settings and hours changes write to `core.AuditLog`, recording who, which branch, what changed and the request id. Reservation changes are recorded in `ReservationEvent`.

## 11. Operations

- Celery Beat runs `apps.dining.tasks.expire_stale_holds` every minute. This is housekeeping only; correctness doesn't depend on it.
- Development data: `python manage.py seed_dining [--with-reservations] [--reset]`. It refuses to run in production.
- Admin screens refetch every 30 seconds, and after any change every query for the branch is invalidated, so the grid, timeline, statistics and lists stay current. There is no WebSocket infrastructure; polling is enough at this scale.

## 12. Decisions and limitations

- Waiting list: no module exists. Its integration point is `alternatives.suggest()` plus `generate_slots()`. A future waiting-list job can call them when a reservation is cancelled or completed, and offer the slot to the guest for confirmation; it would never confirm automatically.
- Staff (admin/phone) bookings may start off-grid (authorised custom time). Website and walk-in bookings must use a generated start time.
- Booking rules are evaluated at the booking start. A rule's times are on its service date (no overnight rules).
- Schedule configuration is not cached. The resolver costs four small indexed queries per request, and a cache would need invalidation on every schedule and reservation change. Revisit if profiling shows a need. Final booking checks never use cached data.

- Slot interval and dining duration replace the earlier single "60-minute slot". Duration defaults to 60 minutes, as the user decided.
- Parties above the online limit still go to a phone call (earlier decision). Staff book them through the admin portal, using tables, combinations or the manager override.
- Customers never see or choose tables (decision of 2026-12-02, replacing the short-lived customer table choice): they pick date, time, stay and party size; the backend allocates, and each availability slot reports `seats_available` (free seats for the whole stay, a number only). Staff see and change allocations in the admin portal.
- Notifications (confirmation emails and SMS) aren't implemented yet; there's no provider decision.
- No payment step; holds are ready for one.
- No drag-and-drop on the timeline. Rescheduling and reassigning use dialogs that are validated on the server.
- The OpenAPI schema covers the auth, branch and dashboard endpoints; the dining endpoints are documented here.

## 13. Customer website integration guide

The website must not reimplement any schedule or availability logic. It uses only:

1. **One website per branch.** Each branch's site is built with its own branch id (`NEXT_PUBLIC_RMS_BRANCH_ID` on the NALA site) and calls `GET /api/v1/public/branches/{id}/` for its name, phone, time zone and online limits. Guests never choose a branch, and every call below uses that id.
2. `GET /api/v1/public/branches/{slug}/availability/?date=YYYY-MM-DD&guests=N[&duration_minutes=M]`:
   - show `allowed_durations` as a duration picker when `flexible_duration_enabled` is true;
   - render `slots` with `label` (already in the branch time zone; never convert with the browser's zone);
   - disable slots where `available` is false and show `reason_text`;
   - show `alternatives` (earlier/later/shorter/other dates) when nothing is free;
   - `closed`/`closed_reason` and `group_booking_required` (call the branch on `phone`).
4. `POST …/holds/` with the chosen slot's `start_at` (its `id`), `guest_count` and `duration_minutes`, plus an `Idempotency-Key` header (allowed by CORS). On 409 (`no_availability`, `table_unavailable`, `slot_taken`), refresh availability and let the guest choose another time.
5. `POST /holds/{id}/confirm/` with the hold token and contact details; `POST /holds/{id}/release/` on abandon or if confirmation fails.

The NALA marketing site (`nala-font-end`, `components/ReservationForm.tsx` + `components/rms-api.ts`) implements exactly this flow.

All validation (hours, closures, rules, durations, grid, capacity, overlaps, concurrency) runs on the server inside the booking transaction.
