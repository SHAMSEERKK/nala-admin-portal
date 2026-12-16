import { useQuery } from "@tanstack/react-query";
import { Copy, Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { deleteRole, fetchCatalogue, fetchRoles, type Role } from "@/features/staff/api/staffApi";
import { RoleDialog } from "@/features/staff/components/RoleDialog";
import { useStaffMutation } from "@/features/staff/useStaffMutation";
import { useAccess } from "@/providers/access-context";
import type { ApiError } from "@/services/api-error";

type Dialog = { kind: "create" } | { kind: "edit" | "view" | "copy" | "delete"; role: Role };

/** Users & Permissions → Roles. Roles are shared by all branches. */
export function RolesPage() {
  const canManage = useAccess().canCentral("roles.manage_roles");
  const roles = useQuery({ queryKey: ["staff", "roles"], queryFn: fetchRoles });
  const catalogue = useQuery({ queryKey: ["staff", "catalogue"], queryFn: fetchCatalogue });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => {
    setDialog(null);
  };

  return (
    <>
      <PageHeader
        eyebrow="Users & Permissions"
        title="Roles"
        description="What each role may do. Roles are shared by all branches; give them to people per branch under Staff."
        actions={
          canManage && (
            <Button
              icon={<Plus className="size-4" aria-hidden="true" />}
              onClick={() => {
                setDialog({ kind: "create" });
              }}
            >
              New role
            </Button>
          )
        }
      />
      {roles.isPending || catalogue.isPending ? (
        <Card>
          <ListSkeleton label="Loading roles" rows={6} />
        </Card>
      ) : roles.isError || catalogue.isError ? (
        <Card className="p-5">
          <ErrorState
            message="We couldn't load the roles."
            onRetry={() => {
              void roles.refetch();
              void catalogue.refetch();
            }}
          />
        </Card>
      ) : (
        <>
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {roles.data.map((role) => (
              <li key={role.id}>
                <RoleCard
                  role={role}
                  canManage={canManage}
                  onAction={(kind) => {
                    setDialog({ kind, role });
                  }}
                />
              </li>
            ))}
          </ul>
          {dialog && dialog.kind !== "delete" && (
            <RoleDialog
              role={dialog.kind === "create" ? null : dialog.role}
              copy={dialog.kind === "copy"}
              readOnly={dialog.kind === "view"}
              catalogue={catalogue.data}
              onClose={close}
            />
          )}
        </>
      )}
      {dialog?.kind === "delete" && <DeleteRoleDialog role={dialog.role} onClose={close} />}
    </>
  );
}

function RoleCard({
  role,
  canManage,
  onAction,
}: {
  role: Role;
  canManage: boolean;
  onAction: (kind: "edit" | "view" | "copy" | "delete") => void;
}) {
  return (
    <Card className="flex h-full flex-col gap-3 p-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-ink font-bold">{role.name}</h2>
          {role.is_system && <Badge>Default</Badge>}
          {role.scope === "all" && <Badge tone="gold">All branches</Badge>}
        </div>
        <p className="text-muted mt-1 text-sm">{role.description}</p>
      </div>
      <div className="mt-auto flex items-center justify-between">
        <p className="text-ink-soft text-xs">
          {role.people} {role.people === 1 ? "person" : "people"} ·{" "}
          {role.grants_all ? "full access" : `${String(role.permissions.length)} permissions`}
        </p>
        <div className="flex gap-1">
          {role.editable ? (
            <IconButton
              label={`Edit ${role.name}`}
              onClick={() => {
                onAction("edit");
              }}
            >
              <Pencil className="size-4" aria-hidden="true" />
            </IconButton>
          ) : (
            <IconButton
              label={`View ${role.name}`}
              onClick={() => {
                onAction("view");
              }}
            >
              <Eye className="size-4" aria-hidden="true" />
            </IconButton>
          )}
          {canManage && (
            <IconButton
              label={`Copy ${role.name}`}
              onClick={() => {
                onAction("copy");
              }}
            >
              <Copy className="size-4" aria-hidden="true" />
            </IconButton>
          )}
          {role.editable && !role.is_system && (
            <IconButton
              label={`Delete ${role.name}`}
              tone="danger"
              onClick={() => {
                onAction("delete");
              }}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>
    </Card>
  );
}

function DeleteRoleDialog({ role, onClose }: { role: Role; onClose: () => void }) {
  const [error, setError] = useState<ApiError | null>(null);
  const remove = useStaffMutation(() => deleteRole(role.id), {
    success: "Role deleted",
    onSuccess: onClose,
    onError: setError,
  });
  return (
    <ConfirmAction
      open
      title={`Delete ${role.name}?`}
      confirmLabel="Delete role"
      danger
      pending={remove.isPending}
      error={error}
      body={
        <div className="space-y-3">
          <p>A role can only be deleted when nobody has it.</p>
          <FormAlert error={error} />
        </div>
      }
      onConfirm={() => {
        if (!remove.isPending) remove.mutate(undefined);
      }}
      onClose={onClose}
    />
  );
}
