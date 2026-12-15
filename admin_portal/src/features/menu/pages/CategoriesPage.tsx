import { Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import {
  createCategory,
  deleteCategory,
  fetchCategories,
  updateCategory,
  type CategoryInput,
  type MenuCategory,
} from "@/features/menu/api/menuApi";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";

type Dialog = { mode: "create" } | { mode: "edit"; category: MenuCategory };

/** Menu categories (Starters, Biryanis, Desserts ...) of the active branch. */
export function CategoriesPage() {
  const { activeBranch } = useBranch();
  const categories = useBranchQuery(["menu", "categories"], fetchCategories);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<MenuCategory | null>(null);
  const [deleteError, setDeleteError] = useState<ApiError | null>(null);

  const remove = useBranchMutation((id: string) => deleteCategory(id), {
    success: "Category deleted",
    toastError: false,
    onSuccess: () => {
      setDeleting(null);
    },
    onError: setDeleteError,
  });

  const rows = categories.data ?? [];
  const nextOrder = rows.reduce((max, c) => Math.max(max, c.display_order + 1), 0);
  const add = (
    <Button
      allow="menu.manage_menu"
      icon={<Plus className="size-4" aria-hidden="true" />}
      onClick={() => {
        setDialog({ mode: "create" });
      }}
    >
      Add category
    </Button>
  );

  return (
    <>
      <PageHeader
        eyebrow="Menu Management"
        title="Categories"
        description={`Group the food on ${activeBranch.name}'s online menu. Hidden categories don't appear on the website.`}
        actions={add}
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
            description="Create a category, then add products to it."
            action={add}
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">Menu categories</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Name
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Order
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-semibold">
                    Products
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    On website
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((category) => (
                  <tr key={category.id} className="hover:bg-surface-muted">
                    <th scope="row" className="text-ink px-5 py-3 font-semibold">
                      {category.name}
                      {category.description && (
                        <span className="text-muted block max-w-md truncate text-xs font-normal">
                          {category.description}
                        </span>
                      )}
                    </th>
                    <td className="text-ink-soft px-3 py-3 text-right tabular-nums">
                      {category.display_order}
                    </td>
                    <td className="text-ink-soft px-3 py-3 text-right tabular-nums">
                      {category.item_count}
                    </td>
                    <td className="px-3 py-3">
                      {category.is_active ? (
                        <Badge tone="success">Shown</Badge>
                      ) : (
                        <Badge>Hidden</Badge>
                      )}
                    </td>
                    <td className="px-5 py-2">
                      <div className="flex justify-end gap-1">
                        <IconButton
                          allow="menu.manage_menu"
                          label={`Edit ${category.name}`}
                          onClick={() => {
                            setDialog({ mode: "edit", category });
                          }}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          allow="menu.delete_menu"
                          label={`Delete ${category.name}`}
                          tone="danger"
                          onClick={() => {
                            remove.reset();
                            setDeleteError(null);
                            setDeleting(category);
                          }}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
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
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.name}?` : "Delete category"}
        confirmLabel="Delete"
        danger
        pending={remove.isPending}
        error={deleteError}
        body={
          <div className="space-y-3">
            <p>
              The category is removed from the menu. A category that still has products can&apos;t
              be deleted; move or delete its products first.
            </p>
            <FormAlert error={deleteError} />
          </div>
        }
        onConfirm={() => {
          if (deleting && !remove.isPending) remove.mutate(deleting.id);
        }}
        onClose={() => {
          setDeleting(null);
        }}
      />
    </>
  );
}

const FIELDS = ["name", "description", "display_order", "is_active"] as const;

function CategoryFormDialog({
  category,
  nextOrder,
  onClose,
}: {
  category: MenuCategory | null;
  nextOrder: number;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [order, setOrder] = useState(String(category?.display_order ?? nextOrder));
  const [isActive, setIsActive] = useState(category?.is_active ?? true);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useBranchMutation(
    (body: CategoryInput) => (category ? updateCategory(category.id, body) : createCategory(body)),
    {
      success: category ? "Category updated" : "Category added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Enter a category name.";
    const displayOrder = parseWhole(order);
    if (displayOrder === null) errors.display_order = "Enter a whole number (0 or more).";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || displayOrder === null) return;
    save.mutate({
      name: name.trim(),
      description: description.trim(),
      display_order: displayOrder,
      is_active: isActive,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "category-form";

  return (
    <Overlay
      open
      onClose={onClose}
      title={category ? `Edit ${category.name}` : "Add category"}
      description="Categories group products on the website's ordering page."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {category ? "Save changes" : "Add category"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <InputField
          label="Name"
          required
          maxLength={80}
          value={name}
          error={errors.name}
          data-autofocus
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <TextAreaField
          label="Description"
          maxLength={255}
          value={description}
          error={errors.description}
          hint="Optional."
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
        <InputField
          label="Display order"
          type="number"
          inputMode="numeric"
          min={0}
          value={order}
          error={errors.display_order}
          hint="Lower numbers are listed first."
          onChange={(e) => {
            setOrder(e.target.value);
          }}
        />
        <SwitchField
          label="Show on the website"
          description="Hidden categories (and their products) don't appear on the ordering page."
          checked={isActive}
          onChange={setIsActive}
        />
      </form>
    </Overlay>
  );
}
