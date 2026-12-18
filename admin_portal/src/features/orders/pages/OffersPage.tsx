import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { InputField, SelectField, SwitchField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { Overlay } from "@/components/ui/Overlay";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmAction } from "@/features/dining/components/ConfirmAction";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import {
  createOffer,
  deleteOffer,
  fetchOffers,
  updateOffer,
  type Offer,
  type OfferKind,
} from "@/features/orders/api/ordersApi";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { formatMoney, parseMoney } from "@/utils/money";

const CURRENCY = "GBP";
const OFFER_FIELDS = ["name", "kind", "value", "min_subtotal", "starts_on", "ends_on"] as const;

/** e.g. "10% off", "£5.00 off", "Free delivery" */
function dealText(offer: Pick<Offer, "kind" | "value">): string {
  if (offer.kind === "free_delivery") return "Free delivery";
  if (offer.kind === "percent_off") return `${String(Number(offer.value))}% off`;
  return `${formatMoney(offer.value, CURRENCY)} off`;
}

function whenText(offer: Offer): string {
  const day = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  if (offer.starts_on && offer.ends_on) return `${day(offer.starts_on)} to ${day(offer.ends_on)}`;
  if (offer.starts_on) return `From ${day(offer.starts_on)}`;
  if (offer.ends_on) return `Until ${day(offer.ends_on)}`;
  return "Every day";
}

/** Whole-order deals the website applies automatically at checkout. */
export function OffersPage() {
  const { activeBranch } = useBranch();
  const offers = useBranchQuery(["orders", "offers"], fetchOffers);
  const [editing, setEditing] = useState<Offer | "new" | null>(null);
  const [removing, setRemoving] = useState<Offer | null>(null);
  const [removeError, setRemoveError] = useState<ApiError | null>(null);

  const toggle = useBranchMutation(
    (offer: Offer) => updateOffer(offer.id, { active: !offer.active }),
    { success: (o) => (o.active ? "Offer switched on" : "Offer switched off") },
  );
  const remove = useBranchMutation((offer: Offer) => deleteOffer(offer.id), {
    success: "Offer deleted",
    toastError: false,
    onSuccess: () => {
      setRemoving(null);
    },
    onError: setRemoveError,
  });

  return (
    <div>
      <PageHeader
        eyebrow="Online orders"
        title={`${activeBranch.name} offers`}
        description={`Deals on the whole order for ${activeBranch.name} only, applied automatically at checkout. If several apply, the guest gets the one that saves them the most.`}
        actions={
          <Button
            onClick={() => {
              setEditing("new");
            }}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add offer
          </Button>
        }
      />

      {offers.isPending ? (
        <ListSkeleton label="Loading offers" />
      ) : offers.isError ? (
        <ErrorState message="We couldn't load the offers." onRetry={() => void offers.refetch()} />
      ) : offers.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={Tag}
            title="No offers yet"
            description="For example: 10% off orders over £40, or free delivery over £30."
            action={
              <Button
                onClick={() => {
                  setEditing("new");
                }}
              >
                Add offer
              </Button>
            }
          />
        </Card>
      ) : (
        <ul className="space-y-3">
          {offers.data.map((offer) => (
            <li key={offer.id}>
              <Card className="flex flex-wrap items-center gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-ink font-semibold">{offer.name}</p>
                    <Badge tone={offer.active ? "success" : "neutral"}>
                      {offer.active ? "On" : "Off"}
                    </Badge>
                  </div>
                  <p className="text-muted mt-1 text-sm">
                    {dealText(offer)}
                    {Number(offer.min_subtotal) > 0
                      ? ` on orders of ${formatMoney(offer.min_subtotal, CURRENCY)} or more`
                      : " on every order"}
                    {" · "}
                    {whenText(offer)}
                  </p>
                </div>
                <SwitchField
                  label="Show on website"
                  checked={offer.active}
                  disabled={toggle.isPending}
                  onChange={() => {
                    toggle.mutate(offer);
                  }}
                />
                <Button
                  variant="secondary"
                  aria-label={`Edit ${offer.name}`}
                  onClick={() => {
                    setEditing(offer);
                  }}
                >
                  <Pencil className="size-4" aria-hidden="true" />
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Delete ${offer.name}`}
                  onClick={() => {
                    setRemoveError(null);
                    setRemoving(offer);
                  }}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <Overlay
          open
          onClose={() => {
            setEditing(null);
          }}
          title={editing === "new" ? "Add offer" : "Edit offer"}
          description="Applied automatically when the order qualifies."
        >
          <OfferForm
            offer={editing === "new" ? null : editing}
            onClose={() => {
              setEditing(null);
            }}
          />
        </Overlay>
      )}

      <ConfirmAction
        open={removing !== null}
        title="Delete this offer?"
        body={`"${removing?.name ?? ""}" will stop applying. Orders that already used it keep their discount. To pause it instead, switch it off.`}
        confirmLabel="Delete offer"
        danger
        pending={remove.isPending}
        error={removeError}
        onConfirm={() => {
          if (removing) remove.mutate(removing);
        }}
        onClose={() => {
          setRemoving(null);
        }}
      />
    </div>
  );
}

function OfferForm({ offer, onClose }: { offer: Offer | null; onClose: () => void }) {
  const [name, setName] = useState(offer?.name ?? "");
  const [kind, setKind] = useState<OfferKind>(offer?.kind ?? "percent_off");
  const [value, setValue] = useState(
    offer && offer.kind !== "free_delivery" ? String(Number(offer.value)) : "",
  );
  const [minimum, setMinimum] = useState(
    offer && Number(offer.min_subtotal) > 0 ? offer.min_subtotal : "",
  );
  const [startsOn, setStartsOn] = useState(offer?.starts_on ?? "");
  const [endsOn, setEndsOn] = useState(offer?.ends_on ?? "");
  const [active, setActive] = useState(offer?.active ?? true);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const save = useBranchMutation(
    (body: Parameters<typeof createOffer>[0]) =>
      offer ? updateOffer(offer.id, body) : createOffer(body),
    {
      success: offer ? "Offer saved" : "Offer added",
      toastError: false,
      onSuccess: onClose,
      onError: setServerError,
    },
  );

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = "Give the offer a name guests will see.";
    let parsedValue = "0.00";
    if (kind === "percent_off") {
      const n = Number(value);
      if (!value.trim() || !Number.isFinite(n) || n <= 0 || n > 100)
        errors.value = "Enter a percentage from 1 to 100.";
      else parsedValue = n.toFixed(2);
    } else if (kind === "amount_off") {
      const money = parseMoney(value);
      if (money === null || Number(money) <= 0)
        errors.value = "Enter the amount to take off, e.g. 5.00.";
      else parsedValue = money;
    }
    const parsedMin = minimum.trim() === "" ? "0.00" : parseMoney(minimum);
    if (parsedMin === null) errors.min_subtotal = "Enter an amount, e.g. 40.00, or leave it empty.";
    if (startsOn && endsOn && endsOn < startsOn)
      errors.ends_on = "The end date is before the start date.";
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0 || parsedMin === null) return;
    save.mutate({
      name: name.trim(),
      kind,
      value: parsedValue,
      min_subtotal: parsedMin,
      starts_on: startsOn || null,
      ends_on: endsOn || null,
      active,
    });
  };
  const errors = mergeErrors(clientErrors, serverError);

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <FormAlert error={serverError} fields={OFFER_FIELDS} />
      <InputField
        label="Name shown to guests"
        placeholder="e.g. 10% off orders over £40"
        maxLength={80}
        value={name}
        error={errors.name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Deal"
          value={kind}
          error={errors.kind}
          onChange={(e) => {
            setKind(e.target.value as OfferKind);
          }}
        >
          <option value="percent_off">% off the order</option>
          <option value="amount_off">Amount off the order</option>
          <option value="free_delivery">Free delivery</option>
        </SelectField>
        {kind !== "free_delivery" && (
          <InputField
            label={kind === "percent_off" ? "Percent off" : "Amount off (£)"}
            inputMode="decimal"
            placeholder={kind === "percent_off" ? "10" : "5.00"}
            value={value}
            error={errors.value}
            onChange={(e) => {
              setValue(e.target.value);
            }}
          />
        )}
      </div>
      <InputField
        label="Minimum order (£)"
        inputMode="decimal"
        placeholder="No minimum"
        hint="On the food, before delivery."
        value={minimum}
        error={errors.min_subtotal}
        onChange={(e) => {
          setMinimum(e.target.value);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <InputField
          label="Starts"
          type="date"
          hint="Optional"
          value={startsOn}
          error={errors.starts_on}
          onChange={(e) => {
            setStartsOn(e.target.value);
          }}
        />
        <InputField
          label="Ends"
          type="date"
          hint="Optional; the last day it applies"
          value={endsOn}
          error={errors.ends_on}
          onChange={(e) => {
            setEndsOn(e.target.value);
          }}
        />
      </div>
      <SwitchField
        label="Switched on"
        description="Off: kept here, but not applied or shown on the website."
        checked={active}
        onChange={setActive}
      />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : offer ? "Save offer" : "Add offer"}
        </Button>
      </div>
    </form>
  );
}
