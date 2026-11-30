# Admin Portal authentication and UI shell

Status: implemented in Phase 2. Roles, granular permissions and branch-scoped access are **not** implemented yet; see "Known limitations".

## Strategy

The Admin Portal uses JWTs from Simple JWT (configured in Phase 1) with a split token model:

| Token | Lifetime | Where it lives | Sent how |
|---|---|---|---|
| Access | 15 min (`JWT_ACCESS_MINUTES`) | JavaScript memory only (`src/services/auth-token.ts`) | `Authorization: Bearer …` header, added by the API client |
| Refresh | 7 days (`JWT_REFRESH_DAYS`) | `rms_admin_refresh` cookie: **HttpOnly**, `SameSite=Strict`, `Path=/api/v1/admin/auth/` | Automatically by the browser, only to the auth endpoints |

Neither token is ever written to `localStorage` or `sessionStorage`.

- **Rotation:** every refresh blacklists the presented refresh token and issues a new one. A refresh token can be used exactly once.
- **Revocation:** logout blacklists the refresh token and clears the cookie (`rest_framework_simplejwt.token_blacklist`).
- **CSRF:** login, refresh and logout are authenticated by a cookie, so they enforce Django's CSRF check. The SPA fetches a token from `GET csrf/`, keeps it in memory and sends it as `X-CSRFToken`. CSRF protection is not disabled anywhere.
- **Token contents:** the `user_id` claim is the user's public UUID, never the database primary key.
- **Generic errors:** an unknown email, wrong password, inactive account or non-staff account all return the same `401 {"detail": "Invalid email or password."}`.
- **Throttling:** login is limited to `ADMIN_LOGIN_THROTTLE_RATE` (default 5/min per IP) and refresh to `ADMIN_REFRESH_THROTTLE_RATE` (default 120/min per IP; refresh already requires a signed token, and staff in one restaurant often share a public IP). Behind a reverse proxy, set DRF `NUM_PROXIES` so the client IP is read correctly.

The Phase 1 endpoints `/api/v1/auth/token/` and `/api/v1/auth/token/refresh/` returned the refresh token in the response body. They were **removed** so that only one authentication strategy exists.

## Endpoints

All live under `/api/v1/admin/auth/`. Responses use DRF's default error shape, `{"detail": "..."}`, or field errors for `400`.

| Method & path | Auth | Purpose | Success |
|---|---|---|---|
| `GET csrf/` | none | Issue a CSRF token | `200 {"csrfToken": "…"}` |
| `POST login/` | CSRF | `{"email", "password"}` | `200 {"access", "user"}` + refresh cookie |
| `POST refresh/` | CSRF + refresh cookie | Rotate the refresh cookie | `200 {"access"}` + new cookie |
| `POST logout/` | CSRF | Revoke the refresh token, clear the cookie | `204` |
| `GET me/` | Bearer access token | Current admin profile | `200 {"id", "name", "email", "is_active", "is_staff", "is_superuser"}` |

`id` is the public UUID. Error codes: `400` (validation), `401` (bad credentials or expired session), `403` (CSRF failure, or a non-admin token on `me/`), `429` (throttled).

The OpenAPI schema is at `/api/docs/`.

## Admin access policy (Phase 2)

`apps.accounts.permissions.IsAdminPortalUser` allows users who are authenticated, active and `is_staff`. Customer accounts (`is_staff=False`) are refused at login and on every admin API. Future RBAC extends `is_admin_portal_user()` and `IsAdminPortalUser`; the auth flow itself won't need to change.

## Development admin seeder

```sh
docker compose exec backend python manage.py seed_admin
docker compose exec backend python manage.py seed_admin --reset-password   # reset the password
```

- Default credentials come from `DEV_ADMIN_NAME`, `DEV_ADMIN_EMAIL` and `DEV_ADMIN_PASSWORD` in `.env` (`Nala Admin`, `nalaadmin@gmail.com`, `123`). They can also be passed as `--name`, `--email` and `--password`.
- The command is idempotent. It never resets an existing password without `--reset-password`. It refuses to promote an existing non-admin account. It never prints the password.
- It refuses to run when `DJANGO_ENV=production`; `config.settings.prod` forces that value.
- The weak password is set directly with Django's password hasher. The global `AUTH_PASSWORD_VALIDATORS` are unchanged.
- It never runs automatically on container start.

## Development vs production cookies

| Setting | Development | Production |
|---|---|---|
| Refresh cookie `Secure` | `false` (http://localhost) | forced `true` |
| Refresh cookie `SameSite` | `Strict` | `Strict` (env `ADMIN_REFRESH_COOKIE_SAMESITE`) |
| Refresh cookie `Domain` | host-only | host-only, or a parent domain via `ADMIN_REFRESH_COOKIE_DOMAIN` if the portal and API are on sibling subdomains |
| CSRF cookie | readable | `HttpOnly` + `Secure`; the SPA uses `GET csrf/` instead of reading the cookie |
| Origin | Vite dev server proxies `/api` → backend (same origin) | Serve the SPA and API on the same site; add the portal origin to `CSRF_TRUSTED_ORIGINS` and `CORS_ALLOWED_ORIGINS` |

## Frontend structure (`admin_portal/src`)

```text
app/           App, providers, router, route table (module routes generated from config)
config/        brand.ts (replaceable identity), navigation.ts (single navigation source)
services/      api-client.ts (Axios: auth header, CSRF, single-flight refresh), auth-token.ts
providers/     AuthProvider (session via TanStack Query) + auth-context (useAuth)
routes/        ProtectedRoute, GuestRoute
layouts/       AdminLayout (sidebar + header + outlet), AuthLayout (split-screen login)
features/auth  api, schemas (zod), components (LoginForm), pages (LoginPage, lazy-loaded)
features/dashboard  DashboardPage, KpiCard, QuickAccess
components/    ui/ (Button, TextField, PasswordField, Card, Badge, Avatar, EmptyState, PageHeader,
               Tooltip, Spinner), navigation/ (Sidebar, SidebarNavItem, AdminHeader, Breadcrumbs,
               ProfileMenu), feedback/ (loader, error, not-found), common/ModulePlaceholderPage
hooks/         useBreadcrumbs, usePersistentBoolean (sidebar collapsed preference)
styles/        index.css: design tokens (@theme) taken from the HTML prototype
```

### Session lifecycle

1. On load, `AuthProvider` runs `restoreSession` (refresh, then `me`) as a TanStack Query, so it runs once even under StrictMode. `ProtectedRoute` shows a loader until it settles, so protected pages never flash.
2. Login stores the access token in memory and puts the user in the session query. `GuestRoute` then redirects to the originally requested page or `/`.
3. Any `401` triggers one shared refresh. Concurrent requests wait for it and retry once. If refresh fails, the session is cleared, cached data is dropped and the user lands on `/login`.
4. Logout calls `logout/`, clears the in-memory token and removes every cached query.

### Navigation and placeholders

- `config/navigation.ts` defines sections, then modules, then sub-pages, each with an id, label, Lucide icon, path, description and display order. `permission` is a reserved, unevaluated field for future RBAC.
- Routes are generated from this config. Each module root redirects to its first sub-page, and every sub-page renders the shared `ModulePlaceholderPage`, so no menu link can be dead.
- To add a page, add an entry to the config. When a module is built, replace its placeholder element in `app/routes.tsx` with the real page.

### Navigation decisions (versus the Phase 2 brief)

- **"Walk-in Bookings" became "Walk-in & Phone Bookings".** Parties above the group threshold are routed to a phone call (decision Q3), and staff enter those bookings here. "Group Bookings" is kept as a view of those large parties.
- **"Wastage Reports" appears only under Reports & Analytics,** not also under Expiry & Wastage, to avoid a duplicate menu entry.
- **"Customer Management" is labelled "Customers & Feedback",** matching the HTML prototype.
- **"Kitchen Display System" is labelled "Kitchen Display"** so it fits the sidebar width.

### Dashboard

No business data exists yet, so every widget shows an empty state rather than sample figures: KPIs, revenue, order distribution, recent orders, reservations and branch performance. Quick-access tiles are generated from the navigation config. No demo data is stored anywhere.

### Header integration points

Not rendered yet, to avoid fake UI: global search, notifications and account settings. The branch selector and `X-Branch-ID` are now implemented; see [branch-context.md](branch-context.md).

## Known limitations

- An access token stays valid until it expires (at most 15 minutes) after logout. Logout revokes the refresh token, and the SPA discards the access token immediately.
- Two browser tabs refreshing at exactly the same moment can race on rotation. The losing tab is signed out and asked to sign in again.
- There is no forgot-password, remember-me, profile editing, password change or MFA. These are deliberately absent rather than shown as dead links.
- There is no RBAC, menu filtering by permission or branch scoping yet. Every staff user sees every menu item.
- The Playwright smoke test (`admin_portal/e2e/`, `npm run test:e2e`) needs the stack running and the admin seeded, so it is not part of CI yet.
- Chrome logs one expected `401` from `refresh/` to the console when a signed-out page loads; it is the "no session" answer, not an error.
