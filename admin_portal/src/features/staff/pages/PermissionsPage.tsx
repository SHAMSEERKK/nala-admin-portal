import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Fragment } from "react";

import { Card } from "@/components/ui/Card";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { fetchCatalogue, fetchRoles } from "@/features/staff/api/staffApi";

/** Users & Permissions → Permissions: every permission against every role, to compare. */
export function PermissionsPage() {
  const roles = useQuery({ queryKey: ["staff", "roles"], queryFn: fetchRoles });
  const catalogue = useQuery({ queryKey: ["staff", "catalogue"], queryFn: fetchCatalogue });

  return (
    <>
      <PageHeader
        eyebrow="Users & Permissions"
        title="Permissions"
        description="Which role may do what. Change a role under Roles."
      />
      <Card className="overflow-hidden">
        {roles.isPending || catalogue.isPending ? (
          <ListSkeleton label="Loading permissions" rows={8} />
        ) : roles.isError || catalogue.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the permissions."
              onRetry={() => {
                void roles.refetch();
                void catalogue.refetch();
              }}
            />
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Permissions by role</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="min-w-56 px-5 py-3 font-semibold">
                    Permission
                  </th>
                  {roles.data.map((r) => (
                    <th
                      key={r.id}
                      scope="col"
                      className="min-w-24 px-2 py-3 text-center font-semibold"
                    >
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {catalogue.data.map((module) => (
                  <Fragment key={module.key}>
                    <tr className="bg-canvas">
                      <th
                        scope="colgroup"
                        colSpan={roles.data.length + 1}
                        className="text-ink px-5 py-2 text-xs font-bold"
                      >
                        {module.label}
                      </th>
                    </tr>
                    {module.permissions.map((p) => (
                      <tr key={p.code}>
                        <th scope="row" className="px-5 py-2.5 font-normal">
                          <span className="text-ink block text-[0.82rem]">{p.label}</span>
                          {p.description && (
                            <span className="text-muted block text-xs">{p.description}</span>
                          )}
                        </th>
                        {roles.data.map((r) => (
                          <td key={r.id} className="px-2 py-2.5 text-center">
                            {r.permissions.includes(p.code) ? (
                              <>
                                <Check
                                  className="text-success-700 mx-auto size-4"
                                  aria-hidden="true"
                                />
                                <span className="sr-only">Yes</span>
                              </>
                            ) : (
                              <span className="sr-only">No</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
