import { Archive, Pencil, Plus, Tags } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { archiveCategory, fetchCategories } from "@/features/inventory/api/inventoryApi";
import { CategoryFormDialog } from "@/features/inventory/components/CategoryFormDialog";
import { cell } from "@/features/inventory/tableStyles";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { Category } from "@/features/inventory/types";
import type { ApiError } from "@/services/api-error";

type Dialog = { mode: "create" } | { mode: "edit"; category: Category };

/** Inventory categories (shared by all branches). */
export function CategoriesPage() {
  const categories = useInventoryQuery(["categories"], fetchCategories);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [archiving, setArchiving] = useState<Category | null>(null);
  const [archiveError, setArchiveError] = useState<ApiError | null>(null);

  const archive = useInventoryMutation((id: string) => archiveCategory(id), {
    success: "Category archived",
    toastError: false,
    onSuccess: () => {
      setArchiving(null);
    },
    onError: setArchiveError,
  });

  const rows = [...(categories.data ?? [])].sort(
    (a, b) => a.display_order - b.display_order || a.name.localeCompare(b.name),
  );
  const nextOrder = rows.reduce((max, c) => Math.max(max, c.display_order + 1), 0);
  const openCreate = () => {
    setDialog({ mode: "create" });
  };

  return (
    <>
      <PageHeader
        eyebrow="Inventory & Stock"
        title="Categories"
        description="Group inventory items, e.g. Vegetables, Dairy or Meat & Poultry. Categories are shared by all branches."
        actions={
          <Button
            allow="inventory.manage_catalogue"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={openCreate}
          >
            Add category
          </Button>
        }
      />

      <Card className="overflow-hidden">
        {categories.isPending ? (
          <ListSkeleton label="Loading categories" />
        ) : categories.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the categories."
              onRetry={() => void categories.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Tags}
            title="No categories yet"
            description="Create categories such as Vegetables or Dairy to organise your items."
            action={
              <Button
                allow="inventory.manage_catalogue"
                icon={<Plus className="size-4" aria-hidden="true" />}
                onClick={openCreate}
              >
                Add category
              </Button>
            }
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">Inventory categories</caption>
              <thead className={cell.head}>
                <tr>
                  <th scope="col" className={cell.th}>
                    Name
                  </th>
                  <th scope="col" className={cell.th}>
                    Description
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Order
                  </th>
                  <th scope="col" className={cell.thRight}>
                    Items
                  </th>
                  <th scope="col" className={cell.thRight}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((category) => (
                  <tr key={category.id} className="hover:bg-surface-muted">
                    <th scope="row" className={`${cell.tdNowrap} text-ink text-left font-semibold`}>
                      {category.name}
                    </th>
                    <td className={`${cell.td} text-ink-soft max-w-xs truncate`}>
                      {category.description || <span className="text-muted">—</span>}
                    </td>
                    <td className={`${cell.tdNum} text-ink-soft`}>{category.display_order}</td>
                    <td className={`${cell.tdNum} text-ink-soft`}>{category.item_count}</td>
                    <td className={`${cell.tdNowrap} py-2`}>
                      <div className="flex justify-end gap-1">
                        <IconButton
                          allow="inventory.manage_catalogue"
                          label={`Edit ${category.name}`}
                          onClick={() => {
                            setDialog({ mode: "edit", category });
                          }}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          allow="inventory.manage_catalogue"
                          label={`Archive ${category.name}`}
                          tone="danger"
                          onClick={() => {
                            archive.reset();
                            setArchiveError(null);
                            setArchiving(category);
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
        <CategoryFormDialog
          key={dialog.mode === "edit" ? dialog.category.id : "new"}
          category={dialog.mode === "edit" ? dialog.category : null}
          nextOrder={nextOrder}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}

      <ConfirmAction
        open={archiving !== null}
        title={archiving ? `Archive ${archiving.name}?` : "Archive category"}
        confirmLabel="Archive"
        danger
        pending={archive.isPending}
        error={archiveError}
        body={
          <div className="space-y-3">
            <p>
              The category is removed from this list for every branch. Categories that still contain
              items can&apos;t be archived; move or archive those items first.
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
