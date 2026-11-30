# Admin Portal impact audit: dynamic booking logic (Phase 3d)

Each module below now uses the central resolver, slot generator and availability engine (`apps/dining/services/schedule.py`, `slots.py`, `availability.py`, `allocation.py`, `alternatives.py`). Nothing uses a fixed slot list any more.

"Verified" means automated tests plus the live browser run on 2026-11-30, unless stated otherwise.

| Module / page | Required changes | Implementation | Verification |
|---|---|---|---|
| Dashboard | Live dining figures; current occupancy separate from future bookings | `DiningOverview`: table states now, upcoming today and next 2 h, free-now-booked-soon, walk-ins, seated, open booking times, utilisation; real upcoming list | ✅ API test `test_stats_separate_now_from_future`, browser |
| Table listing / grid | Period filter, release time, upcoming availability | `at` filter (existing) + `release_at` / `free_until` from table states; "Availability" column and card line | ✅ browser |
| Floor view | Same state engine | Unchanged UI, same `table_states` | ✅ existing tests |
| Table details (drawer) | Occupancy, upcoming, day timeline, blocks, combinations, history | Existing drawer; timeline now has closures and gaps data, per-booking buffers | ✅ existing tests |
| Booking Settings | Intervals, durations (fixed/flexible, min/max/allowed), buffer, gap optimization, closing policy, alternatives window, walk-in manual, preview, unsaved/discard | Rebuilt form + `SlotPreview` (backend `settings/preview/` for unsaved values) | ✅ 5 tests, browser |
| Weekly Schedule (new) | Open/closed, multiple periods, overnight, copy to days, validation, conflict protection | `WeeklySchedulePage`, `WeeklyHoursEditor`, dry run then apply, `ScheduleConflictDialog` | ✅ 4 tests, backend tests, browser |
| Calendar & Overrides (new) | Month view, statuses, day detail, special hours, close, holiday, partial closure, online block, restore, scopes (date / dates / range / every weekday) | `CalendarPage`, `MonthGrid`, `DayPanel`, `OverrideDialog`, `ClosureDialog` | ✅ 3 tests, backend tests, browser (holiday applied and restored) |
| Booking Rules (new) | Service-period overrides, enable/disable, precedence, conflicts | `BookingRulesPage`, `BookingRuleDialog`; backend rejects overlapping rules | ✅ tests, browser (create/delete) |
| Reservation listing | Duration, branch, time-of-day / guests / table filters, branch-local times | `ReservationsPage` + list filters on the backend | ✅ tests, browser |
| Reservation details | Duration, buffer snapshot, rule | `ReservationDrawer` | ✅ tests |
| Create Reservation | Date, guests, duration, slots (never auto), allocation, customer, summary, confirm; alternatives | `ReservationFormModal`, `AlternativesPanel` | ✅ `reservation-form.test.tsx`, browser |
| Edit / Reschedule | Recalculate excluding itself, atomic | Drawer reschedule using `exclude_reservation`; backend `reschedule` (atomic, validated) | ✅ backend engine tests, frontend tests |
| Walk-in Booking | Duration, same engine, manual slot | `WalkInForm` + duration and alternatives | ✅ 16 tests |
| Reservation Timeline | Gaps, closures, filters (status / table / section), zoom, today in branch zone, click to create | `TimelinePage`, `TimelineGrid` | ✅ API test, browser |
| Table Blocking / Maintenance | Full day, date range, conflicts, combinations excluded | Full-day toggle in both block dialogs; backend conflict check (existing); snapshot excludes combinations with a blocked member | ✅ existing tests, typecheck |
| Table reassignment | Same engine and buffers | `reassign` → `reschedule(keep agreement)` | ✅ existing tests |
| Check-in / completion / cleaning | Actual vs scheduled, booking's own buffer | Uses `reservation_buffer()` snapshot | ✅ walk-in tests |
| Slot Occupancy (was "Time Slots") | Per-slot seats | Renamed menu entry; unchanged | ✅ existing tests |
| Public availability / holds (website API) | Same engine, durations, alternatives, no internal data | `public.py` uses `generate_slots` + `suggest`, strips rule names | ✅ `test_public_availability_hides_internal_details`, public flow tests |
| Background jobs | Hold expiry | Unchanged; correctness doesn't depend on it | ✅ |
| Reports & analytics | Depend on reservation / occupancy data | No reports module exists yet; dashboard utilisation is computed by the engine | n/a |
| Waiting list | Integrate if present | No module exists; integration point documented (reservations.md §12) | n/a |
