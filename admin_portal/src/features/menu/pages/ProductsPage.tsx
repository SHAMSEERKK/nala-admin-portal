import {
  ImageOff,
  ImagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField, SwitchField, TextAreaField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { IconButton } from "@/features/dining/components/config/IconButton";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { mergeErrors, parseWhole } from "@/features/dining/components/config/form-utils";
import {
  createItem,
  deleteItem,
  fetchCategories,
  fetchItems,
  removeItemImage,
  updateItem,
  uploadItemImage,
  type Diet,
  type ItemInput,
  type MenuCategory,
  type MenuItem,
  type MenuVariant,
} from "@/features/menu/api/menuApi";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { cn } from "@/utils/cn";
import { prepareImage, UnreadableImageError } from "@/utils/image";
import { formatMoney, parseMoney } from "@/utils/money";

type Dialog = { mode: "create" } | { mode: "edit"; item: MenuItem };

const DIET_LABEL: Record<Diet, string> = { "": "", veg: "Veg", vegan: "Vegan" };

function priceLabel(item: MenuItem, currency: string): string {
  const options = item.variants.filter((v) => v.is_active);
  if (options.length === 0) return formatMoney(item.price, currency);
  const lowest = Math.min(...options.map((v) => Number(v.price)));
  return `From ${formatMoney(lowest, currency)} · ${String(options.length)} options`;
}

/**
 * Food products of the active branch: what the website offers for online ordering.
 * `availabilityFocus` (the Product Availability menu entry) starts on the sold-out view.
 */
export function ProductsPage({ availabilityFocus = false }: { availabilityFocus?: boolean }) {
  const { activeBranch } = useBranch();
  const currency = activeBranch.currency;
  const { can } = useAccess();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [available, setAvailable] = useState(availabilityFocus ? "false" : "");
  const categories = useBranchQuery(["menu", "categories"], fetchCategories);
  const items = useBranchQuery(["menu", "items", search, category, available], () =>
    fetchItems({ search, category, available }),
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [deleting, setDeleting] = useState<MenuItem | null>(null);

  const toggle = useBranchMutation(
    (item: MenuItem) => updateItem(item.id, { is_available: !item.is_available }),
    {
      success: (item) =>
        item.is_available ? `${item.name} is available again` : `${item.name} marked unavailable`,
    },
  );
  const remove = useBranchMutation((id: string) => deleteItem(id), {
    success: "Product deleted",
    onSuccess: () => {
      setDeleting(null);
    },
  });

  const rows = items.data ?? [];
  const add = (
    <Button
      allow="menu.manage_menu"
      icon={<Plus className="size-4" aria-hidden="true" />}
      disabled={!categories.data?.length}
      onClick={() => {
        setDialog({ mode: "create" });
      }}
    >
      Add product
    </Button>
  );

  return (
    <>
      <PageHeader
        eyebrow="Menu Management"
        title={availabilityFocus ? "Product Availability" : "Products"}
        description={
          availabilityFocus
            ? "Switch products on and off for the day. Unavailable products show on the website but can't be ordered."
            : `Food products on ${activeBranch.name}'s online menu. Changes show on the website straight away.`
        }
        actions={add}
      />

      <Card className="mb-4 grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
        <div className="relative">
          <Search
            className="text-muted pointer-events-none absolute bottom-3 left-3 size-4"
            aria-hidden="true"
          />
          <InputField
            label="Search"
            placeholder="Product name or description"
            value={search}
            className="pl-9"
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
        </div>
        <SelectField
          label="Category"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
          }}
        >
          <option value="">All categories</option>
          {categories.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Availability"
          value={available}
          onChange={(e) => {
            setAvailable(e.target.value);
          }}
        >
          <option value="">All products</option>
          <option value="true">Available</option>
          <option value="false">Unavailable</option>
        </SelectField>
      </Card>

      <Card className="overflow-hidden">
        {items.isPending ? (
          <ListSkeleton label="Loading products" rows={6} />
        ) : items.isError ? (
          <div className="p-5">
            <ErrorState
              message="We couldn't load the products."
              onRetry={() => void items.refetch()}
            />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={UtensilsCrossed}
            title={search || category || available ? "No products match" : "No products yet"}
            description={
              search || category || available
                ? "Try clearing the filters."
                : categories.data?.length
                  ? "Add your first product."
                  : "Create a category first, then add products to it."
            }
            action={search || category || available ? undefined : add}
            className="py-14"
          />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">Products</caption>
              <thead className="bg-surface-muted text-muted border-line border-b text-xs">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">
                    Product
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Category
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Price
                  </th>
                  <th scope="col" className="px-3 py-3 font-semibold">
                    Available
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {rows.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-muted">
                    <th scope="row" className="px-5 py-2.5 font-normal">
                      <div className="flex items-center gap-3">
                        {item.image_url ? (
                          <img
                            src={item.image_url}
                            alt=""
                            className="size-11 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <span className="bg-canvas text-muted grid size-11 shrink-0 place-items-center rounded-lg">
                            <ImageOff className="size-4" aria-hidden="true" />
                          </span>
                        )}
                        <span className="min-w-0">
                          <span className="text-ink block font-semibold">{item.name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1">
                            {item.diet && <Badge tone="success">{DIET_LABEL[item.diet]}</Badge>}
                            {item.spice > 0 && (
                              <Badge tone="warning">{item.spice === 2 ? "Hot" : "Spiced"}</Badge>
                            )}
                          </span>
                        </span>
                      </div>
                    </th>
                    <td className="text-ink-soft px-3 py-2.5">{item.category_name}</td>
                    <td className="text-ink-soft px-3 py-2.5 whitespace-nowrap tabular-nums">
                      {priceLabel(item, currency)}
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.is_available}
                        aria-label={`${item.name} available`}
                        disabled={
                          !can("menu.update_availability") ||
                          (toggle.isPending && toggle.variables.id === item.id)
                        }
                        onClick={() => {
                          toggle.mutate(item);
                        }}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:ring-4 focus-visible:ring-brand-700/25 focus-visible:outline-none disabled:opacity-60 ${
                          item.is_available ? "bg-brand-700" : "bg-line-strong"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${
                            item.is_available ? "translate-x-5" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                    </td>
                    <td className="px-5 py-2">
                      <div className="flex justify-end gap-1">
                        <IconButton
                          allow="menu.manage_menu"
                          label={`Edit ${item.name}`}
                          onClick={() => {
                            setDialog({ mode: "edit", item });
                          }}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          allow="menu.delete_menu"
                          label={`Delete ${item.name}`}
                          tone="danger"
                          onClick={() => {
                            setDeleting(item);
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

      {dialog && categories.data && (
        <ProductFormDialog
          key={dialog.mode === "edit" ? dialog.item.id : "new"}
          item={dialog.mode === "edit" ? dialog.item : null}
          categories={categories.data}
          defaultCategory={category}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}

      <ConfirmAction
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.name}?` : "Delete product"}
        confirmLabel="Delete"
        danger
        pending={remove.isPending}
        body={
          <p>
            The product is removed from the menu and the website. Past orders keep showing it. To
            hide it for today only, switch it to unavailable instead.
          </p>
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

const FIELDS = [
  "category",
  "name",
  "description",
  "price",
  "diet",
  "spice",
  "display_order",
  "variants",
  "image",
] as const;

type OptionRow = MenuVariant & { key: string };

function ProductFormDialog({
  item,
  categories,
  defaultCategory,
  onClose,
}: {
  item: MenuItem | null;
  categories: MenuCategory[];
  defaultCategory: string;
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState(
    item?.category ?? (defaultCategory || categories[0]?.id || ""),
  );
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(item?.price ?? "");
  const [diet, setDiet] = useState<Diet>(item?.diet ?? "");
  const [spice, setSpice] = useState(String(item?.spice ?? 0));
  const [order, setOrder] = useState(String(item?.display_order ?? 0));
  const [isAvailable, setIsAvailable] = useState(item?.is_available ?? true);
  const [options, setOptions] = useState<OptionRow[]>(
    (item?.variants ?? []).map((v, i) => ({ ...v, key: `${String(i)}-${v.id ?? ""}` })),
  );
  const [file, setFile] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);

  // large phone photos are shrunk here, so any size can be chosen
  const choosePhoto = (chosen: File | null) => {
    setClientErrors((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== "image")));
    if (!chosen) return;
    if (!chosen.type.startsWith("image/") && chosen.type !== "") {
      setClientErrors((c) => ({ ...c, image: "That file isn't a photo. Choose a JPG or PNG." }));
      return;
    }
    setPreparing(true);
    prepareImage(chosen)
      .then((ready) => {
        if (ready.size > 5 * 1024 * 1024) throw new UnreadableImageError("too big");
        setFile(ready);
        setRemoveImage(false);
      })
      .catch(() => {
        setClientErrors((c) => ({
          ...c,
          image: "We couldn't read this photo. Save it as a JPG or PNG and try again.",
        }));
      })
      .finally(() => {
        setPreparing(false);
      });
  };
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  // a chosen file is previewed from memory until it's uploaded
  const filePreview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    },
    [filePreview],
  );
  const preview = removeImage ? null : (filePreview ?? item?.image_url ?? null);

  const save = useBranchMutation(
    async (body: ItemInput) => {
      const saved = item ? await updateItem(item.id, body) : await createItem(body);
      if (file) return uploadItemImage(saved.id, file);
      if (removeImage && item?.image_url) return removeItemImage(saved.id);
      return saved;
    },
    {
      success: item ? "Product updated" : "Product added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending || preparing) return;
    const errors: Record<string, string> = {};
    if (!categoryId) errors.category = "Choose a category.";
    if (!name.trim()) errors.name = "Enter a product name.";
    const parsedPrice = parseMoney(price);
    if (parsedPrice === null) errors.price = "Enter a price, e.g. 12.50.";
    const displayOrder = parseWhole(order);
    if (displayOrder === null) errors.display_order = "Enter a whole number (0 or more).";
    const variants: MenuVariant[] = [];
    for (const row of options) {
      const optionPrice = parseMoney(row.price);
      if (!row.name.trim() || optionPrice === null) {
        errors.variants = "Every option needs a name and a price.";
        break;
      }
      variants.push({
        id: row.id ?? null,
        name: row.name.trim(),
        price: optionPrice,
        is_active: row.is_active,
      });
    }
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || parsedPrice === null || displayOrder === null) return;
    save.mutate({
      category: categoryId,
      name: name.trim(),
      description: description.trim(),
      price: parsedPrice,
      diet,
      spice: Number(spice) as 0 | 1 | 2,
      display_order: displayOrder,
      is_available: isAvailable,
      variants,
    });
  };

  const errors = mergeErrors(clientErrors, serverError);
  const formId = "product-form";
  const setOption = (key: string, patch: Partial<OptionRow>) => {
    setOptions((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  return (
    <Overlay
      open
      onClose={onClose}
      size="lg"
      title={item ? `Edit ${item.name}` : "Add product"}
      description="Products appear on the website's ordering page in their category."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {item ? "Save changes" : "Add product"}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Name"
            required
            maxLength={120}
            value={name}
            error={errors.name}
            data-autofocus
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <SelectField
            label="Category"
            value={categoryId}
            error={errors.category}
            onChange={(e) => {
              setCategoryId(e.target.value);
            }}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
        </div>
        <TextAreaField
          label="Description"
          maxLength={1000}
          value={description}
          error={errors.description}
          hint="Shown under the product name on the website."
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
        <div className="grid gap-4 sm:grid-cols-4">
          <InputField
            label="Price"
            inputMode="decimal"
            value={price}
            error={errors.price}
            hint={options.length ? "Each option's own price applies." : undefined}
            onChange={(e) => {
              setPrice(e.target.value);
            }}
          />
          <SelectField
            label="Diet"
            value={diet}
            onChange={(e) => {
              setDiet(e.target.value as Diet);
            }}
          >
            <option value="">Not marked</option>
            <option value="veg">Vegetarian</option>
            <option value="vegan">Vegan</option>
          </SelectField>
          <SelectField
            label="Spice"
            value={spice}
            onChange={(e) => {
              setSpice(e.target.value);
            }}
          >
            <option value="0">Not spicy</option>
            <option value="1">Spiced</option>
            <option value="2">Hot</option>
          </SelectField>
          <InputField
            label="Display order"
            type="number"
            inputMode="numeric"
            min={0}
            value={order}
            error={errors.display_order}
            onChange={(e) => {
              setOrder(e.target.value);
            }}
          />
        </div>

        <fieldset className="border-line rounded-xl border p-4">
          <legend className="text-ink px-1 text-[0.78rem] font-semibold">
            Options (e.g. Chicken / Mutton)
          </legend>
          <p className="text-muted mb-3 text-xs">
            Optional. With options, the guest must choose one and its price applies.
          </p>
          <div className="space-y-2">
            {options.map((row) => (
              <div key={row.key} className="grid grid-cols-[1fr_7rem_auto_auto] items-end gap-2">
                <InputField
                  label="Option"
                  value={row.name}
                  maxLength={80}
                  onChange={(e) => {
                    setOption(row.key, { name: e.target.value });
                  }}
                />
                <InputField
                  label="Price"
                  inputMode="decimal"
                  value={row.price}
                  onChange={(e) => {
                    setOption(row.key, { price: e.target.value });
                  }}
                />
                <label className="text-ink-soft mb-2.5 flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={row.is_active}
                    onChange={(e) => {
                      setOption(row.key, { is_active: e.target.checked });
                    }}
                  />
                  On
                </label>
                <IconButton
                  label={`Remove option ${row.name}`}
                  tone="danger"
                  onClick={() => {
                    setOptions((rows) => rows.filter((r) => r.key !== row.key));
                  }}
                >
                  <X className="size-4" aria-hidden="true" />
                </IconButton>
              </div>
            ))}
          </div>
          {errors.variants && (
            <p className="text-danger-700 mt-2 text-xs font-medium">{errors.variants}</p>
          )}
          <Button
            variant="ghost"
            className="mt-2"
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => {
              setOptions((rows) => [
                ...rows,
                { key: crypto.randomUUID(), id: null, name: "", price: "", is_active: true },
              ]);
            }}
          >
            Add option
          </Button>
        </fieldset>

        <div>
          <p className="text-ink text-[0.78rem] font-semibold" id="product-photo-label">
            Photo
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-4">
            {/* the tile opens the file picker, and takes a photo dropped on it */}
            <label
              htmlFor="product-image"
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => {
                setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                choosePhoto(e.dataTransfer.files[0] ?? null);
              }}
              className={cn(
                "group relative grid size-28 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 border-dashed transition-colors",
                dragging
                  ? "border-brand-700 bg-brand-50"
                  : preview
                    ? "border-transparent"
                    : "border-line-strong bg-canvas hover:border-brand-700 hover:bg-brand-50",
              )}
            >
              {preview ? (
                <>
                  <img src={preview} alt="" className="size-full object-cover" />
                  <span className="absolute inset-0 grid place-items-center bg-black/45 text-xs font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100">
                    Change
                  </span>
                </>
              ) : (
                <span className="text-muted flex flex-col items-center gap-1 px-2 text-center text-xs">
                  <ImagePlus className="size-6" aria-hidden="true" />
                  {preparing ? "Preparing…" : "Add photo"}
                </span>
              )}
            </label>
            <input
              ref={photoInput}
              id="product-image"
              type="file"
              accept="image/*"
              aria-labelledby="product-photo-label"
              className="sr-only"
              onChange={(e) => {
                choosePhoto(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  icon={<Upload className="size-4" aria-hidden="true" />}
                  loading={preparing}
                  onClick={() => photoInput.current?.click()}
                >
                  {preview ? "Change photo" : "Upload photo"}
                </Button>
                {preview && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFile(null);
                      setRemoveImage(true);
                    }}
                  >
                    Remove photo
                  </Button>
                )}
              </div>
              <p className="text-muted text-xs" aria-live="polite">
                {preparing
                  ? "Preparing your photo…"
                  : file
                    ? `New photo ready: ${file.name}. It's saved when you save the product.`
                    : removeImage
                      ? "The photo will be removed when you save."
                      : preview
                        ? "This is the photo guests see."
                        : "No photo yet. Click Upload photo, or drag a photo onto the box. Any size works."}
              </p>
              {errors.image && (
                <p className="text-danger-700 text-xs font-medium">{errors.image}</p>
              )}
            </div>
          </div>
        </div>

        <SwitchField
          label="Available to order"
          description="Switch off when sold out; the product stays on the website as unavailable."
          checked={isAvailable}
          onChange={setIsAvailable}
        />
      </form>
    </Overlay>
  );
}

/** Menu Management → Product Availability: the products page, opened on sold-out items. */
export function ProductAvailabilityPage() {
  return <ProductsPage availabilityFocus />;
}
