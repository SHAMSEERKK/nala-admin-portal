# NALA RMS (Admin Portal + API): Project Context, Business Flows, Standards & Setup

> Reference for any developer or AI agent continuing work on this repository. Read it before adding a module.
> It brings together what is spread across `README.md`, `PROJECT_STATUS.md` and `docs/architecture/*`, which stay
> the detailed sources and are linked below.
> Snapshot: 2026-11-30, commit `b7826c2` (Phase 3d complete).


> **Update 2026-12-01 (branch `feature/table-reservation-integration`):** customers can now choose a table
> (`GET public/branches/{slug}/tables/`, optional `table_id`/`combination_id` on holds), the CORS `Idempotency-Key`
> bug that blocked cross-origin booking is fixed, `.gitattributes` keeps `*.sh` LF, the DB host port is
> configurable (`POSTGRES_HOST_PORT`) and `web-app` sits behind the `web` profile, so plain
> `docker compose up --build` works. Risks 1–2 in §6 are resolved. See `PROJECT_STATUS.md` Phase 3e.

---

## 1. What this is

**RMS (Restaurant Management System)** is a multi-branch platform for the NALA restaurant group.

| Part | Folder | Status |
|---|---|---|
| Django REST API + Celery | `backend/` | Auth, branches, dashboard and the **dining/reservations engine** are built |
| Staff admin portal (SPA) | `admin_portal/` | Login, shell, branch context, and **all table & reservation screens** are built. Every other module is a placeholder |
| Customer web app | `web_app/` | **Not in this repo** (git-ignored, paused). ⚠ Still referenced by `docker-compose.yml` |
| Marketing site (separate project) | `../nala-font-end` | Next.js, no backend yet. Its booking form should call this API's public endpoints (§3.7) |
| Postgres init | `infra/postgres/init/` | Creates the app role and extensions on the first DB start |
| Design docs | `docs/architecture/` | auth, branch context, database, reservations, open questions, impact audit |

**Branches (seeded):** `GLO` Gloucestershire and `RED` Redhill (Surrey), both GB, `Europe/London`, GBP.

### Tech stack

| Layer | Choice |
|---|---|
| Backend | Python 3.13 (uv), **Django 5.2 LTS**, DRF 3.18, SimpleJWT (+ blacklist), drf-spectacular, django-cors-headers |
| DB / cache / queue | **PostgreSQL 17** (psycopg 3 + pool; extensions `btree_gist`, `citext`, `pgcrypto`, `pg_trgm`), **Redis 8**, **Celery 5** worker + beat |
| Frontend | **React 19.3**, **TypeScript 6** (very strict), **Vite 8**, **Tailwind v4**, **TanStack Query 5**, React Router 8, React Hook Form + **Zod 4**, Axios, lucide-react |
| Testing | pytest + pytest-django + freezegun (real Postgres); Vitest + Testing Library (jsdom); Playwright E2E smoke |
| Quality | Ruff (lint + format, line 100); ESLint `strictTypeChecked` + Prettier (width 100); GitHub Actions CI |
| Deploy images | Backend: multi-stage, gunicorn, non-root. Portal: static build served by nginx |

---

## 2. Repository map

```
backend/
  config/            settings/{base,dev,test,prod}.py, env.py (typed env readers), urls.py, celery.py
  apps/
    core/            TimeStamped/PublicId/Archivable base models, AuditLog, DomainError + exception handler,
                     RequestIdMiddleware, health view
    accounts/        Custom User (email login, public_id UUID), auth/ (cookie JWT views, CSRF),
                     permissions.py (IsAdminPortalUser, HasActionPermission), seed_admin
    branches/        Branch model + accessible_to(user), context.py (X-Branch-ID → request.branch),
                     seed_branches, GET branches/
    dashboard/       GET dashboard/summary/ (branch-scoped)
    dining/          models.py, services/ (the engine), api/ (admin views, public.py, serializers),
                     tasks.py (expire holds), seed_dining
  docker/entrypoint.sh   runs migrate only when RUN_MIGRATIONS=1

admin_portal/src/
  app/               App, providers, query-client, router, routes.tsx (lazy pages + generated placeholders)
  config/            navigation.ts (THE source of menu/routes/breadcrumbs), brand.ts
  services/          api-client.ts (Bearer, CSRF, single-flight refresh, X-Branch-ID), auth-token, branch-store, api-error
  providers/         AuthProvider/auth-context, BranchProvider/branch-context
  routes/            ProtectedRoute, GuestRoute
  layouts/           AdminLayout (sidebar + header), AuthLayout
  hooks/             useBranchQuery, useBreadcrumbs, useDismiss, usePersistentState
  components/        ui/ (design-system primitives), navigation/, feedback/, common/ModulePlaceholderPage
  features/<module>/ api/, components/, hooks/, pages/, schemas/, types, __tests__/
                     built: auth, branches, dashboard, dining
  styles/index.css   design tokens (@theme)
  test/              setup, renderApp, fixtures
admin_portal/e2e/    Playwright smoke (needs a running, seeded stack)
```

---

## 3. Business flows

### 3.1 Staff authentication ([admin-auth.md](docs/architecture/admin-auth.md))

```
Portal load → AuthProvider.restoreSession: POST auth/refresh/ (HttpOnly cookie) → GET auth/me/
  ├─ ok     → access token kept in JS memory only → protected routes render
  └─ 401    → /login
Login: GET csrf/ → POST login/ {email,password} → {access,user} + rms_admin_refresh cookie
       (HttpOnly, SameSite=Strict, Path=/api/v1/admin/auth/)
Any 401 → one shared refresh → retry once → on failure clear session → /login
Logout: POST logout/ (blacklists refresh) → clear memory + query cache
```
- Access token lasts 15 min and the refresh token 7 days; refresh tokens rotate and are blacklisted after use. Login is throttled to 5/min, refresh to 120/min.
- Only **active + `is_staff`** users can enter. All login failures return the same message.
- **Access control:** roles per branch, staff accounts and audit log ([docs/architecture/rbac.md](docs/architecture/rbac.md)). Superusers are for emergencies; give people roles under Users & Permissions → Staff.

### 3.2 Branch context ([branch-context.md](docs/architecture/branch-context.md))

```
BranchProvider → GET /admin/branches/ → pick last-used (per user, localStorage) or the first
api-client adds  X-Branch-ID: <branch public UUID>  to every /admin/* call except /admin/auth/*
BranchScopedMixin.initial(): auth → permission → resolve_branch()
   missing/malformed → 400 · unknown/archived/inaccessible → 404 · else request.branch
Every query: .filter(branch=request.branch); creates use branch=request.branch (never from the body)
Frontend cache keys: ["branch", <id>, ...] via useBranchQuery, so switching branch refetches
```

### 3.3 Dining configuration (per branch)

| Screen (portal path) | What staff configure | Backend |
|---|---|---|
| Seating Areas `/tables/seating-areas` | Sections: Indoor, Outdoor, VIP… | `sections/` |
| All Tables `/tables/all` | Table code, min/max capacity, shape, section, online flag, combinable, active/archive; list, grid, floor and timeline views | `tables/`, `stats/` |
| Floor Plan `/tables/floor-plan` | Drag positions | `PUT tables/layout/` |
| Combinations `/tables/combinations` | Predefined table sets with an effective capacity | `combinations/` |
| Blocks `/tables/blocks` | Take a table out (maintenance, private event…), single slot, full day or date range | `blocks/` |
| Weekly Schedule `/tables/weekly-schedule` | Opening periods per weekday (split and overnight allowed) | `PUT hours/` (dry_run → 409 conflicts) |
| Calendar & Overrides `/tables/calendar` | Special hours, close, holiday, restore, partial closure, online-only block; scope date/dates/range/weekday | `calendar/`, `calendar/overrides/`, `closures/` |
| Booking Rules `/tables/booking-rules` | Per-period overrides (interval, duration, buffer…) with date > weekday > every-day precedence | `booking-rules/` |
| Booking Settings `/tables/booking-settings` | Interval, durations, buffer, gap optimisation, closing policy, advance limits, guest limits, online limit, confirmation mode, allocation strategy, holds, graces | `settings/`, `settings/preview/` (live preview of unsaved values) |
| Slot Occupancy `/tables/time-slots` | Seats booked per slot: OPEN / FULL / OVERBOOKED | `slot-overview/` |

**Default settings:** 15-min interval · 60-min duration (flexible 30–120; allowed 30/45/60/90/120) · 5-min cleaning
buffer · min advance 60 min / max 30 days (online) · guests 1–20 · **online max 6** (larger groups must phone) ·
**Hybrid** confirmation · Single-table-priority allocation · 5-min checkout hold · 120-min pending-approval hold ·
15/30-min late/no-show grace.

### 3.4 Booking engine ([reservations.md](docs/architecture/reservations.md), the core IP)

```
Request (date, guests, duration, [section], [tables]) 
  → schedule.resolve_day(): branch TZ → weekly periods → date override → holiday/closed → closures/online blocks → booking rule
  → slots.generate_slots(): per segment, anchored grid; whole dining period must fit closing policy; gap-aware
  → availability.build_snapshot(): 2 queries (active table ranges + blocks), in-memory overlap checks
       overlap: [start, end + buffer) half-open; expired holds ignored at read time; overruns stay busy
  → allocation.allocate(): eligible tables/combinations ranked by strategy, tie-broken by gap fit
  → reservations service (one protocol for every mutation):
       FOR SHARE on settings row → FOR UPDATE tables in ascending id → re-check → write
       GiST exclusion constraint (table =, blocked_range &&) WHERE is_active = DB-level guarantee
       retries ×5 on lost race/deadlock → 409 "slot no longer available" + suggestions
       Idempotency-Key header → duplicates return the original
  → alternatives.suggest(): earlier/later same day, shorter allowed duration, other dates (nothing auto-picked)
```

**Reservation lifecycle** (`set_status()` is the only way to change status; every change writes a `ReservationEvent`):
```
held ─► confirmed | pending_approval | expired | cancelled
pending_approval ─► confirmed | rejected | expired | cancelled
confirmed ─► checked_in | cancelled | no_show (only after the grace period)
checked_in ─► completed ─(cleaning-done)─► tables released early
final: completed, cancelled, rejected, no_show, expired
```
Sources: `website`, `admin`, `phone`, `walk_in`. References come from `generate_reference()` (unique, short).

### 3.5 Staff reservation operations (portal)

| Flow | Notes |
|---|---|
| **Create (admin/phone)** `ReservationFormModal` | date → guests → duration → slot (**never auto-selected**) → auto or manual tables → customer → confirm. Staff may use an off-grid custom time. Always `confirmed`. A manager may **overbook** (no table, "unassigned" lane) with confirm permission |
| **Walk-in** `WalkInForm` (`/reservations/walk-in`) | Guests + date + slot only; guest details optional (NULL → "Walk-in Guest"). **Confirm & seat** (`seat_now`, current slot only → `checked_in`) or **Confirm booking**. `slots/?walk_in=true` keeps the current slot selectable |
| **Lists** `/reservations/{all,today,pending,walk-in}` | Filters: time of day, guests, table, status |
| **Drawer** `ReservationDrawer` | confirm · reject · check-in (early allowed if tables free) · complete · cleaning-done · extend (5–240 min) · cancel · no-show · reassign · reschedule (excludes itself) |
| **Timeline** `/reservations/timeline` | Per-table lanes, buffers, closures, clickable free gaps (prefilled form), zoom, filters |
| **Dashboard** | Live dining overview: table states now, upcoming today / next 2 h, walk-ins, seated, utilisation |

**Protections (409 with the affected bookings listed):** deactivating or archiving a table with upcoming bookings,
reducing its capacity below a booking, turning off `combinable` while in use, editing or deleting a combination in
use, a block that overlaps bookings, and schedule changes that conflict with bookings (dry-run first). **Nothing is
cancelled or moved automatically.**

Screens poll every **30 s**. Any mutation invalidates every query for the branch (`useDiningMutation`).

### 3.6 Customer booking via the public API (for the website)

No login. Rate limits: availability 60/min, booking 10/min per IP.
```
GET  /api/v1/public/branches/                                   list + online limits
GET  /api/v1/public/branches/{slug}/availability/?date&guests[&duration_minutes]
        → slots (server-made labels in the branch TZ), allowed durations, reasons,
          alternatives, closed reason, group_booking_required + phone (guests > 6)
POST /api/v1/public/branches/{slug}/holds/  {start_at, guest_count, duration_minutes} + Idempotency-Key
        → hold_id + hold_token (shown once), holds a table for 5 min
POST /api/v1/public/holds/{id}/confirm/  {hold_token, customer_name, customer_phone, customer_email, special_requests}
        → confirmed (auto/hybrid) or pending_approval (manual). Idempotent. Tables never exposed
POST /api/v1/public/holds/{id}/release/  {hold_token}
```
Celery beat `expire_stale_holds` runs every 60 s (housekeeping only; availability already ignores expired holds).

### 3.7 Link to the marketing site (`../nala-font-end`)
- Its `ReservationForm` has a `TODO` to send bookings. **Use §3.6. Don't build a second booking system.** Replace its
  hard-coded 18:00–21:30 slots with `availability/` (this fixes its "Mondays bookable" and "no lunch" gaps), then
  hold → confirm.
- ⚠ **Inconsistency to resolve:** the site shows one Chelsea, London address, but the API's branches are
  Gloucestershire and Redhill. The site needs a branch picker or a fixed branch slug.
- The site's **online ordering** has no backend here: `orders/` is a placeholder module (§5). Enquiries have no
  endpoint either.

---

## 4. Coding standards (as enforced and practised)

### 4.1 Backend (Django/DRF)
- **Ruff** rules `E,W,F,I,B,UP,DJ,S,C4,SIM,RUF`, line length **100**, Python 3.13 syntax, first-party `apps`/`config`.
  Migrations are excluded. CI also runs `makemigrations --check` and `check --deploy` with the prod settings.
- **App layout:** `models.py` → `services/` (business logic, pure where possible) → `api/serializers.py` →
  `api/views.py` (**thin views: validate → call service → serialise**) → `api/urls.py`. Tests live in `apps/<app>/tests/`.
- **Settings** come only from env via `config/env.py` (`env_str/bool/int/list`, which fail loudly). `prod.py` refuses
  DEBUG, empty hosts or a weak secret key.
- **Models:** inherit `TimeStampedModel`, `PublicIdModel` (UUID exposed in the API; the bigint PK is never exposed),
  `ArchivableModel` (soft archive, no hard delete). Status fields are `TextChoices` + DB `CHECK`. Integrity lives in
  DB constraints (unique, check, exclusion). Money is `DecimalField(12,2)`. All instants are UTC `timestamptz`, and
  branch-local wall times are converted with the branch IANA zone.
- **Errors:** raise `DomainError` subclasses (`BusinessRuleViolation` 422, `ConflictError` 409, `NotFoundError` 404)
  with a stable `code`. The handler returns `{"detail","code",…extra}`. DB errors → 503 and anything else → 500, with
  no stack traces. Every response carries `X-Request-ID`.
- **Security layers on every admin view:** JWT → `IsAdminPortalUser` → `HasActionPermission`
  (`required_permissions = {"GET": "dining.view_tables", "*": …}`) → `BranchScopedMixin`. New branch-owned views
  **must** use the mixin and never accept `branch` from the body.
- **Concurrency:** for anything that consumes inventory, lock rows in a fixed order (settings → reservation → tables
  by ascending id) and re-check inside the transaction. Never wait on external I/O inside a transaction (use
  holds/outbox).
- **Audit:** config changes → `core.AuditLog`; reservation changes → `ReservationEvent`.
- **Seed commands** are idempotent and refuse to run in production.
- **Tests** run against **real PostgreSQL** (exclusion constraints, locks, real-thread concurrency tests), using
  freezegun for time. Fixtures are in `conftest.py` (`api_client`, `admin_user`, `customer_user`).

### 4.2 Frontend (admin portal)
- **TypeScript is maximally strict:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `verbatimModuleSyntax`, `noUnused*`. ESLint `strictTypeChecked` + react-hooks + react-refresh. Prettier
  (100 cols, double quotes, trailing commas, semicolons). **Zero warnings is the baseline.**
- **Feature folders:** `features/<module>/{api,components,hooks,pages,schemas,types.ts,__tests__}`. Named exports
  (`export function TablesPage`). Import alias `@/`.
- **Data access:** one Axios `apiClient` only (never `fetch`). Each module has a typed `*Api.ts`. Branch data goes
  through `useBranchQuery` / module wrappers (`useDiningQuery`, `useDiningMutation`). **Never pass the branch id
  manually.** Errors are normalised with `toApiError` (`detail`, `code`, `conflicts`, field errors).
- **Mutations** invalidate the whole branch scope and show a toast (`useToast`). Forms that render errors inline pass
  `toastError: false`.
- **Forms:** React Hook Form + Zod schemas (`schemas/`), mirroring the backend rules. **The server is the authority.**
- **Routing:** add menu entries to `config/navigation.ts` (routes, breadcrumbs and placeholders are generated). When
  a page is built, register it in the `pages` map in `app/routes.tsx` as a **lazy import**.
- **UI:** reuse `components/ui/*` (Button, TextField, Fields, Card, Badge, Overlay, PageHeader, EmptyState, Tooltip,
  Toast…) and `cn()`. Use **design tokens only** (`bg-brand-900`, `text-muted`, `shadow-card`… in `styles/index.css`),
  with no hex values in components. Lucide icons.
- **Time:** format every time in the **branch** time zone (`useBranch().activeBranch.timezone`, `utils/datetime.ts`),
  never the browser's. Slot labels come from the server.
- **Honest UI:** no fake/demo data and no dead links. Unbuilt things show `ModulePlaceholderPage` or empty states.
- **Accessibility:** WCAG 2.2 AA practices (labels, focus, landmarks, keyboard, reduced motion, no horizontal
  overflow at 390 px).
- **Tests:** Vitest + Testing Library with `renderApp` and fixtures. Each page gets a `__tests__/*.test.tsx`.

### 4.3 Shared conventions
- `.editorconfig`: LF, UTF-8, 2 spaces (Python 4, max 100).
- API versioning is in the URL (`/api/v1/`). Admin endpoints live under `/admin/`, customer endpoints under `/public/`.
- Docs are kept current: update `PROJECT_STATUS.md`, the relevant `docs/architecture/*.md` and
  `open-questions.md` with each phase.
- Unresolved business rules are **not implemented** until decided (open-questions.md).

---

## 5. What's not built yet

| Area | State |
|---|---|
| Roles & Permissions / per-user branch assignment | Built: `apps/accounts/rbac.py` (catalogue), `access.py` (checks), `staff.py` (rules). Portal: `useAccess()`, `navigation.ts` permissions, `allow` on buttons |
| Branch Management CRUD | Not built; branches are seeded only, and address/phone/email are blank |
| Orders, Kitchen Display, Delivery, Menu, Inventory, Wastage, Employees, Customers, Finance, Reports, Marketing, Settings, Audit Logs UI | **Placeholders** (DB design exists in `database.md`) |
| Notifications (email/SMS/WhatsApp) | Not built; no provider decided. The outbox pattern is planned |
| Payments | Not built; gateway TBD (UK-capable). Holds are designed to take a payment step |
| Forgot password, MFA, profile/password change | Not built |
| Waiting list | Not built; integration point is `alternatives.suggest()` + `generate_slots()` |
| Customer web app | Paused / not in repo |

**Open business questions** (`docs/architecture/open-questions.md`): Q4 hold timeout (env vs admin), Q5 buffer
semantics, Q6 seating area as a hard filter, Q7 payment gateway, Q8 order status names, Q9 delivery zones, Q10
dine-in/POS, Q11 roles, Q12 recipes. Also missing: data retention, cancellation policy, tips/service charge, SMS
provider.

---

## 6. Risks & recommendations (senior review)

1. **`docker compose up --build` fails as documented**, because the `web-app` service builds `./web_app`, which isn't
   in the repo. Either start only the services you need (§7) or put `web-app` behind a compose profile
   (`profiles: ["web"]`).
2. **No `.gitattributes`, and this machine has `core.autocrlf=true`.** The `.sh` files are LF now, but a fresh clone
   would turn them into CRLF and the containers would fail with `/bin/sh^M`. Add `*.sh text eol=lf` (ideally
   `* text=auto eol=lf`).
3. **Node version:** `.nvmrc` and the Docker image use Node 26, `engines` says `>=24`, and this machine has 24.21. That
   works for local `npm` but differs from CI. Use Node 26 locally for parity.
4. **Weak dev credentials** (`nalaadmin@gmail.com` / `123`) are guarded against production, but never deploy with
   `.env.example` values.
5. **Every new admin view needs a permission.** Views that declare none are refused; see rbac.md section 8.
6. **The public API is unused** while the web app is paused. Wiring the marketing site to it (§3.7) gives real
   bookings with little new backend work.
7. The OpenAPI schema covers only auth/branches/dashboard. Annotating the dining views with drf-spectacular would
   give the marketing site a typed contract.
8. The E2E smoke test isn't in CI. Add a compose-based job once the stack can start without `web_app`.

---

## 7. Setup and run (Windows; tested against this machine's tooling)

Detected here: Docker 29.8 + Compose v5.6 (**daemon not running: start Docker Desktop**), Python 3.13.14,
Node 24.21 / npm 11.19. **Not installed:** `uv`, PostgreSQL, Redis. Use Docker (option A).

### Option A: Docker (recommended)

```powershell
# 0. Start Docker Desktop and wait until it says "Engine running"
cd C:\Users\hp\Desktop\nala\nala-admin-portal

# 1. Environment file
Copy-Item .env.example .env
#    Edit .env: set DJANGO_SECRET_KEY (generate one below) and change the three passwords
python -c "import secrets; print(secrets.token_urlsafe(64))"

# 2. Start everything EXCEPT web-app (its folder isn't in the repo)
docker compose up --build -d db redis backend celery-worker celery-beat admin-portal

# 3. Seed (once): admin user, branches, optional demo dining data
docker compose exec backend python manage.py seed_admin
docker compose exec backend python manage.py seed_branches
docker compose exec backend python manage.py seed_dining --with-reservations
```

| URL | What |
|---|---|
| http://localhost:5173 | Admin portal: sign in with **nalaadmin@gmail.com / 123** (from `DEV_ADMIN_*`) |
| http://localhost:8000/api/health/ | Health |
| http://localhost:8000/api/docs/ | Swagger |
| http://localhost:8000/django-admin/ | Django admin |

Day-to-day:
```powershell
docker compose logs -f backend admin-portal       # logs
docker compose stop                                # stop (data kept in volumes)
docker compose down -v                             # ⚠ wipes DB + Redis volumes
docker compose exec backend python manage.py makemigrations   # after model changes
```
Migrations run automatically when the `backend` container starts (`RUN_MIGRATIONS=1`). Hot reload works for both
apps: the source is bind-mounted and Vite polls.

### Option B: Hybrid (DB/Redis in Docker, code native: faster tests and debugging)

```powershell
pip install uv                                   # or: winget install astral-sh.uv
docker compose up -d db redis

# Backend: env vars from .env must be in the shell (POSTGRES_HOST=localhost etc.)
cd backend
uv sync
Get-Content ..\.env | Where-Object { $_ -match '^\s*[^#].*=' } | ForEach-Object {
  $k,$v = $_ -split '=',2; [Environment]::SetEnvironmentVariable($k.Trim(), $v.Trim('"'), 'Process') }
uv run python manage.py migrate
uv run python manage.py seed_admin; uv run python manage.py seed_branches
uv run python manage.py runserver                # :8000
# separate terminals (same env vars): Celery on Windows needs the solo pool
uv run celery -A config worker -l INFO --pool=solo
uv run celery -A config beat -l INFO

# Portal
cd ..\admin_portal
npm ci
npm run dev                                       # :5173, proxies /api → localhost:8000
```

### Quality checks (run before every commit; CI runs the same)

```powershell
# backend (Docker)
docker compose exec backend ruff check . ; docker compose exec backend ruff format --check .
docker compose exec backend pytest
# portal
cd admin_portal; npm run format:check; npm run lint; npm run typecheck; npm test; npm run build
# E2E (stack running + seed_admin)
npx playwright install chromium; npm run test:e2e
```

### Troubleshooting
| Symptom | Fix |
|---|---|
| `failed to connect to the docker API … dockerDesktopLinuxEngine` | Docker Desktop isn't running; start it |
| `unable to prepare context: path "…\web_app" not found` | You ran a plain `docker compose up`; list the services as in step 2 |
| backend exits with `/app/docker/entrypoint.sh: not found` or `^M` | CRLF line endings: `git config core.autocrlf input`, re-checkout, add `.gitattributes` |
| Login says CSRF failed / 403 | Open the portal at `http://localhost:5173` (not 127.0.0.1); check `CSRF_TRUSTED_ORIGINS` |
| "No branch access yet" after login | Run `seed_branches`; make sure the user is a superuser |
| Port 5432/6379 in use | Stop the local Postgres/Redis service, or change the published port in compose |
| Changed the DB passwords after the first start | The init script runs only on a fresh volume: `docker compose down -v`, then start again |

---

## 8. Checklist for adding a new module (e.g. Orders)

- [ ] Business rules confirmed (nothing still open in `open-questions.md`)
- [ ] Backend app `apps/<module>/`: models (base mixins, `branch` FK, constraints, TextChoices), migration, services,
      serializers, thin views with `BranchScopedMixin` + `HasActionPermission` + custom `Meta.permissions`, urls
      included in `config/urls.py`, AuditLog on config changes, `DomainError` codes
- [ ] pytest: happy path, permissions (401/403), branch isolation (other branch → 404), validation, conflicts
- [ ] Portal `features/<module>/`: typed `api/`, `types.ts`, queries via `useBranchQuery`, mutations that
      invalidate the branch scope, Zod schemas, pages with real empty/loading/error states
- [ ] Register lazy pages in `app/routes.tsx`; adjust `config/navigation.ts` if needed
- [ ] Vitest page tests; times in the branch TZ; no overflow at 390 px; keyboard and labels
- [ ] Ruff, ESLint, Prettier, typecheck and build clean; update `PROJECT_STATUS.md` + architecture doc
