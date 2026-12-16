"""Roles, branch isolation and privilege escalation (docs/architecture/rbac.md)."""

from decimal import Decimal
from io import StringIO

import pytest
from django.core.management import call_command
from django.urls import URLPattern, get_resolver
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.access import Access
from apps.accounts.auth.views import AdminMeView, AdminPasswordView
from apps.accounts.models import Role, RolePermission, User, UserBranchRole
from apps.accounts.permissions import HasActionPermission
from apps.accounts.rbac import ALL_CODES, CATALOGUE, PERMISSIONS, create_default_roles
from apps.branches.models import Branch
from apps.branches.views import AccessibleBranchListView
from apps.core.models import AuditLog
from apps.menu.models import MenuCategory, MenuItem
from apps.orders.models import Order, OrderItem

pytestmark = pytest.mark.django_db

API = "/api/v1/admin"
PASSWORD = "Temporary-Pass-42"


@pytest.fixture(autouse=True)
def roles(db):
    create_default_roles(Role, RolePermission)
    return {r.code: r for r in Role.objects.filter(code__isnull=False)}


@pytest.fixture
def branches(db):
    call_command("seed_branches", stdout=StringIO())
    return {b.code: b for b in Branch.objects.all()}


@pytest.fixture
def red(branches):
    return branches["RED"]


@pytest.fixture
def glo(branches):
    return branches["GLO"]


@pytest.fixture
def make(roles):
    """make("a@n.test", ("waiter", red), ("owner", None)) -> staff user with those roles."""

    def _make(email, *grants, **extra):
        user = User.objects.create_user(
            email=email, password=PASSWORD, full_name=email.split("@")[0], is_staff=True, **extra
        )
        for role, branch in grants:
            UserBranchRole.objects.create(
                user=user, role=roles[role] if isinstance(role, str) else role, branch=branch
            )
        return user

    return _make


def client(user, branch=None) -> APIClient:
    c = APIClient()
    headers = {"HTTP_AUTHORIZATION": f"Bearer {RefreshToken.for_user(user).access_token}"}
    if branch is not None:
        headers["HTTP_X_BRANCH_ID"] = str(branch.public_id)
    c.credentials(**headers)
    return c


def make_order(branch, **kwargs) -> Order:
    order = Order.objects.create(
        branch=branch,
        customer_name="Asha Rao",
        customer_email="asha@example.com",
        customer_phone="07700 900123",
        delivery_address="1 High Street, Redhill",
        subtotal=Decimal("20.00"),
        delivery_fee=Decimal("3.50"),
        total=Decimal("23.50"),
        **kwargs,
    )
    OrderItem.objects.create(
        order=order, name="Dosa", unit_price="10.00", quantity=2, line_total="20.00"
    )
    return order


def grants(*pairs):
    return [{"role": str(r.public_id), "branch": str(b.public_id) if b else None} for r, b in pairs]


# --- catalogue and coverage ----------------------------------------------------------------


def admin_views(patterns=None, prefix=""):
    for p in patterns if patterns is not None else get_resolver().url_patterns:
        route = prefix + str(p.pattern)
        if isinstance(p, URLPattern):
            if route.startswith("api/v1/admin/"):
                yield route, p.callback.view_class
        else:
            yield from admin_views(p.url_patterns, route)


def test_every_admin_endpoint_is_protected():
    """A new admin endpoint must declare permissions for every method it handles."""
    own_account = {AdminMeView, AdminPasswordView, AccessibleBranchListView}
    checked = 0
    for route, view in admin_views():
        if route.startswith("api/v1/admin/auth/") and not view.authentication_classes:
            continue  # sign-in endpoints
        if view in own_account:
            continue
        assert view.permission_classes == [HasActionPermission], route
        if not hasattr(view, "get_required_permissions"):
            for method in ("get", "post", "put", "patch", "delete"):
                if hasattr(view, method):
                    codes = view.required_permissions.get(
                        method.upper(), view.required_permissions.get("*")
                    )
                    codes = {codes} if isinstance(codes, str) else set(codes or ())
                    assert codes, f"{method} {route} declares no permission"
                    assert codes <= ALL_CODES, f"{route}: {codes} not in the catalogue"
        checked += 1
    assert checked > 60


def test_catalogue_is_consistent():
    codes = [p.code for m in CATALOGUE for p in m.permissions]
    assert len(codes) == len(set(codes))
    assert all(r in PERMISSIONS for p in PERMISSIONS.values() for r in p.requires)


def test_default_roles_are_created_once_and_never_overwritten(roles):
    roles["waiter"].permissions.filter(code="menu.view_menu").delete()
    assert create_default_roles(Role, RolePermission) == []
    assert "menu.view_menu" not in Role.objects.get(code="waiter").codes()


# --- branch isolation ----------------------------------------------------------------------


def test_staff_only_reach_their_own_branch(make, red, glo):
    user = make("m@n.test", ("branch-manager", red))
    mine, theirs = make_order(red), make_order(glo)

    assert [b["code"] for b in client(user).get(f"{API}/branches/").json()] == ["RED"]
    assert client(user, red).get(f"{API}/orders/").json()["count"] == 1
    # the other branch in the header, for every kind of data
    for path in (
        "orders/",
        f"orders/{theirs.public_id}/",
        "orders/summary/",
        "dining/reservations/",
        "dining/tables/",
        "menu/items/",
        "inventory/items/",
        "dashboard/summary/",
        "branches/current/profile/",
        "audit-logs/",
    ):
        assert client(user, glo).get(f"{API}/{path}").status_code == 404, path
    # the other branch's record through their own branch
    assert client(user, red).get(f"{API}/orders/{theirs.public_id}/").status_code == 404
    assert client(user, red).get(f"{API}/orders/{mine.public_id}/").status_code == 200


def test_same_person_has_different_rights_per_branch(make, red, glo):
    user = make("both@n.test", ("branch-manager", red), ("waiter", glo))

    assert client(user, red).get(f"{API}/branches/current/profile/").status_code == 200
    assert client(user, glo).get(f"{API}/branches/current/profile/").status_code == 403
    assert client(user, glo).get(f"{API}/orders/").status_code == 200

    access = client(user).get(f"{API}/auth/me/").json()["access"]
    assert access["central"] == []
    assert access["branches"][str(red.public_id)]["roles"] == ["Branch Manager"]
    assert access["branches"][str(glo.public_id)]["roles"] == ["Waiter"]
    assert "staff.manage_staff" not in access["branches"][str(glo.public_id)]["permissions"]


def test_several_roles_at_one_branch_add_up(make, red):
    user = make("k@n.test", ("kitchen", red), ("menu-manager", red))
    codes = set(
        client(user)
        .get(f"{API}/auth/me/")
        .json()["access"]["branches"][str(red.public_id)]["permissions"]
    )
    assert {"orders.update_preparation", "menu.manage_menu"} <= codes


def test_owner_reaches_every_branch_including_new_ones(make, red, glo):
    owner = make("o@n.test", ("owner", None))
    new = Branch.objects.create(code="NEW", name="New Branch", slug="new-branch")
    for branch in (red, glo, new):
        assert client(owner, branch).get(f"{API}/orders/").status_code == 200


def test_staff_without_a_role_have_nothing(make, red):
    user = make("none@n.test")
    assert client(user).get(f"{API}/branches/").json() == []
    assert client(user, red).get(f"{API}/orders/").status_code == 404
    assert client(user).get(f"{API}/staff/").status_code == 403


def test_django_permissions_and_groups_grant_nothing(make, red):
    from django.contrib.auth.models import Permission

    user = make("w@n.test", ("waiter", red))
    user.user_permissions.set(Permission.objects.all())
    assert client(user, red).get(f"{API}/branches/current/profile/").status_code == 403


# --- orders --------------------------------------------------------------------------------


def test_kitchen_sees_food_but_not_customers_or_money(make, red):
    order = make_order(red, status="accepted")
    kitchen = client(make("chef@n.test", ("kitchen", red)), red)

    row = kitchen.get(f"{API}/orders/").json()["results"][0]
    assert (row["customer_phone"], row["delivery_address"], row["total"]) == ("", "", None)
    body = kitchen.get(f"{API}/orders/{order.public_id}/").json()
    assert body["items"][0]["name"] == "Dosa"
    assert body["items"][0]["unit_price"] is None
    assert body["customer_email"] == "" and body["subtotal"] is None
    assert body["allowed_next"] == ["preparing"]  # not "cancelled"
    # a phone number can't be confirmed by searching for it
    assert kitchen.get(f"{API}/orders/?search=07700").json()["count"] == 0

    url = f"{API}/orders/{order.public_id}/status/"
    assert kitchen.post(url, {"status": "preparing"}, format="json").status_code == 200
    cancel = {"status": "cancelled", "reason": "x"}
    assert kitchen.post(url, cancel, format="json").status_code == 403
    assert kitchen.post(url, {"status": "nonsense"}, format="json").status_code == 400
    assert kitchen.post(url, ["cancelled"], format="json").status_code == 400
    assert kitchen.get(f"{API}/orders/settings/").status_code == 403


def test_order_desk_accepts_but_does_not_cook(make, red):
    order = make_order(red)
    desk = client(make("desk@n.test", ("order-desk", red)), red)
    url = f"{API}/orders/{order.public_id}/status/"
    body = desk.post(url, {"status": "accepted"}, format="json").json()
    assert body["customer_phone"] and body["total"] == "23.50"
    assert desk.post(url, {"status": "preparing"}, format="json").status_code == 403


def test_kitchen_marks_sold_out_but_cannot_change_price(make, red):
    item = MenuItem.objects.create(
        branch=red,
        category=MenuCategory.objects.create(branch=red, name="Mains"),
        name="Dosa",
        price="10.00",
    )
    kitchen = client(make("chef@n.test", ("kitchen", red)), red)
    url = f"{API}/menu/items/{item.public_id}/"
    assert kitchen.patch(url, {"is_available": False}, format="json").status_code == 200
    both = {"is_available": True, "price": "1.00"}
    assert kitchen.patch(url, both, format="json").status_code == 403
    assert kitchen.delete(url).status_code == 403
    assert kitchen.delete(url + "image/").status_code == 403


def test_dashboard_figures_follow_permissions(make, red):
    make_order(red)
    waiter = client(make("w@n.test", ("waiter", red)), red)
    metrics = waiter.get(f"{API}/dashboard/summary/").json()["metrics"]
    assert metrics["revenue_today"] is None and metrics["inventory_alerts"] is None
    assert metrics["orders_today"] == 1
    assert waiter.get(f"{API}/orders/summary/").json()["value_today"] is None
    chef = client(make("chef@n.test", ("kitchen", red)), red)
    assert chef.get(f"{API}/dashboard/summary/").status_code == 403


# --- staff management ----------------------------------------------------------------------


def new_person(*access, email="new@n.test", **extra):
    return {
        "full_name": "New Person",
        "email": email,
        "password": PASSWORD,
        "access": grants(*access),
        **extra,
    }


def test_manager_adds_staff_to_their_branch_only(make, roles, red, glo):
    manager = client(make("m@n.test", ("branch-manager", red)))

    r = manager.post(f"{API}/staff/", new_person((roles["waiter"], red)), format="json")
    assert r.status_code == 201, r.json()
    assert r.json()["must_change_password"] is True
    assert [a["branch"]["name"] for a in r.json()["access"]] == [red.name]

    for access in (
        [(roles["waiter"], glo)],  # another branch
        [(roles["waiter"], red), (roles["waiter"], glo)],
        [(roles["owner"], None)],  # stronger
        [(roles["branch-manager"], red)],  # a peer who manages people
    ):
        body = new_person(*access, email="other@n.test")
        assert manager.post(f"{API}/staff/", body, format="json").status_code == 403
    assert not User.objects.filter(email="other@n.test").exists()  # nothing half-created


def test_staff_needs_a_role_the_right_scope_and_a_strong_password(make, roles, red):
    owner = client(make("o@n.test", ("owner", None)))
    post = lambda body: owner.post(f"{API}/staff/", body, format="json")  # noqa: E731
    assert post(new_person()).status_code == 422
    assert post(new_person((roles["waiter"], None))).json()["code"] == "wrong_scope"
    assert post(new_person((roles["owner"], red))).json()["code"] == "wrong_scope"
    assert "password" in post(new_person((roles["waiter"], red), password="123")).json()


def test_one_person_one_account(make, roles, red, glo):
    make("w@n.test", ("waiter", glo))
    manager = client(make("m@n.test", ("branch-manager", red)))
    body = new_person((roles["waiter"], red), email="W@n.test")
    r = manager.post(f"{API}/staff/", body, format="json")
    assert (r.status_code, r.json()["code"]) == (409, "email_in_use")


def test_manager_sees_only_their_staff_and_not_other_assignments(make, red, glo):
    make("o@n.test", ("owner", None))
    make("g@n.test", ("waiter", glo))
    shared = make("s@n.test", ("waiter", red), ("kitchen", glo))
    manager = client(make("m@n.test", ("branch-manager", red)))

    rows = {r["email"]: r for r in manager.get(f"{API}/staff/").json()}
    assert set(rows) == {"m@n.test", "s@n.test"}
    assert [a["role"]["name"] for a in rows["s@n.test"]["access"]] == ["Waiter"]
    assert rows["s@n.test"]["has_other_access"] is True
    assert rows["s@n.test"]["manageable"] is False

    # can't touch the account they also use at the other branch...
    url = f"{API}/staff/{shared.public_id}/"
    assert manager.patch(url, {"email": "x@n.test"}, format="json").status_code == 403
    reset = {"password": PASSWORD + "x"}
    assert manager.post(url + "reset-password/", reset, format="json").status_code == 403
    assert manager.post(url + "deactivate/").status_code == 403
    # ...but can end their work at this branch, leaving the other branch alone
    assert manager.put(url + "access/", {"access": []}, format="json").status_code == 204
    left = shared.branch_roles.filter(revoked_at__isnull=True)
    assert [a.branch for a in left] == [glo]


def test_nobody_changes_their_own_access(make, roles, red):
    for email, role, branch in (("m@n.test", "branch-manager", red), ("o@n.test", "owner", None)):
        user = make(email, (role, branch))
        url = f"{API}/staff/{user.public_id}/"
        c = client(user)
        body = {"access": grants((roles["owner"], None))}
        assert c.put(url + "access/", body, format="json").status_code == 403
        assert c.post(url + "deactivate/").status_code == 403


def test_managers_cannot_act_on_peers_owners_or_super_admins(make, roles, red, admin_user):
    manager = client(make("m@n.test", ("branch-manager", red)))
    peer = make("peer@n.test", ("branch-manager", red))
    owner = make("o@n.test", ("owner", None))
    assert (
        manager.put(
            f"{API}/staff/{peer.public_id}/access/", {"access": []}, format="json"
        ).status_code
        == 403
    )
    for target in (owner, admin_user):
        assert manager.post(f"{API}/staff/{target.public_id}/deactivate/").status_code == 404
    assert client(owner).post(f"{API}/staff/{admin_user.public_id}/deactivate/").status_code == 403


def test_revoking_applies_to_the_next_request(make, red):
    waiter = make("w@n.test", ("waiter", red))
    c = client(waiter, red)
    assert c.get(f"{API}/orders/").status_code == 200
    owner = client(make("o@n.test", ("owner", None)))
    owner.put(f"{API}/staff/{waiter.public_id}/access/", {"access": []}, format="json")
    assert c.get(f"{API}/orders/").status_code == 404
    assert AuditLog.objects.filter(action="staff.role_revoked", branch=red).count() == 1


def test_deactivating_ends_access_and_sessions(make, red):
    waiter = make("w@n.test", ("waiter", red))
    refresh = RefreshToken.for_user(waiter)
    c = client(waiter, red)
    owner = client(make("o@n.test", ("owner", None)))
    assert owner.post(f"{API}/staff/{waiter.public_id}/deactivate/").status_code == 200
    assert c.get(f"{API}/orders/").status_code == 401

    # reactivated: old sessions stay dead
    owner.post(f"{API}/staff/{waiter.public_id}/activate/")
    web = APIClient()
    web.cookies["rms_admin_refresh"] = str(refresh)
    assert web.post(f"{API}/auth/refresh/").status_code == 401


def test_temporary_password_must_be_replaced(make, red):
    user = make("w@n.test", ("waiter", red), must_change_password=True)
    c = client(user, red)
    blocked = c.get(f"{API}/orders/")
    assert (blocked.status_code, blocked.json()["code"]) == (403, "password_change_required")

    url = f"{API}/auth/password/"
    wrong = {"current_password": "nope", "new_password": "Another-Good-One-7"}
    assert c.post(url, wrong, format="json").status_code == 400
    right = {"current_password": PASSWORD, "new_password": "Another-Good-One-7"}
    r = c.post(url, right, format="json")
    assert r.status_code == 200
    assert c.get(f"{API}/orders/").status_code == 401  # the old token is dead
    c.credentials(
        HTTP_AUTHORIZATION=f"Bearer {r.json()['access']}", HTTP_X_BRANCH_ID=str(red.public_id)
    )
    assert c.get(f"{API}/orders/").status_code == 200


def test_options_list_only_what_can_be_granted(make, red):
    body = client(make("m@n.test", ("branch-manager", red))).get(f"{API}/staff/options/").json()
    assert [b["name"] for b in body["branches"]] == [red.name]
    names = {r["name"] for r in body["branches"][0]["roles"]}
    assert "Waiter" in names and "Branch Manager" not in names
    assert body["all_branches"] == []


# --- roles ---------------------------------------------------------------------------------


def test_owner_creates_edits_and_deletes_a_custom_role(make, red):
    owner = client(make("o@n.test", ("owner", None)))
    body = {"name": "Runner", "permissions": ["orders.dispatch_orders"]}
    r = owner.post(f"{API}/roles/", body, format="json")
    assert r.status_code == 201, r.json()
    role = r.json()
    assert role["permissions"] == ["orders.dispatch_orders", "orders.view_orders"]  # + required

    runner = make("r@n.test", (Role.objects.get(public_id=role["id"]), red))
    c = client(runner, red)
    assert c.get(f"{API}/menu/items/").status_code == 403
    url = f"{API}/roles/{role['id']}/"
    owner.patch(url, {"permissions": ["menu.view_menu"]}, format="json")
    assert c.get(f"{API}/menu/items/").status_code == 200  # applies at once
    assert c.get(f"{API}/orders/").status_code == 403

    assert owner.delete(url).json()["code"] == "role_in_use"
    runner.branch_roles.update(revoked_at=timezone.now())
    assert owner.delete(url).status_code == 204
    assert owner.get(url).status_code == 404
    assert owner.post(f"{API}/roles/", body, format="json").status_code == 201  # name is free


def test_roles_are_defined_centrally_only(make, roles, red):
    manager = client(make("m@n.test", ("branch-manager", red)))
    assert manager.get(f"{API}/roles/").status_code == 200
    url = f"{API}/roles/{roles['waiter'].public_id}/"
    all_codes = {"permissions": sorted(ALL_CODES)}
    assert manager.patch(url, all_codes, format="json").status_code == 403
    body = {"name": "Boss", **all_codes}
    assert manager.post(f"{API}/roles/", body, format="json").status_code == 403

    owner = client(make("o@n.test", ("owner", None)))
    bad = {"name": "Local boss", "permissions": ["roles.manage_roles"]}
    r = owner.post(f"{API}/roles/", bad, format="json")
    assert r.json()["code"] == "central_permission"


def test_central_role_editor_cannot_exceed_their_own_rights(make, roles):
    editor_role = Role.objects.create(name="Role editor", scope="all")
    RolePermission.objects.bulk_create(
        RolePermission(role=editor_role, code=c)
        for c in ("roles.manage_roles", "roles.view_roles", "menu.view_menu")
    )
    c = client(make("e@n.test", (editor_role, None)))
    body = {"name": "Sneaky", "permissions": ["orders.cancel_orders"]}
    assert c.post(f"{API}/roles/", body, format="json").status_code == 403
    url = f"{API}/roles/{roles['branch-manager'].public_id}/"
    assert c.patch(url, {"name": "Hacked"}, format="json").status_code == 403
    own = f"{API}/roles/{editor_role.public_id}/"
    grow = {"permissions": ["roles.manage_roles", "staff.manage_staff"]}
    assert c.patch(own, grow, format="json").status_code == 403


def test_system_roles_are_protected(make, roles):
    owner = client(make("o@n.test", ("owner", None)))
    own = f"{API}/roles/{roles['owner'].public_id}/"
    assert owner.patch(own, {"permissions": ["menu.view_menu"]}, format="json").status_code == 403
    assert owner.delete(own).status_code == 409
    waiter = f"{API}/roles/{roles['waiter'].public_id}/"
    assert owner.delete(waiter).status_code == 409
    assert owner.patch(waiter, {"name": "Server"}, format="json").status_code == 200
    taken = owner.patch(waiter, {"name": "KITCHEN"}, format="json")
    assert taken.json()["code"] == "role_name_in_use"


def test_audit_log_shows_central_changes_only_to_central_staff(make, roles, red, glo):
    owner_user = make("o@n.test", ("owner", None))
    owner = client(owner_user, red)
    owner.patch(f"{API}/roles/{roles['waiter'].public_id}/", {"name": "Server"}, format="json")
    AuditLog.objects.create(branch=glo, action="glo.secret", object_type="x", object_id="1")
    manager = client(make("m@n.test", ("branch-manager", red)), red)

    actions = lambda c: {r["action"] for r in c.get(f"{API}/audit-logs/").json()["results"]}  # noqa: E731
    assert "role.updated" in actions(owner)
    assert "role.updated" not in actions(manager)
    assert "glo.secret" not in actions(owner) | actions(manager)


def test_access_defaults_to_nothing(red):
    assert not Access().has("orders.view_orders", red)
    assert not Access().has("orders.view_orders", None)
