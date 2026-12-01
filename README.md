# RMS — Restaurant Management System

A multi-branch restaurant platform: an admin portal for staff (built first), a customer web app (built later), and a shared Django API.

| Folder | What it is |
|--------|------------|
| `backend/` | Django 5.2 LTS + DRF API, Celery workers, PostgreSQL 17, Redis |
| `admin_portal/` | Staff admin portal: React 19, TypeScript (strict), Vite, Tailwind, TanStack Query |
| `web_app/` | Customer web app: later phase (see its README) |
| `infra/` | Docker support files (Postgres init script) |
| `docs/architecture/` | Database design and open requirement questions |
| `my docs/` | Original specs and design prototypes (reference only, do not edit) |

## Versions

| Tool | Version |
|------|---------|
| Python | 3.13 (uv-managed) |
| Django | 5.2 LTS |
| PostgreSQL | 17 |
| Redis | 8 |
| Node.js | 26 LTS |
| React | 19.3 |
| TypeScript | 6.0 (7.0 is not yet supported by typescript-eslint) |
| Vite | 8.3 |

## Run with Docker (recommended)

Requires Docker Desktop (or another Docker engine with Compose v2).

```sh
cp .env.example .env          # then change the passwords and DJANGO_SECRET_KEY
docker compose up --build
```

| URL | Service |
|-----|---------|
| http://localhost:5173 | Admin portal |
| http://localhost:8000/api/health/ | API health check |
| http://localhost:8000/api/docs/ | Swagger / OpenAPI docs |
| http://localhost:8000/django-admin/ | Django maintenance admin |

Migrations run automatically when the `backend` container starts. Celery workers never run them.

### Seed data (development)

Run these once the stack is up, in this order. Every seeder is **idempotent** (safe to run again; existing data is skipped):

```sh
docker compose exec backend python manage.py seed_admin       # 1. Super Admin login
docker compose exec backend python manage.py seed_branches    # 2. Branches (required by the rest)
docker compose exec backend python manage.py seed_menu        # 3. Menu (needed for online orders)
docker compose exec backend python manage.py seed_dining --with-reservations   # 4. Tables, hours, sample bookings
docker compose exec backend python manage.py seed_inventory   # 5. Inventory catalogue and stock
```

| # | Command | What it creates | Options | Production |
|---|---|---|---|---|
| 1 | `seed_admin` | The development Super Admin, **nalaadmin@gmail.com** / **123** (from `DEV_ADMIN_*` in `.env`) | `--email`, `--name`, `--password`, `--reset-password` | Refused |
| 2 | `seed_branches` | Branches **Gloucestershire** (GLO) and **Redhill** (RED): GB, Europe/London, GBP | `--update` overwrites seeded fields on existing branches | Allowed (reference data) |
| 3 | `seed_menu` | The NALA menu in every branch: 15 courses, 100 dishes, prices, Veg/Vegan marks, chillies and options | `--branch RED` (one branch), `--reset` (wipe the branch's menu first) | Allowed; `--reset` refused |
| 4 | `seed_dining` | Seating areas, tables, combinations and opening hours per branch | `--with-reservations` (sample bookings for today and tomorrow), `--reset` | Refused |
| 5 | `seed_inventory` | Inventory categories, suppliers, 18 items with reorder levels, and stock per branch: batches expiring soon, an expired batch written off as waste, low and out-of-stock items, past usage and waste | `--reset` (wipe the branches' stock first) | Refused |

Other commands:

| Command | Purpose |
|---|---|
| `expire_inventory` | Write off expired stock as waste now (Celery beat normally does this every 15 minutes) |
| `createsuperuser` | Create a real (non-development) admin |

Then open http://localhost:5173 and sign in with **nalaadmin@gmail.com** / **123**. `seed_admin` never resets an existing password unless you pass `--reset-password`. The weak password is for local testing only.

Admin auth endpoints live under `/api/v1/admin/auth/` (`csrf/`, `login/`, `refresh/`, `logout/`, `me/`). The access token is held in memory and the refresh token in an HttpOnly cookie. Details: [docs/architecture/admin-auth.md](docs/architecture/admin-auth.md).

## Run without Docker

You need PostgreSQL 17 and Redis running locally, plus [uv](https://docs.astral.sh/uv/) and Node 26.

```sh
# Backend
cd backend
uv sync
uv run python manage.py migrate
uv run python manage.py runserver

# Celery (separate terminals)
uv run celery -A config worker -l INFO
uv run celery -A config beat -l INFO

# Admin portal
cd admin_portal
npm ci
npm run dev
```

The backend reads its settings from environment variables. Export the variables from `.env`, or point your shell or IDE at it.

## Quality checks

```sh
# Backend
cd backend
uv run ruff check . && uv run ruff format --check .
uv run pytest                     # needs PostgreSQL

# Admin portal
cd admin_portal
npm run lint && npm run typecheck && npm run format:check
npm test
npm run build

# End-to-end smoke test (needs `docker compose up` + `seed_admin`)
npx playwright install chromium   # once
npm run test:e2e
```

GitHub Actions (`.github/workflows/ci.yml`) runs all of the above against Postgres 17 and Redis 8, and also builds the production Docker images.

## Architecture notes

- **Multi-branch**: one database, with a `branch_id` column on every branch-scoped table. Branch access is enforced in the API layer, and Postgres row-level security can be added later. See `docs/architecture/database.md`.
- **API layout**: `/api/v1/admin/` (staff; auth under `/api/v1/admin/auth/`), `/api/v1/public/` (customer site, later). Module endpoints are added phase by phase.
- **Branch context**: the portal sends the selected branch as `X-Branch-ID` on every admin request; branch-scoped views use `BranchScopedMixin` and `request.branch`. Rules for new modules: [docs/architecture/branch-context.md](docs/architecture/branch-context.md).
- **Tables & reservations**: availability, allocation, concurrency and API are described in [docs/architecture/reservations.md](docs/architecture/reservations.md).
- **Inventory, expiry & wastage**: batches, the stock ledger, the expiry scheduler, waste review, stocktakes and reports are described in [docs/architecture/inventory.md](docs/architecture/inventory.md).
- **Admin portal**: navigation, routes, breadcrumbs and placeholder pages all come from `admin_portal/src/config/navigation.ts`. Design tokens are in `admin_portal/src/styles/index.css`.
- **Project status**: see [PROJECT_STATUS.md](PROJECT_STATUS.md).
- **Settings**: `config/settings/{base,dev,test,prod}.py`. The production settings refuse to start if `DEBUG` is on, the allowed hosts are empty, or the secret key is weak.
- **Open business rules**: `docs/architecture/open-questions.md` tracks what has been decided and what hasn't. Nothing still open there is implemented.
