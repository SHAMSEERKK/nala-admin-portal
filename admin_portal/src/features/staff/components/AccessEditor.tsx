import { useQuery } from "@tanstack/react-query";

import { ErrorState, Skeleton } from "@/components/ui/Misc";
import { fetchStaffOptions, type Grant, type StaffMember } from "@/features/staff/api/staffApi";

const sameGrant = (a: Grant, b: Grant) => a.role === b.role && a.branch === b.branch;

/**
 * Roles per branch. Only lists what the signed-in person may grant; roles they can see but
 * not change are shown as fixed and stay in `value`, so saving keeps them.
 */
export function AccessEditor({
  person,
  value,
  onChange,
  error,
}: {
  person?: StaffMember;
  value: Grant[];
  onChange: (value: Grant[]) => void;
  error?: string | undefined;
}) {
  const options = useQuery({ queryKey: ["staff", "options"], queryFn: fetchStaffOptions });
  if (options.isPending) return <Skeleton className="h-40 w-full" />;
  if (options.isError) {
    return (
      <ErrorState message="We couldn't load the roles." onRetry={() => void options.refetch()} />
    );
  }

  const fixed = person?.access.filter((a) => !a.revocable) ?? [];
  const groups = [
    ...options.data.branches.map((b) => ({ ...b, key: b.id })),
    ...(options.data.all_branches.length > 0
      ? [{ id: null, key: "all", name: "All branches", roles: options.data.all_branches }]
      : []),
  ];

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-danger-700 text-xs font-medium">
          {error}
        </p>
      )}
      {fixed.length > 0 && (
        <p className="bg-canvas text-ink-soft rounded-xl p-3 text-xs">
          Stays as it is (you can&apos;t change it):{" "}
          {fixed.map((a) => `${a.role.name} at ${a.branch?.name ?? "all branches"}`).join(", ")}.
        </p>
      )}
      {groups.map((group) => (
        <fieldset key={group.key} className="border-line rounded-xl border p-4">
          <legend className="text-ink px-1 text-sm font-bold">{group.name}</legend>
          <div className="grid gap-x-4 gap-y-2.5 sm:grid-cols-2">
            {group.roles.map((role) => {
              const grant = { role: role.id, branch: group.id };
              const checked = value.some((g) => sameGrant(g, grant));
              return (
                <label key={role.id} className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="accent-brand-700 mt-0.5 size-4 shrink-0"
                    aria-label={`${role.name} at ${group.name}`}
                    checked={checked}
                    onChange={() => {
                      onChange(
                        checked ? value.filter((g) => !sameGrant(g, grant)) : [...value, grant],
                      );
                    }}
                  />
                  <span>
                    <span className="text-ink block text-[0.82rem] font-semibold">{role.name}</span>
                    {role.description && (
                      <span className="text-muted block text-xs">{role.description}</span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {groups.length === 0 && (
        <p className="text-muted text-sm">There are no roles you can give to other people.</p>
      )}
    </div>
  );
}
