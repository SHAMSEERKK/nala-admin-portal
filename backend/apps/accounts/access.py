"""What one person may do, per branch. The single place permissions are evaluated.

Read from the database once per request (cached on the request's user object), so role
changes and revocations apply to the next request.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field

from apps.accounts.rbac import ALL_CODES

NONE: frozenset[str] = frozenset()


@dataclass(frozen=True)
class Access:
    #: Permissions held at every branch (all-branch roles; everything for Super Admins).
    central: frozenset[str] = NONE
    #: True when at least one all-branch role (or Super Admin) applies.
    all_branches: bool = False
    #: Extra permissions by branch primary key.
    by_branch: dict[int, frozenset[str]] = field(default_factory=dict)

    def codes(self, branch) -> frozenset[str]:
        """Permissions at ``branch`` (None = at every branch)."""
        if branch is None:
            return self.central
        return self.central | self.by_branch.get(branch.pk, NONE)

    def has(self, codes: str | Iterable[str], branch) -> bool:
        wanted = {codes} if isinstance(codes, str) else set(codes)
        return wanted <= self.codes(branch)

    def has_anywhere(self, code: str) -> bool:
        return code in self.central or any(code in c for c in self.by_branch.values())

    def branch_ids_with(self, code: str) -> set[int] | None:
        """Branches where ``code`` is held; None means every branch."""
        if code in self.central:
            return None
        return {pk for pk, codes in self.by_branch.items() if code in codes}


def get_access(user) -> Access:
    if not (user and user.is_authenticated and user.is_active and user.is_staff):
        return Access()
    cached = getattr(user, "_rbac_access", None)
    if cached is None:
        cached = user._rbac_access = _load(user)
    return cached


def _load(user) -> Access:
    if user.is_superuser:
        return Access(central=ALL_CODES, all_branches=True)
    central: set[str] = set()
    all_branches = False
    by_branch: dict[int, set[str]] = {}
    assignments = (
        user.branch_roles.filter(revoked_at__isnull=True, role__archived_at__isnull=True)
        .select_related("role")
        .prefetch_related("role__permissions")
    )
    for a in assignments:
        if a.branch_id is None:
            all_branches = True
            central |= a.role.codes()
        else:
            by_branch.setdefault(a.branch_id, set()).update(a.role.codes())
    return Access(
        central=frozenset(central),
        all_branches=all_branches,
        by_branch={pk: frozenset(codes) for pk, codes in by_branch.items()},
    )
