import { Archive, LayoutGrid, Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { archiveSection, fetchSections } from "@/features/dining/api/diningApi";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { SectionFormDialog } from "@/features/dining/components/config/SectionFormDialog";
import { useDiningMutation, useDiningQuery } from "@/features/dining/hooks/useDining";
import type { Section } from "@/features/dining/types";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

type Dialog = { mode: "create" } | { mode: "edit"; section: Section };

/** Seating areas (Indoor, Outdoor, VIP ...) of the active branch. */
export function SectionsPage() {
  const { activeBranch } = useBranch();
  const sections = useDiningQuery(["sections"], fetchSections);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [archiving, setArchiving] = useState<Section | null>(null);
  const [archiveError, setArchiveError] = useState<ApiError | null>(null);

  const archive = useDiningMutation((id: string) => archiveSection(id), {
    success: "Seating area archived",
    toastError: false,
    onSuccess: () => {
      setArchiving(null);
    },
    onError: setArchiveError,
  });

  const rows = [...(sections.data ?? [])].sort(
    (a, b) => a.display_order - b.display_order || a.name.localeCompare(b.name),
  );
  const nextOrder = rows.reduce((max, s) => Math.max(max, s.display_order + 1), 0);

  const openCreate = () => {
    setDialog({ mode: "create" });
  };

  return (
    <>
      <PageHeader
        eyebrow="Table Management"
        title="Seating Areas"
        description={`Group tables into areas such as Indoor, Outdoor, Family area or VIP at ${activeBranch.name}.`}
        actions={
          <Button
            allow="dining.manage_tables"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={openCreate}
          >
            Add seating area
          </Button>
        }
      />

      <Card className="overflow-hidden">
        {sections.isPending ? (
          <ListSkeleton label="Loading seating areas" />
        ) : sections.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the seating areas."
              onRetry={() => void sections.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={LayoutGrid}
            title="No seating areas yet"
            description="Create your first area, for example Indoor or Outdoor, then add tables to it."
            action={
              <Button
                allow="dining.manage_tables"
                icon={<Plus className="size-4" aria-hidden="true" />}
                onClick={openCreate}
              >
                Add seating area
              </Button>
            }
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">Seating areas</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Name
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Description
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Order
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Tables
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((section) => (
                  <tr key={section.id} className="hover:bg-surface-muted">
                    <th scope="row" className="text-ink px-5 py-3 font-semibold">
                      {section.name}
                    </th>
                    <td className="text-ink-soft max-w-xs truncate px-3 py-3">
                      {section.description || <span className="text-muted">—</span>}
                    </td>
                    <td className="text-ink-soft px-3 py-3 text-right tabular-nums">
                      {section.display_order}
                    </td>
                    <td className="text-ink-soft px-3 py-3 text-right tabular-nums">
                      {section.table_count}
                    </td>
                    <td className="px-3 py-3">
                      {section.is_active ? (
                        <Badge tone="success">Active</Badge>
                      ) : (
                        <Badge>Inactive</Badge>
                      )}
                    </td>
                    <td className="px-5 py-2">
                      <div className="flex justify-end gap-1">
                        <IconButton
                          allow="dining.manage_tables"
                          label={`Edit ${section.name}`}
                          onClick={() => {
                            setDialog({ mode: "edit", section });
                          }}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          allow="dining.manage_tables"
                          label={`Archive ${section.name}`}
                          tone="danger"
                          onClick={() => {
                            archive.reset();
                            setArchiveError(null);
                            setArchiving(section);
                          }}
                        >
                          <Archive className="size-4" aria-hidden="true" />
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {dialog && (
        <SectionFormDialog
          key={dialog.mode === "edit" ? dialog.section.id : "new"}
          section={dialog.mode === "edit" ? dialog.section : null}
          nextOrder={nextOrder}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}

      <ConfirmAction
        open={archiving !== null}
        title={archiving ? `Archive ${archiving.name}?` : "Archive seating area"}
        confirmLabel="Archive"
        danger
        pending={archive.isPending}
        error={archiveError}
        body={
          <div className="space-y-3">
            <p>
              The area is removed from booking and from this list. Areas that still contain tables
              can&apos;t be archived; move or archive those tables first.
            </p>
            <FormAlert error={archiveError} />
          </div>
        }
        onConfirm={() => {
          if (archiving && !archive.isPending) archive.mutate(archiving.id);
        }}
        onClose={() => {
          setArchiving(null);
        }}
      />
    </>
  );
}
