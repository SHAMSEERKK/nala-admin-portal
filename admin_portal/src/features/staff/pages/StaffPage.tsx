import { useQuery } from "@tanstack/react-query";
import { KeyRound, Pencil, ShieldCheck, UserCheck, UserPlus, Users, UserX } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import {
  fetchRoles,
  fetchStaff,
  setStaffActive,
  type StaffMember,
} from "@/features/staff/api/staffApi";
import {
  AccessDialog,
  PersonDialog,
  ResetPasswordDialog,
} from "@/features/staff/components/StaffDialogs";
import { useStaffMutation } from "@/features/staff/useStaffMutation";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatDateTime } from "@/utils/datetime";

type Dialog =
  { kind: "create" } | { kind: "edit" | "access" | "password" | "active"; person: StaffMember };

/** Users & Permissions → Staff: who can use the portal, where, and with which roles. */
export function StaffPage() {
  const { branches, activeBranch } = useBranch();
  // null follows the branch selector; "" is every branch
  const [branchFilter, setBranchFilter] = useState<string | null>(null);
  const branch = branchFilter ?? activeBranch.id;
  const [role, setRole] = useState("");
  const [active, setActive] = useState("");
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search.trim());
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const filters = { branch, role, active, search: deferred };
  const staff = useQuery({
    queryKey: ["staff", "people", filters],
    queryFn: () => fetchStaff(filters),
  });
  const roles = useQuery({ queryKey: ["staff", "roles"], queryFn: fetchRoles });
  const rows = staff.data ?? [];
  const close = () => {
    setDialog(null);
  };

  return (
    <>
      <PageHeader
        eyebrow="Users & Permissions"
        title="Staff"
        description="Who can use this portal, at which branches and with which roles."
        actions={
          <Button
            allow="staff.manage_staff"
            icon={<UserPlus className="size-4" aria-hidden="true" />}
            onClick={() => {
              setDialog({ kind: "create" });
            }}
          >
            Add staff member
          </Button>
        }
      />

      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <InputField
          label="Search"
          type="search"
          placeholder="Name, email or phone"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        <SelectField
          label="Branch"
          value={branch}
          onChange={(e) => {
            setBranchFilter(e.target.value);
          }}
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
          <option value="">All my branches</option>
        </SelectField>
        <SelectField
          label="Role"
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
          }}
        >
          <option value="">Any role</option>
          {roles.data?.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Status"
          value={active}
          onChange={(e) => {
            setActive(e.target.value);
          }}
        >
          <option value="">Active and inactive</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </SelectField>
      </Card>

      <Card className="overflow-hidden">
        {staff.isPending ? (
          <ListSkeleton label="Loading staff" rows={5} />
        ) : staff.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the staff list."
              onRetry={() => void staff.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No staff match"
            description="Try another branch, role or search."
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <caption className="sr-only">Staff</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Name
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Roles
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Last signed in
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((p) => (
                  <StaffRow
                    key={p.id}
                    person={p}
                    timeZone={activeBranch.timezone}
                    onAction={(kind) => {
                      setDialog({ kind, person: p });
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {dialog?.kind === "create" && <PersonDialog person={null} onClose={close} />}
      {dialog?.kind === "edit" && <PersonDialog person={dialog.person} onClose={close} />}
      {dialog?.kind === "access" && <AccessDialog person={dialog.person} onClose={close} />}
      {dialog?.kind === "password" && (
        <ResetPasswordDialog person={dialog.person} onClose={close} />
      )}
      {dialog?.kind === "active" && <ActiveDialog person={dialog.person} onClose={close} />}
    </>
  );
}

function StaffRow({
  person: p,
  timeZone,
  onAction,
}: {
  person: StaffMember;
  timeZone: string;
  onAction: (kind: "edit" | "access" | "password" | "active") => void;
}) {
  return (
    <tr className="hover:bg-surface-muted">
      <th scope="row" className="px-5 py-3 text-left font-normal">
        <span className="text-ink block font-semibold">
          {p.full_name || p.email} {p.is_self && <span className="text-muted">(you)</span>}
        </span>
        <span className="text-muted block text-xs">
          {p.email}
          {p.phone && ` · ${p.phone}`}
        </span>
      </th>
      <td className="px-3 py-3">
        <div className="flex max-w-md flex-wrap gap-1.5">
          {p.is_superuser && <Badge tone="gold">Super Admin</Badge>}
          {p.access.map((a) => (
            <Badge
              key={`${a.role.id}-${a.branch?.id ?? "all"}`}
              tone={a.branch ? "neutral" : "gold"}
            >
              {a.role.name} · {a.branch?.name ?? "All branches"}
            </Badge>
          ))}
          {p.has_other_access && <Badge tone="info">Also works elsewhere</Badge>}
          {!p.is_superuser && p.access.length === 0 && !p.has_other_access && (
            <span className="text-muted text-xs">No roles</span>
          )}
        </div>
      </td>
      <td className="text-ink-soft px-3 py-3 whitespace-nowrap">
        {p.last_login ? formatDateTime(p.last_login, timeZone) : "Never"}
      </td>
      <td className="px-3 py-3">
        <div className="flex flex-col items-start gap-1">
          <Badge tone={p.is_active ? "success" : "warning"}>
            {p.is_active ? "Active" : "Inactive"}
          </Badge>
          {p.must_change_password && <Badge>Temporary password</Badge>}
        </div>
      </td>
      <td className="px-5 py-2">
        {!p.is_self && (
          <div className="flex justify-end gap-1">
            {!p.is_superuser && (
              <IconButton
                allow="staff.manage_staff"
                label={`Change access for ${p.full_name}`}
                onClick={() => {
                  onAction("access");
                }}
              >
                <ShieldCheck className="size-4" aria-hidden="true" />
              </IconButton>
            )}
            {p.manageable && (
              <>
                <IconButton
                  allow="staff.manage_staff"
                  label={`Edit ${p.full_name}`}
                  onClick={() => {
                    onAction("edit");
                  }}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                </IconButton>
                <IconButton
                  allow="staff.manage_staff"
                  label={`Reset password of ${p.full_name}`}
                  onClick={() => {
                    onAction("password");
                  }}
                >
                  <KeyRound className="size-4" aria-hidden="true" />
                </IconButton>
                <IconButton
                  allow="staff.deactivate_staff"
                  label={`${p.is_active ? "Deactivate" : "Activate"} ${p.full_name}`}
                  tone={p.is_active ? "danger" : "default"}
                  onClick={() => {
                    onAction("active");
                  }}
                >
                  {p.is_active ? (
                    <UserX className="size-4" aria-hidden="true" />
                  ) : (
                    <UserCheck className="size-4" aria-hidden="true" />
                  )}
                </IconButton>
              </>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

function ActiveDialog({ person, onClose }: { person: StaffMember; onClose: () => void }) {
  const [error, setError] = useState<ApiError | null>(null);
  const activate = !person.is_active;
  const save = useStaffMutation(() => setStaffActive(person.id, activate), {
    success: activate ? "Account activated" : "Account deactivated",
    onSuccess: onClose,
    onError: setError,
  });
  return (
    <ConfirmAction
      open
      title={`${activate ? "Activate" : "Deactivate"} ${person.full_name}?`}
      confirmLabel={activate ? "Activate" : "Deactivate"}
      danger={!activate}
      pending={save.isPending}
      error={error}
      body={
        <div className="space-y-3">
          <p>
            {activate
              ? "They can sign in again with the roles they had."
              : "They are signed out everywhere and can't sign in. Their roles and history are kept."}
          </p>
          <FormAlert error={error} />
        </div>
      }
      onConfirm={() => {
        if (!save.isPending) save.mutate(undefined);
      }}
      onClose={onClose}
    />
  );
}
