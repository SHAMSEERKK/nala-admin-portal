"""Staff accounts, role assignments and roles: the only code that changes who can do what.

Every function takes the acting user and enforces the escalation rules in
docs/architecture/rbac.md section 4. Every change is audited.
"""

from collections.abc import Iterable
from dataclasses import dataclass

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import status
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from apps.accounts.access import get_access
from apps.accounts.models import Role, RolePermission, RoleScope, User, UserBranchRole
from apps.accounts.rbac import MANAGES_PEOPLE, PERMISSIONS, with_requirements
from apps.branches.models import Branch
from apps.core.exceptions import BusinessRuleViolation, ConflictError, DomainError
from apps.core.models import audit

MANAGE = "staff.manage_staff"
VIEW = "staff.view_staff"


class NotAllowed(DomainError):
    status_code = status.HTTP_403_FORBIDDEN
    code = "not_allowed"
    default_detail = "You don't have permission to do this."


@dataclass(frozen=True)
class Grant:
    role: Role
    branch: Branch | None  # None = all branches


# --- rules ---------------------------------------------------------------------------------


def can_grant(actor: User, role: Role, branch: Branch | None) -> bool:
    """May ``actor`` give (or take away) ``role`` at ``branch``? Only with staff management
    there, only roles no stronger than their own, and roles that manage people only when they
    manage staff for every branch."""
    access = get_access(actor)
    codes = role.codes()
    if not access.has(MANAGE, branch) or not codes <= access.codes(branch):
        return False
    return not (codes & MANAGES_PEOPLE) or access.has(MANAGE, None)


def active_assignments(user: User) -> list[UserBranchRole]:
    """Uses the prefetched ``branch_roles`` when present."""
    return [a for a in user.branch_roles.all() if a.revoked_at is None and not a.role.is_archived]


def sees_assignment(actor: User, assignment: UserBranchRole) -> bool:
    access = get_access(actor)
    if assignment.branch_id is None:
        return access.has(VIEW, None)
    return access.has(VIEW, assignment.branch)


def can_manage_person(actor: User, target: User) -> bool:
    """May ``actor`` change the person's identity (name, email, password, active)? That
    affects every branch they work at, so the actor must be able to grant all they have."""
    if actor.pk == target.pk:
        return False
    if target.is_superuser:
        return actor.is_superuser
    assignments = active_assignments(target)
    if not assignments:
        return get_access(actor).has(MANAGE, None)
    return all(can_grant(actor, a.role, a.branch) for a in assignments)


def visible_staff(actor: User):
    """Staff the actor may see: everyone for central staff viewers, otherwise people with a
    role at a branch where the actor can view staff."""
    people = User.objects.filter(is_staff=True).prefetch_related(
        "branch_roles__role__permissions", "branch_roles__branch"
    )
    branch_ids = get_access(actor).branch_ids_with(VIEW)
    if branch_ids is None:
        return people
    return people.filter(
        pk__in=UserBranchRole.objects.filter(
            branch_id__in=branch_ids, revoked_at__isnull=True, role__archived_at__isnull=True
        ).values("user_id")
    )


def _require_person(actor: User, target: User) -> None:
    if actor.pk == target.pk:
        raise NotAllowed("You can't change your own account here. Ask another administrator.")
    if not can_manage_person(actor, target):
        raise NotAllowed(
            "This person has access you can't manage (a stronger role or another branch). "
            "Ask an owner.",
            code="person_not_manageable",
        )


def end_sessions(user: User) -> None:
    """Sign the person out everywhere: no refresh token of theirs works again."""
    tokens = OutstandingToken.objects.filter(user=user, blacklistedtoken__isnull=True)
    BlacklistedToken.objects.bulk_create(
        [BlacklistedToken(token=t) for t in tokens], ignore_conflicts=True
    )


# --- people --------------------------------------------------------------------------------


def create_staff(
    actor: User, *, email: str, full_name: str, phone: str, password: str, grants: list[Grant]
) -> User:
    if not grants:
        raise BusinessRuleViolation(
            "Give this person at least one role.", code="role_required", field="access"
        )
    if User.objects.filter(email__iexact=email).exists():
        raise ConflictError(
            "An account with this email already exists. One person uses one account: ask an "
            "owner to add your branch to it.",
            code="email_in_use",
            field="email",
        )
    with transaction.atomic():
        user = User.objects.create_user(
            email=email,
            password=password,
            full_name=full_name.strip(),
            phone=phone.strip(),
            is_staff=True,
            must_change_password=True,
        )
        audit(actor, None, "staff.created", user, {"email": user.email})
        set_access(actor, user, grants)
    return user


def update_staff(actor: User, target: User, changes: dict) -> User:
    _require_person(actor, target)
    before = {f: getattr(target, f) for f in changes}
    email = changes.get("email")
    if email and User.objects.filter(email__iexact=email).exclude(pk=target.pk).exists():
        raise ConflictError(
            "Another account already uses this email.", code="email_in_use", field="email"
        )
    for name, value in changes.items():
        setattr(target, name, value)
    with transaction.atomic():
        target.save(update_fields=[*changes])
        audit(
            actor,
            None,
            "staff.updated",
            target,
            {"person": target.email}
            | {f: [before[f], getattr(target, f)] for f in changes if before[f] != changes[f]},
        )
    return target


@transaction.atomic
def set_active(actor: User, target: User, active: bool) -> User:
    _require_person(actor, target)
    if target.is_active != active:
        target.is_active = active
        target.save(update_fields=["is_active"])
        if not active:
            end_sessions(target)
        action = "staff.activated" if active else "staff.deactivated"
        audit(actor, None, action, target, {"person": target.email})
    return target


@transaction.atomic
def reset_password(actor: User, target: User, password: str) -> User:
    _require_person(actor, target)
    target.set_password(password)
    target.must_change_password = True
    target.save(update_fields=["password", "must_change_password"])
    end_sessions(target)
    audit(actor, None, "staff.password_reset", target, {"person": target.email})
    return target


@transaction.atomic
def set_access(actor: User, target: User, grants: Iterable[Grant]) -> User:
    """Make ``grants`` the person's complete access, as far as the actor can see it.
    Assignments the actor can't see (other branches) are left alone."""
    if actor.pk == target.pk:
        raise NotAllowed("You can't change your own access. Ask another administrator.")
    if target.is_superuser:
        raise NotAllowed("Super Admins already have full access.")
    User.objects.select_for_update().get(pk=target.pk)

    wanted: dict[tuple[int, int | None], Grant] = {}
    for g in grants:
        if (g.role.scope == RoleScope.ALL) != (g.branch is None):
            raise BusinessRuleViolation(
                f"{g.role.name} is a role for "
                + ("all branches." if g.role.scope == RoleScope.ALL else "a specific branch."),
                code="wrong_scope",
                field="access",
            )
        wanted[(g.role.pk, g.branch.pk if g.branch else None)] = g

    current = {
        (a.role_id, a.branch_id): a
        for a in UserBranchRole.objects.filter(
            user=target, revoked_at__isnull=True, role__archived_at__isnull=True
        ).select_related("role", "branch")
    }
    added = [g for key, g in wanted.items() if key not in current]
    removed = [a for key, a in current.items() if key not in wanted and sees_assignment(actor, a)]

    for change in [*added, *removed]:
        if not can_grant(actor, change.role, change.branch):
            where = change.branch.name if change.branch else "all branches"
            raise NotAllowed(
                f"You can't give or remove the role {change.role.name} at {where}.",
                code="role_not_grantable",
            )

    for g in added:
        UserBranchRole.objects.create(user=target, role=g.role, branch=g.branch, granted_by=actor)
        audit(
            actor,
            g.branch,
            "staff.role_granted",
            target,
            {"person": target.email, "role": g.role.name},
        )
    for a in removed:
        a.revoked_at = timezone.now()
        a.save(update_fields=["revoked_at"])
        audit(
            actor,
            a.branch,
            "staff.role_revoked",
            target,
            {"person": target.email, "role": a.role.name},
        )
    return target


# --- roles ---------------------------------------------------------------------------------


def can_edit_role(actor: User, role: Role) -> bool:
    access = get_access(actor)
    return (
        not role.grants_all
        and access.has("roles.manage_roles", None)
        and role.codes() <= access.central
    )


@transaction.atomic
def save_role(
    actor: User,
    role: Role | None,
    *,
    name: str | None = None,
    description: str | None = None,
    scope: str | None = None,
    permissions: Iterable[str] | None = None,
) -> Role:
    access = get_access(actor)
    creating = role is None
    if creating:
        if not access.has("roles.manage_roles", None):
            raise NotAllowed()
        role = Role(scope=scope or RoleScope.BRANCH)
    else:
        role = Role.objects.select_for_update().get(pk=role.pk)
        if role.grants_all:
            raise NotAllowed("The Owner role always has full access.", code="role_locked")
        if not can_edit_role(actor, role):
            raise NotAllowed("This role has permissions you don't have.")
        if scope and scope != role.scope:
            if role.assignments.filter(revoked_at__isnull=True).exists():
                raise ConflictError(
                    "Remove this role from everyone before changing where it applies.",
                    code="role_in_use",
                    field="scope",
                )
            role.scope = scope

    before = set() if creating else set(role.codes())
    after = before if permissions is None else with_requirements(permissions)
    if not after:
        raise BusinessRuleViolation(
            "Choose at least one permission.", code="permission_required", field="permissions"
        )
    if not after <= access.central:
        raise NotAllowed("You can't add permissions you don't have for every branch.")
    if role.scope == RoleScope.BRANCH and any(PERMISSIONS[c].central for c in after):
        raise BusinessRuleViolation(
            "Managing roles affects every branch, so only all-branch roles can include it.",
            code="central_permission",
            field="permissions",
        )

    if name is not None:
        role.name = name.strip()
    if description is not None:
        role.description = description.strip()
    try:
        with transaction.atomic():
            role.save()
    except IntegrityError as exc:
        raise ConflictError(
            "A role with this name already exists.", code="role_name_in_use", field="name"
        ) from exc
    RolePermission.objects.filter(role=role, code__in=before - after).delete()
    RolePermission.objects.bulk_create(
        RolePermission(role=role, code=c) for c in sorted(after - before)
    )
    audit(
        actor,
        None,
        "role.created" if creating else "role.updated",
        role,
        {"name": role.name, "added": sorted(after - before), "removed": sorted(before - after)},
    )
    return role


@transaction.atomic
def delete_role(actor: User, role: Role) -> None:
    role = Role.objects.select_for_update().get(pk=role.pk)
    if role.is_system:
        raise ConflictError("Default roles can't be deleted.", code="role_locked")
    if not can_edit_role(actor, role):
        raise NotAllowed()
    count = role.assignments.filter(revoked_at__isnull=True).values("user").distinct().count()
    if count:
        people = "1 person has" if count == 1 else f"{count} people have"
        raise ConflictError(
            f"{people} this role. Give them another role first.", code="role_in_use"
        )
    role.archived_at = timezone.now()
    role.save(update_fields=["archived_at", "updated_at"])
    audit(actor, None, "role.deleted", role, {"name": role.name})
