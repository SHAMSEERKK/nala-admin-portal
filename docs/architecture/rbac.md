# Roles & permissions (multi-branch RBAC)

Extends [admin-auth.md](admin-auth.md) (sign-in) and [branch-context.md](branch-context.md) (`X-Branch-ID`).

## 1. What was there before (audit, 2026-12-14)

| Area | Finding |
|---|---|
| Applications | One backend, **one** Admin Portal (branch selector), two customer websites: Redhill (`RED`) and Gloucestershire (`GLO`). The websites are public and have no staff login or admin screens, so staff access control lives in the backend and the Admin Portal only. |
| Authentication | JWT access token (15 min, in memory) and rotating HttpOnly refresh cookie. Solid, kept as is. |
| Authorisation | Every dining, menu, orders and inventory view already declared a permission code, but codes were checked **globally**, not per branch, and nothing could grant them. |
| Branch access | `Branch.objects.accessible_to()` gave every branch to superusers and none to anyone else, so every employee had to be a superuser. |
| Data isolation | Orders, reservations, tables, menus, stock and order settings are filtered by `request.branch`. The inventory **catalogue** (items, categories, suppliers) is shared by design. |

Gaps closed by this phase:

1. The dashboard (including revenue) and the branch contact profile only checked "is staff".
2. `orders.manage_orders` covered accepting, cooking, dispatching, cancelling and settings at once, so a kitchen login could cancel orders.
3. Customer contact details and prices were returned to anyone who could see an order.
4. Permissions had no branch dimension; a view that forgot to declare a permission was open.
5. There was no staff management, password change, or way to end a person's sessions.

Modules that don't exist yet (payments, customer records, kitchen display, employees) have **no permissions**: add codes to the catalogue when they are built.

## 2. Model

```
User 1--* UserBranchRole *--1 Role 1--* RolePermission(code)
                |
                *--0..1 Branch      (NULL = every branch, only for all-branch roles)
```

- **One person, one account.** Working at both branches means two assignments, not two accounts. Roles can differ per branch.
- **Role** is defined once and shared. `scope` is `branch` (assigned at named branches) or `all` (central roles, assigned for every branch including future ones).
- **Several roles at one branch** add up (union). There are no "deny" rules.
- Assignments are revoked (`revoked_at`), never deleted. Roles are archived.
- **Super Admin** (`is_superuser`) is the break-glass account. It is created from the command line only; the API can't create or change one.

### Permission catalogue

`apps/accounts/rbac.py` is the only list of permissions. Each entry has a code, label, and the codes it `requires` (managing orders needs viewing them); required codes are added when a role is saved. Entries marked `central` (managing roles) can only be in all-branch roles.

### Default roles

| Role | Scope | Can | Can't |
|---|---|---|---|
| Owner | all | Everything, at every branch. Locked. | |
| Branch Manager | branch | Everything at their branch, including staff | Define roles, appoint managers, see other branches |
| Order Desk / Cashier | branch | Accept, dispatch and cancel orders; customer details and amounts | Kitchen steps, menu, staff, settings |
| Kitchen | branch | See orders, mark preparing / ready, mark dishes sold out, record stock usage and waste | Customer contact details, prices, revenue, cancelling |
| Reservations Host | branch | All reservation work, event bookings, table blocks | Orders, menu, table setup |
| Waiter | branch | See tables and bookings, add walk-ins, check guests in and out, see orders | Cancel, reschedule, customer contact details, amounts |
| Menu Manager | branch | Categories, products, photos, availability | Orders, bookings, staff |
| Inventory Manager | branch | Stock, waste, stocktakes, suppliers, reports | Orders, bookings, staff |

All except Owner can be edited; default roles can't be deleted. Custom roles can.

## 3. How a request is checked

1. **Who**: valid JWT, account active, `is_staff`.
2. **Password**: a temporary password must be replaced first (`password_change_required`).
3. **Which branch**: `X-Branch-ID` must name a branch the user is assigned to, otherwise 404 (existence isn't revealed).
4. **What**: the view's permission codes must be held **at that branch**, otherwise 403.
5. **Object**: every lookup is filtered by `request.branch`, so another branch's ids give 404.

`HasActionPermission` does 1 to 4. It refuses a view that declares no permission, and `test_every_admin_endpoint_is_protected` walks the URL map so a new endpoint can't be left open.

Access is read from the database on every request, so role changes, revocations and deactivations apply to the next request. Nothing about roles is stored in the token. Deactivating someone or resetting their password also ends their sessions.

Field-level rules: without `orders.view_order_customers` the customer's phone, email and address are blank (and can't be searched); without `orders.view_order_amounts` prices are `null`. Dashboard figures follow the permission of the module they come from.

## 4. Preventing privilege escalation

- You can only grant or revoke a role whose permissions you hold yourself at that branch.
- Roles that can manage staff can only be granted or revoked by someone who manages staff for **all** branches, so a branch manager can't appoint or remove managers.
- Nobody can change their own roles or deactivate themselves. This also means the last owner can't lock everyone out.
- Name, email, password and active status can be changed only if you could grant everything that person has, at every branch they work at. A Redhill manager can remove a shared waiter from Redhill, but can't reset the password they also use at Gloucestershire.
- Roles are shared, so only central users (`roles.manage_roles` for all branches) define them, and never beyond their own permissions.

## 5. API

Not branch-scoped; results are limited to what the caller may see.

| Endpoint | Permission |
|---|---|
| `GET admin/permissions/` | `staff.view_staff` or `roles.view_roles` |
| `GET/POST admin/roles/`, `GET/PATCH/DELETE admin/roles/<id>/` | read: as above; write: `roles.manage_roles` (central) |
| `GET/POST admin/staff/`, `GET/PATCH admin/staff/<id>/` | `staff.view_staff` / `staff.manage_staff` |
| `GET admin/staff/options/` | `staff.manage_staff`: branches and roles the caller may grant |
| `PUT admin/staff/<id>/access/` | `staff.manage_staff` |
| `POST admin/staff/<id>/{activate,deactivate,reset-password}/` | `staff.deactivate_staff` / `staff.manage_staff` |
| `GET admin/audit-logs/` (branch-scoped) | `audit.view_audit_log` |
| `GET admin/auth/me/` | adds `access`: permission codes and role names per branch |
| `POST admin/auth/password/` | any staff member, own password |

Every staff, role and password change is written to the audit log.

## 6. Admin Portal

- `useAccess()` gives `can(code)` for the active branch; `canCentral(code)` for central actions. It is re-read every minute, on window focus and after any 403.
- `config/navigation.ts` holds each page's permission. The sidebar, quick links and routes all use it: a hidden page is also refused when its URL is typed.
- Buttons take the permission as `allow="…"` (hidden without it); other parts use `can()`. This is convenience only; the backend decides.

## 7. Migration

`accounts/0003` adds the tables and `0004` creates the default roles. Existing superusers keep full access and need no change. There were no working non-superuser staff accounts, so nothing else is converted. Production's first owner account: `python manage.py createsuperuser`.

## 8. Adding a permission

1. Add it to `CATALOGUE` in `apps/accounts/rbac.py`.
2. Name it in the view's `required_permissions`.
3. Add it to `config/permissions.ts` in the portal, then use it in `navigation.ts`, `allow` or `can()`.

Owners get it immediately. Grant it to other roles from Users & Permissions → Roles.
