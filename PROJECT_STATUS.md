# Project status

Last updated: 2026-12-02 (inventory, expiry tracking & wastage)

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: Django/DRF backend, PostgreSQL 17, Redis, Celery, React admin portal scaffold, Docker Compose, CI, database design | ✅ Complete |
| 2 | Admin authentication + professional Admin Portal UI shell | ✅ Complete (verified, see below) |
| 3a | Branches + global branch context (seeder, selector, X-Branch-ID scoping) | ✅ Complete (verified, see below) |
| 3b | Table management & reservation engine (admin portal) | ✅ Complete (verified, see below) |
| 3c | Walk-in booking enhancement (admin portal) | ✅ Complete (verified, see below) |
| 3d | Dynamic schedules, calendar overrides, booking rules, gap-aware engine (admin portal + backend) | ✅ Complete (verified, see below) |
| 3e | Customer table choice, website booking integration, real-world scenario suite | ✅ Complete (verified, see below) |
| 4 | Inventory, expiry tracking & wastage (admin portal + backend) | ✅ Complete (verified, see below) |
| 5 | Roles & permissions per branch, staff accounts, audit log (admin portal + backend); see docs/architecture/rbac.md | ✅ Built on `feature/rbac`, awaiting acceptance |
| 4+ | Other modules (Branch Management CRUD, …); customer web app redesign | ⏳ Waiting for instructions |

## Phase 4b: Automatic expiry waste, per-purchase report, simpler forms (2026-12-02)

Owner requirement: track quantity, expiry, wastage and the financial loss per purchase. Design: [inventory.md §3, §4, §7, §13](docs/architecture/inventory.md).

- **Automatic write-off.** On expiry the remaining quantity becomes waste automatically at its unit price. 10 kg × 100 unused gives 1,000 waste; 7 kg used gives 3 kg × 100 = 300. Runs from Celery beat and at the start of every inventory request. The manual waste review was removed.
- **Update used quantity** on each purchase: total used so far. After expiry it moves stock out of the write-off, and the waste is recalculated.
- **Inventory Report rebuilt** per purchase: purchased quantity, unit price, purchase cost, used, remaining, waste quantity and cost, validity, expiry and status, with totals and filters. **Export to Excel (CSV)** downloads the full report from the server.
- **Simpler UI:**
  - Add item and Add stock lost the stock code, description, par level, batch code, notes and read-only unit fields.
  - Usage has no reason picker; the Items table has no suggested-order column.
  - Stock In shows used, left and waste per purchase.
  - Stocktake is hidden from the menu.
- Migration `inventory.0002`: status label "Waste" and the source "Expired automatically". Choices only; no data change.

| Check | Result |
|---|---|
| Backend tests | **302 passed** (the owner's 1,000 and 300 examples, correction after expiry, expiry-date correction, report totals, CSV export) |
| Admin portal | Type-check, ESLint, Prettier clean; **213/213 tests pass** |
| Live browser | **12/12**: simplified forms, Stocktake hidden, Stock In used/left/waste with Update used, report columns and totals, real CSV download, no overflow at 390 px, no console or HTTP errors |

## Phase 4: Inventory, expiry tracking & wastage (2026-12-02)

Design: [inventory.md](docs/architecture/inventory.md). Screenshots: [docs/screenshots/inventory/](docs/screenshots/inventory/).

- **Backend `apps.inventory`**:
  - Shared catalogue (items, categories, suppliers) with per-branch reorder and par levels.
  - Stock batches: quantity, unit price, automatic total, validity days, automatic expiry date.
  - Append-only stock ledger priced at batch cost; stock transactions for usage, waste and adjustments; stocktakes.
  - Migration `inventory.0001`.
- **Automatic expiry**: Celery beat (`inventory-expire-batches`, every 15 minutes) marks batches **Wasted** at the start of their expiry day in the branch's time zone. Stock actions never use expired stock even if the job hasn't run. `manage.py expire_inventory` runs it by hand.
- **Waste management**:
  - Waste review of an expired batch records the actual wasted quantity. Example: 10 kg expired, 2 kg wasted, loss £3.00, the other 8 kg booked as "Used, not logged".
  - Wastage logging any time with reasons (expired, spoiled, overcooked, dropped, damaged, other).
  - The loss is always quantity × batch price. Voids reverse cleanly.
- **Stock operations**:
  - Usage takes the batch that expires first unless a batch is chosen.
  - Batch adjustments; receipt edits and voids while a batch is untouched; idempotent stock POSTs.
  - End-of-shift stocktake with waste per line: shortfall = usage not logged, surplus = stocktake gain.
- **Reports**:
  - Opening value, purchases, usage, waste, adjustments and closing value reconcile exactly.
  - Waste by reason, item and day; purchases by supplier; per-item movement table with CSV export.
  - Consumption vs sales is shown as unavailable until recipes and orders exist (Q12).
- **Dashboard**: "Inventory alerts" now counts low or out-of-stock items, batches expiring soon and expired batches awaiting review.
- **Admin portal**: 12 pages:
  - Inventory Items, Stock In, Stock Out, Batch Management, Stock Movements, Categories and Suppliers;
  - Expiry Alerts, Stocktake and Wastage Logs;
  - Inventory and Wastage reports.
  - Plus batch and item drawers that open from any page (`?batch=`, `?item=`).
  - Hidden from the sidebar for now at the owner's request: Batch Management, Stock Movements, Purchase Orders and Stock Transfers. The first two are built and still open by URL; the last two remain placeholders (not specified).
- **Dev data**: `manage.py seed_inventory`.

| Check | Result |
|---|---|
| Backend tests (PostgreSQL) | **300 passed** (60 new: receiving, expiry and validity, first-to-expire usage, scheduler in London and Kolkata time zones, waste review, rounding exactness, voids, receipt edits, stocktakes, reports reconciliation, permissions, branch isolation, an 8-thread race for the last stock) |
| Backend Ruff / format / migrations check | Clean / clean / no pending changes |
| Admin portal | Type-check, ESLint, Prettier clean; **210/210 tests pass** (23 new inventory screen tests); production build OK, every page lazy-loaded |
| Live browser (device Asia/Kolkata, branch Europe/London) | **30/30**: all 12 pages load; Add stock through the form (total £12.50) and the expired-batch waste review save; no overflow at 390 px; no console or HTTP errors |

**Fixed during verification:**
- "Suggested order" appeared on healthy items. It now shows only at or below the reorder level.
- The daily waste chart drew one full-width bar for a one-day range.

**Pending:**
- Unit conversion (buying in cases or grams for a kg item).
- Approval steps for stocktakes and large adjustments (needs Roles & Permissions).
- Email or SMS expiry alerts (needs a provider).
- Purchase orders and stock transfers (not specified).
- Recipe-based consumption and refund stock reversal (with the menu and orders modules).

## Phase 3e: Customer table choice & website booking integration (2026-12-01)

Branch `feature/table-reservation-integration` (this repo and `nala-font-end`).

- **Review first:** the existing engine already met the brief's operational needs: overlap prevention (row locks + GiST exclusion), dynamic availability, durations, separate reservation and table states, no-show release, early check-in, early finish and cleaning, overstay, reschedule, reassign, cancel, walk-ins, blocks. Nothing was rewritten.
- **New: customers can choose a table.** `GET /api/v1/public/branches/{slug}/tables/` lists the online tables for a slot with seats, area and availability. Holds accept an optional `table_id` / `combination_id`, which goes through the same locked protocol and is never swapped. "Best available" remains the default. Public responses now include the booked table codes.
- **Fixed: cross-origin booking was impossible.** CORS didn't allow the `Idempotency-Key` header the hold endpoint asks for, so a browser on the website's origin could never create a hold. `CORS_ALLOW_HEADERS` now includes it.
- **Website** (`nala-font-end`): Reserve a Table now uses the live API: date → guests → stay length → live times → table (best available or a specific free table) → details → hold + confirm → confirmation page with the reference and table. Refreshes every minute; a lost race shows a clear message and refreshed choices.
- **One website per branch (2026-12-01):** each branch's site is built with its branch id (`NEXT_PUBLIC_RMS_BRANCH_ID`, the same id the admin portal sends as `X-Branch-ID`), so there's no restaurant step. Public URLs take the branch id (the slug still works), and `GET public/branches/{id}/` returns one branch's settings. A table from another branch can't be held through a branch's id.
- **Admin portal:** table state labels now read "Maintenance / blocked" and "Unavailable". **Responsive fixes:** the Tables page summary cards and filter toolbar follow the content width (container queries, which allow for the sidebar), instead of squeezing 8 cards and 6 filters next to the sidebar on 1280–1600 px laptops. The dashboard and Slot Occupancy no longer scroll sideways on phones. Checked on 16 pages at 1508 / 1440 / 1257 / 1024 / 768 / 390 px: no horizontal overflow.
- **Dev setup:** `.gitattributes` keeps `*.sh` LF (Windows checkouts broke the Postgres init and entrypoint scripts); the DB host port is configurable (`POSTGRES_HOST_PORT`); `web-app` is behind the `web` compose profile so `docker compose up --build` works without the paused `web_app/`.

| Check | Result |
|---|---|
| Backend tests (PostgreSQL) | **259 passed** (19 new: `test_booking_scenarios.py` covers the brief's 10 scenarios + table choice; 2 real-thread races on chosen tables; CORS header) |
| Backend Ruff / format / migrations | Clean / clean / no changes |
| Admin portal | ESLint and type-check clean; **185/185** tests pass (with `--maxWorkers=3` inside Docker on Windows; 17 parallel workers time out in the VM) |
| Website | `next build` + TypeScript clean |
| Live browser (Chromium, production build against the Docker API) | **11/11**: tables listed for a slot; chosen table booked and confirmed with reference; second guest sees it unavailable; two guests racing for one table → exactly one booking, the other told clearly; large party asked to call; no overflow at 390 px; no console errors |

## Phase 3d: Dynamic time slots, schedules & reservation engine (2026-11-30)

Design: [reservations.md §2–§4, §8, §12–§13](docs/architecture/reservations.md). Impact audit: [booking-impact-audit.md](docs/architecture/booking-impact-audit.md). Screenshots: [docs/screenshots/schedule/](docs/screenshots/schedule/).

- One schedule resolver for everything. It combines the weekly schedule (split and overnight hours), date overrides (special hours, holiday, closed), partial-day closures, online booking blocks and booking rules with fixed precedence, in the branch time zone.
- Slots are generated on request, never stored. Each service period has its own interval and anchor (11:15 openings work); allowed durations; closing policy; closures removed. Gap-aware: short gaps can be booked only when an allowed duration fits. Durations are never shortened silently.
- Smart gap optimization breaks ties in table allocation. Alternatives cover earlier/later times, shorter durations and other dates.
- Each booking keeps a snapshot of its cleaning buffer and booking rule, so later changes apply only to new bookings.
- Schedule changes (weekly, overrides, closures) are checked against upcoming reservations. A dry-run preview lists conflicts and the change is refused with 409 until staff resolve them. Bookings take a SHARE lock and schedule changes take an exclusive lock, so a booking can't race a closure.
- Admin portal:
  - new pages: Weekly Schedule, Calendar & Overrides, Booking Rules;
  - rebuilt Booking Settings with a live preview from the backend;
  - reservation form: duration, slot reasons, alternatives; walk-in duration; reschedule that excludes the booking itself; reservation list filters and columns;
  - timeline: free gaps to click and book, closures, status and table filters, zoom;
  - tables: "free until / free from"; dashboard: live dining panel and upcoming reservations; full-day and date-range blocks.
- Migration `dining.0003` (backward compatible): new settings fields, `BookingRule`, `ScheduleClosure`, `SpecialOperatingDay.kind`, reservation buffer and rule snapshot, new index. Existing branches kept their interval and buffer, and their default duration stays allowed.

| Check | Result |
|---|---|
| Backend tests (PostgreSQL) | **240 passed** (50+ new: schedule resolution, rules, closures, durations, buffers, gaps, alternatives, schedule conflicts, DST/India zones, permissions, branch isolation, closure-vs-booking race with real threads) |
| Backend Ruff / format / migrations check | Clean / clean / no pending changes |
| Admin portal | Type-check, ESLint, Prettier clean; **185/185 tests pass**; production build OK |
| Live browser (device Asia/Kolkata, branch Europe/London) | **27/27**: settings preview of unsaved values and discard; create and delete a rule; weekly schedule; calendar holiday dry run, apply and restore; timeline gap opens a prefilled form; duration select; tables availability; reservation filters; no overflow at 390 px; no console or HTTP errors |

## Phase 3c: Walk-in booking enhancement (2026-11-29)

Design: [reservations.md §6, §6a, §6b](docs/architecture/reservations.md). Screenshots: [docs/screenshots/walk-in/](docs/screenshots/walk-in/).

- Walk-ins need only guests, date and a slot chosen by staff (never "now"). Guest details are optional and stored as NULL ("Walk-in Guest").
- "Confirm & seat guests" (current slot only, checked in) or "Confirm booking" (confirmed for the slot). Automatic or manual tables, with the reasons a table can't be used.
- Scheduled times are kept separate from actual times (seated, left, cleaned). Added extend and cleaning done. Overdue parties stay occupied and the waiting booking is flagged.
- Branch-time-zone slot generation is now done in UTC (fixes DST-change durations); invalid zones give a clear error.
- Migration `dining.0002`: nullable guest fields (existing blanks become NULL; reversible) and `cleaning_completed_at`.

| Check | Result |
|---|---|
| Backend tests (PostgreSQL) | **184 passed** (41 new, incl. walk-in vs online race with real threads, UK DST changes, Asia/Kolkata branch) |
| Backend Ruff | Clean |
| Admin portal | Type-check, ESLint, Prettier clean; **165/165 tests pass** (16 new); production build OK |
| Live browser (admin device in Asia/Kolkata, branch in Europe/London) | 15/15: no slot preselected, booking without guest details, branch-time display, extend, cancel, no overflow at 390px, no console errors |

**Existing bugs fixed:**
- A seated party overrunning into the next booking's time showed the table as "Reserved" for the next booking, or as "Cleaning", instead of "Occupied".
- Slot and period arithmetic across a DST change used wall-clock time.

## Phase 3b: Table management & reservations

Design, algorithm, concurrency protocol and API: [docs/architecture/reservations.md](docs/architecture/reservations.md). Screenshots: [docs/screenshots/reservations/](docs/screenshots/reservations/).

**Delivered**
- Backend `apps.dining`:
  - models: sections, tables, combinations, booking settings, weekly and special hours, blocks, reservations, reservation-table assignments, reservation events, plus `core.AuditLog`;
  - an availability snapshot and dynamic slots;
  - an allocation engine with both strategies (single table priority by default, minimum wasted seats);
  - a reservation service: holds, idempotency, lifecycle state machine, reassign, reschedule, early check-in, overrun handling, manager override;
  - safeguards for future bookings;
  - admin and public APIs, a hold-expiry beat task, and the `seed_dining` development command.
- No double booking: tables are row-locked in a fixed order, availability is re-checked while the locks are held, retries handle lost races, and a PostgreSQL GiST exclusion constraint guarantees it at database level.
- Admin portal:
  - Tables page: summary, filters, and list, grid, floor and timeline views;
  - table details drawer, floor plan editor;
  - seating areas, combinations, blocks, time slots and booking settings pages;
  - reservations (all, today, pending, walk-in & phone) and the reservation timeline;
  - booking and walk-in form, reservation drawer with every lifecycle action.
- **Customer web app:** a first version was built (`web_app/`, 30 tests). Per the owner (2026-11-29) the customer site will be redesigned later, so it is **paused**: its container is stopped and it is not part of this delivery. The public booking API stays.

**Verification (2026-11-29)**

| Check | Result |
|---|---|
| Backend tests (PostgreSQL) | **143 passed**, including the concurrency tests with real threads |
| Backend Ruff | Clean |
| Admin portal | Type-check, ESLint, Prettier clean; **149/149 tests pass**; production build OK |
| Live browser check (admin) | 18/18 admin checks after fixes: every new page loads, a booking is created and cancelled through the UI, no console errors, no horizontal overflow at 390px |

**Fixed during verification:**
- In manual confirmation mode, an expired approval was rolled back instead of being saved as expired.
- A seated party overrunning its end time didn't block a booking starting that minute.
- Overnight slots were recombined onto the wrong calendar date in the staff booking form.
- Mobile pages scrolled sideways because screen-reader-only header text escaped its table's scroll box.

**Pending:** notifications (email/SMS), payment, Roles & Permissions (staff permission groups and branch assignments), customer site redesign.

## Phase 3a: Branches and global branch context

**Delivered**
- Backend `apps.branches`:
  - `Branch` model: UUID public id, code (case-insensitive unique), address/contact fields, validated IANA time zone, ISO currency and country checks, soft archive.
  - Access policy `accessible_to(user)`: Super Admin sees every active branch; other staff see none until branch assignments exist.
  - `seed_branches` command (idempotent; `--update` to refresh) with **Gloucestershire** (GLO) and **Redhill** (RED). Both are GB, Europe/London, GBP.
  - `GET /api/v1/admin/branches/`.
  - `BranchScopedMixin` resolves `X-Branch-ID` into `request.branch`: missing or malformed → 400; unknown, archived or inaccessible → 404.
- Backend `apps.dashboard`: branch-scoped `GET /api/v1/admin/dashboard/summary/` returning the branch, its local time, and metrics (null until their modules exist).
- Admin Portal:
  - `BranchProvider` selects a branch by default (last used per user, otherwise the first).
  - The API client adds `X-Branch-ID` to every admin request except auth.
  - `useBranchQuery` keys the cache per branch.
  - `BranchSelector` appears in the sidebar card, and in the header on mobile and with the collapsed rail.
  - The dashboard and every module page reflect the selected branch.
  - A "No branch access" screen is shown to staff without branches.
- Docs: [docs/architecture/branch-context.md](docs/architecture/branch-context.md). Screenshots: [docs/screenshots/branches/](docs/screenshots/branches/).

**Verification (2026-11-28, Docker)**

| Check | Result |
|---|---|
| Migration `branches.0001` | Applied |
| `seed_branches` | 2 created; rerun → 2 unchanged; rows confirmed in PostgreSQL |
| Live API | Branch list returns GLO and RED with GBP / Europe/London. Each summary returns its own branch. No header → 400, bad id → 400, unknown → 404, no auth → 401 |
| Backend tests | **57 passed** (15 new) |
| Frontend tests | **100 passed** (9 new: default selection, remembered choice, stale-choice fallback, switching refetches, module pages, keyboard, no-access, sign-out clears, header attached to admin requests but not auth) |
| Browser (live) | 10/10 branch checks: default branch, switching updates the dashboard, the new request carries the new `X-Branch-ID`, every request carried it, choice survives reload, module pages, header selector, mobile, no overflow. Phase 2 suite still 22/22; E2E 2/2 |
| Lint / types / build | Clean |

**Fixed during verification:** on phones the branch pill squeezed the breadcrumb to a lone "›". Breadcrumbs are now hidden below 640 px, where the page title already names the page.

**Pending:** branch street address, postcode, phone and email (not supplied yet); Branch Management CRUD; per-user branch assignments (Roles & Permissions).

## Phase 2: Admin authentication & Admin Portal UI foundation

### Delivered

**Backend** (`backend/apps/accounts`)
- Email login with lower-case normalisation, case-insensitive lookup and a DB-level case-insensitive unique constraint. Migration `accounts.0002` changes help text only.
- Endpoints `csrf/`, `login/`, `refresh/`, `logout/`, `me/` under `/api/v1/admin/auth/`.
- JWT strategy: the access token lives in memory; the refresh token lives in an HttpOnly, `SameSite=Strict` cookie limited to the auth path. Refresh tokens rotate and are blacklisted after use, and on logout. All three cookie endpoints enforce CSRF. Login is throttled to 5/min and refresh to 120/min. Every login failure returns the same generic message.
- Admin policy `IsAdminPortalUser`: active + `is_staff`. Customer accounts are refused.
- `seed_admin` management command: development only, idempotent, never silently resets a password or promotes an existing account.
- The Phase 1 endpoints `/api/v1/auth/token/` and `/api/v1/auth/token/refresh/` were removed so that one auth strategy remains.

**Admin Portal** (`admin_portal/src`)
- Split-screen login page with React Hook Form + Zod validation, a show/hide password toggle, loading/error states and autofill attributes. The page is lazy-loaded.
- `AuthProvider` (TanStack Query), `ProtectedRoute` and `GuestRoute`. The session is restored on reload, a 401 triggers one shared token refresh, and logout clears all cached data.
- `AdminLayout`:
  - collapsible desktop sidebar (icon rail with tooltips) and a mobile drawer;
  - grouped sections with expandable submenus;
  - breadcrumbs;
  - profile menu showing the real name and email, with sign-out (keyboard and outside-click handling);
  - skip link;
  - a clearly marked "branch selector coming soon" placeholder.
- Central typed navigation config (`config/navigation.ts`): 5 sections, 19 modules, 66 routes. Every route renders the shared placeholder page.
- Dashboard with honest empty states (no sample data) and quick-access tiles.
- Design tokens from the HTML prototype in `styles/index.css`. Lucide icons. Respects reduced-motion preferences.

**Docs:** [docs/architecture/admin-auth.md](docs/architecture/admin-auth.md) and the README. Screenshots are in [docs/screenshots/phase-2/](docs/screenshots/phase-2/).

### Verification results (2026-11-28, local Docker stack on Colima)

| Check | Result |
|---|---|
| Docker services (db, redis, backend, celery-worker, celery-beat, admin-portal) | All running; db, redis and backend healthy |
| Migrations | All applied (`migrate --check`); no missing migrations |
| Django system checks | No issues |
| `seed_admin` | Created `nalaadmin@gmail.com`; second run left it unchanged; row confirmed in PostgreSQL with a PBKDF2 hash |
| Real auth API (curl via the Vite proxy) | No CSRF → 403. Wrong password → generic 401. Mixed-case email → 200 with HttpOnly `SameSite=Strict` cookie, no refresh token in the body. `me/` → 200 with a token, 401 without. Refresh → 200 and rotated. Old refresh token reused → 401. Logout → 204. Refresh after logout → 401. |
| Backend tests (pytest, PostgreSQL 17) | **42 passed** |
| Backend lint (Ruff check + format) | Clean |
| Frontend tests (Vitest) | **91 passed** (auth flow, API-client refresh/CSRF logic, navigation, all 66 placeholder routes) |
| Frontend type-check / ESLint / Prettier | Clean, no warnings |
| Production build | Succeeds: main bundle 457 kB (146 kB gzip), login page split into its own 122 kB file |
| `npm audit --omit=dev` | 0 vulnerabilities |
| E2E smoke (`npm run test:e2e`, Playwright, live stack) | **2 passed** |
| Browser verification (Playwright, live stack) | **22 of 22 checks passed**: login, validation, password toggle, redirect back to the requested page, session survives reload, submenus, active state, collapsed rail tooltip, profile menu, all 66 routes, sign-out, protected-route redirect, mobile drawer |
| Responsive (no horizontal overflow) | 1920, 1440, 1280, 1024, 768 and 390 px: 0 px overflow |
| Browser console | No errors besides the expected `401` from `refresh/` that Chrome logs on a signed-out page load |

### Issues found and fixed during verification

- **Refresh rate limit too tight.** At 30/min per IP it blocked rapid reloads, which matters when staff share one IP. Raised to 120/min (`ADMIN_REFRESH_THROTTLE_RATE`).
- **Misleading error message.** A 429 during session restore showed "Can't reach the server"; the message is now neutral.
- **Sidebar layout.** The workspace card shrank over the menu, labels wrapped during the collapse animation, and the tagline collided with the mobile close button. All fixed.
- **Hot reload in Docker.** Vite didn't see file changes under Colima. Polling is now enabled in Docker (`VITE_USE_POLLING`).
- **Accessibility.** The navigation landmark was missing its label (it sat on the `<aside>` instead of the `<nav>`), and the closed mobile drawer's links were still reachable by keyboard. Both fixed.

### Known limitations / pending

- Not built yet (by design): roles & permissions, menu filtering by permission, branch selector and branch scoping, and every business module (all are placeholders).
- No forgot-password, remember-me, profile editing, password change or MFA.
- An access token stays valid for up to 15 minutes after logout. The refresh token is revoked immediately.
- The E2E smoke test needs a running, seeded stack and isn't in CI yet.
- The accessibility work follows WCAG 2.2 AA practices (labels, focus states, landmarks, keyboard support, contrast-adjusted muted text), but no formal audit with assistive technology has been done.

### Local environment notes

- Docker runs through **Colima** (installed via Homebrew): `colima start` before `docker compose up`, `colima stop` to free resources.
- `~/.docker/config.json` points the Docker CLI at Homebrew's `compose` and `buildx` plugins.
- `.env` was generated with random secrets and is git-ignored.
