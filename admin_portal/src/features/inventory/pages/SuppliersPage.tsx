import { Archive, Pencil, Plus, Search, Truck } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { archiveSupplier, fetchSuppliers } from "@/features/inventory/api/inventoryApi";
import { SupplierFormDialog } from "@/features/inventory/components/SupplierFormDialog";
import { FilterBar } from "@/features/inventory/components/PageParts";
import { cell } from "@/features/inventory/tableStyles";
import { useInventoryMutation, useInventoryQuery } from "@/features/inventory/hooks/useInventory";
import type { Supplier } from "@/features/inventory/types";
import type { ApiError } from "@/services/api-error";

type Dialog = { mode: "create" } | { mode: "edit"; supplier: Supplier };

/** Suppliers (shared by all branches). */
export function SuppliersPage() {
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search.trim());
  const suppliers = useInventoryQuery(["suppliers", deferred], () =>
    fetchSuppliers(deferred || undefined),
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [archiving, setArchiving] = useState<Supplier | null>(null);
  const [archiveError, setArchiveError] = useState<ApiError | null>(null);

  const archive = useInventoryMutation((id: string) => archiveSupplier(id), {
    success: "Supplier archived",
    toastError: false,
    onSuccess: () => {
      setArchiving(null);
    },
    onError: setArchiveError,
  });

  const rows = suppliers.data ?? [];
  const openCreate = () => {
    setDialog({ mode: "create" });
  };

  return (
    <>
      <PageHeader
        eyebrow="Inventory & Stock"
        title="Suppliers"
        description="Who you buy stock from. Suppliers are shared by all branches."
        actions={
          <Button
            allow="inventory.manage_catalogue"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={openCreate}
          >
            Add supplier
          </Button>
        }
      />

      <Card className="overflow-hidden">
        <FilterBar>
          <div className="relative sm:col-span-2">
            <Search
              className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
              aria-hidden="true"
            />
            <InputField
              label="Search suppliers"
              type="search"
              placeholder="Name, contact, email or phone"
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
            />
          </div>
        </FilterBar>
        {suppliers.isPending ? (
          <ListSkeleton label="Loading suppliers" />
        ) : suppliers.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the suppliers."
              onRetry={() => void suppliers.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Truck}
            title={deferred ? "No suppliers match this search" : "No suppliers yet"}
            description={
              deferred
                ? "Try a different name, email or phone number."
                : "Add the suppliers you buy from so deliveries can be linked to them."
            }
            action={
              deferred ? undefined : (
                <Button
                  allow="inventory.manage_catalogue"
                  icon={<Plus className="size-4" aria-hidden="true" />}
                  onClick={openCreate}
                >
                  Add supplier
                </Button>
              )
            }
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">Suppliers</caption>
              <thead className={cell.head}>
                <tr>
                  <th scope="col" className={cell.th}>
                    Supplier
                  </th>
                  <th scope="col" className={cell.th}>
                    Contact
                  </th>
                  <th scope="col" className={cell.th}>
                    Phone
                  </th>
                  <th scope="col" className={cell.th}>
                    Email
                  </th>
                  <th scope="col" className={cell.th}>
                    VAT / tax no.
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
                {rows.map((s) => (
                  <tr key={s.id} className="hover:bg-surface-muted">
                    <th scope="row" className={`${cell.tdNowrap} text-ink text-left font-semibold`}>
                      {s.name}
                    </th>
                    <td className={`${cell.tdNowrap} text-ink-soft`}>{s.contact_name || "—"}</td>
                    <td className={`${cell.tdNowrap} text-ink-soft`}>{s.phone || "—"}</td>
                    <td className={`${cell.tdNowrap} text-ink-soft`}>{s.email || "—"}</td>
                    <td className={`${cell.tdNowrap} text-ink-soft`}>{s.tax_number || "—"}</td>
                    <td className={`${cell.tdNum} text-ink-soft`}>{s.item_count}</td>
                    <td className={`${cell.tdNowrap} py-2`}>
                      <div className="flex justify-end gap-1">
                        <IconButton
                          allow="inventory.manage_catalogue"
                          label={`Edit ${s.name}`}
                          onClick={() => {
                            setDialog({ mode: "edit", supplier: s });
                          }}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          allow="inventory.manage_catalogue"
                          label={`Archive ${s.name}`}
                          tone="danger"
                          onClick={() => {
                            archive.reset();
                            setArchiveError(null);
                            setArchiving(s);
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
        <SupplierFormDialog
          key={dialog.mode === "edit" ? dialog.supplier.id : "new"}
          supplier={dialog.mode === "edit" ? dialog.supplier : null}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}

      <ConfirmAction
        open={archiving !== null}
        title={archiving ? `Archive ${archiving.name}?` : "Archive supplier"}
        confirmLabel="Archive"
        danger
        pending={archive.isPending}
        error={archiveError}
        body={
          <div className="space-y-3">
            <p>
              The supplier can no longer be chosen for new deliveries. Items that use it as their
              default supplier lose that default; past batches keep showing it.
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
