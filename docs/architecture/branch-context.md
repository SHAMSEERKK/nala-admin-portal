# Branch context: how the selected branch reaches every page and query

Status: implemented. Every future module must follow these rules.

## Branches

| Code | Name | Location | Time zone | Currency |
|---|---|---|---|---|
| `GLO` | Gloucestershire | Gloucestershire, GB | Europe/London | GBP |
| `RED` | Redhill | Redhill, Surrey, GB | Europe/London | GBP |

Seeded by `python manage.py seed_branches` from `backend/apps/branches/seed_data.py`. The command is idempotent and matches branches by code. Existing branches are only overwritten with `--update`. Street address, postcode, phone and email are blank until the business supplies them.

## Flow

```text
Login ──► BranchProvider loads GET /api/v1/admin/branches/   (branches this admin may use)
          picks: last-used branch (localStorage, per user) → else first branch
          stores the id in services/branch-store.ts
                │
                ▼
   Every admin API request ──► api-client adds   X-Branch-ID: <branch public UUID>
   (not /admin/auth/*)                                   │
                                                         ▼
   Branch-scoped view (BranchScopedMixin) ──► resolve_branch(): header present? valid UUID?
                                               accessible to this user? → request.branch
                                               else 400 / 404 (never "all branches")
                │
                ▼
   queryset.filter(branch=request.branch)
```

Switching branch, from the sidebar card or the header pill on mobile and the collapsed rail:
1. Updates the store immediately, so the next requests carry the new id.
2. Remembers the choice for that user.
3. Re-renders the portal. Every branch-owned query key contains the branch id, so each page fetches the new branch's data automatically, and each branch's data is cached separately. Data from one branch is never shown under another branch's name.

## Rules for new backend endpoints

- **Branch-owned data** (orders, reservations, tables, stock, staff, …): add `BranchScopedMixin` to the view and filter with `self.scope_queryset(qs)` or `.filter(branch=request.branch)`. Create records with `branch=request.branch`; never accept `branch` from the request body.
- **Not branch-owned** (auth, the branch list itself, global menu catalogue, system settings): no mixin needed. The header is sent but ignored.
- Responses: a missing header returns `400 {"detail": "Select a branch: the X-Branch-ID header is required."}`. A malformed id returns `400`. An unknown, archived or inaccessible branch returns `404 Branch not found.`
- Order: authentication, then the branch (no access is a 404), then the permission **at that branch** (403).

## Rules for new frontend screens

- Fetch branch-owned data with `useBranchQuery(["module", "thing"], fetchThing)` from `src/hooks/useBranchQuery.ts`, not plain `useQuery`. This keys the cache by branch.
- Don't pass the branch id yourself. The API client adds `X-Branch-ID`.
- Read the current branch, for labels, time zone or currency, with `useBranch().activeBranch`.

## Who can access which branch (current policy)

`Branch.objects.accessible_to(user)`:
- **Super Admin:** every active (non-archived) branch.
- **Any other staff user:** none yet. They see a "No branch access yet" screen.

Branch assignments per user are `UserBranchRole` rows ([rbac.md](rbac.md)). `accessible_to()` returns the branches where a person has a role, or all for all-branch roles.

## Not implemented yet

- Branch Management CRUD: create, edit, archive branches, operating hours, tax and delivery zones. The model has only identity, contact and locale fields for now.
- An "All branches" combined view for Super Admins. Every page currently shows exactly one branch.
- Branch domain mapping for the customer website.
