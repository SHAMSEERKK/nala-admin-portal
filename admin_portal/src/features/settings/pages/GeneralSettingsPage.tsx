import { Globe, Mail, MapPin, Phone } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { InputField } from "@/components/ui/Fields";
import { ErrorState } from "@/components/ui/Misc";
import { PageHeader } from "@/components/ui/PageHeader";
import { FormAlert } from "@/features/dining/components/config/FormAlert";
import { ListSkeleton } from "@/features/dining/components/config/ListSkeleton";
import { mergeErrors } from "@/features/dining/components/config/form-utils";
import { useBranchMutation } from "@/hooks/useBranchMutation";
import { useBranchQuery } from "@/hooks/useBranchQuery";
import { useAccess } from "@/providers/access-context";
import { useBranch } from "@/providers/branch-context";
import type { ApiError } from "@/services/api-error";
import { apiClient } from "@/services/api-client";

/** The selected branch's contact profile (GET / PATCH /admin/branches/current/profile/). */
export interface BranchProfile {
  id: string;
  code: string;
  name: string;
  timezone: string;
  currency: string;
  phone: string;
  email: string;
  address_line1: string;
  address_line2: string;
  city: string;
  region: string;
  postal_code: string;
  website_url: string;
}

type Editable = Omit<BranchProfile, "id" | "code" | "name" | "timezone" | "currency">;

const PROFILE_URL = "/admin/branches/current/profile/";

async function fetchProfile(): Promise<BranchProfile> {
  return (await apiClient.get<BranchProfile>(PROFILE_URL)).data;
}
async function saveProfile(body: Editable): Promise<BranchProfile> {
  return (await apiClient.patch<BranchProfile>(PROFILE_URL, body)).data;
}

const FIELDS = [
  "phone",
  "email",
  "address_line1",
  "address_line2",
  "city",
  "region",
  "postal_code",
  "website_url",
] as const;

/** Settings → General Settings: the selected branch's contact details, shown on the website. */
export function GeneralSettingsPage() {
  const { activeBranch } = useBranch();
  const profile = useBranchQuery(["branch", "profile"], fetchProfile);

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="General Settings"
        description={`Contact details for ${activeBranch.name}. They're shown on the customer website (header, footer, contact page, booking and order pages) and in order emails.`}
      />
      {profile.isPending ? (
        <Card>
          <ListSkeleton label="Loading settings" />
        </Card>
      ) : profile.isError ? (
        <Card className="p-5">
          <ErrorState
            message="We couldn't load this branch's details."
            onRetry={() => void profile.refetch()}
          />
        </Card>
      ) : (
        // remount when the branch changes, so the form starts from that branch's details
        <ProfileForm key={profile.data.id} profile={profile.data} />
      )}
    </>
  );
}

function ProfileForm({ profile }: { profile: BranchProfile }) {
  const canEdit = useAccess().can("branches.manage_profile");
  const [values, setValues] = useState<Editable>({
    phone: profile.phone,
    email: profile.email,
    address_line1: profile.address_line1,
    address_line2: profile.address_line2,
    city: profile.city,
    region: profile.region,
    postal_code: profile.postal_code,
    website_url: profile.website_url,
  });
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiError | null>(null);
  const save = useBranchMutation(saveProfile, {
    success: "Contact details saved — the website shows them now",
    toastError: false,
    onError: setServerError,
  });

  const set = (field: keyof Editable) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const errors: Record<string, string> = {};
    const digits = values.phone.replace(/\D/g, "");
    if (values.phone.trim() && (!/^[\d\s+()-]+$/.test(values.phone) || digits.length < 7)) {
      errors.phone = "Enter a phone number, e.g. 020 7946 0321.";
    }
    if (values.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) {
      errors.email = "Enter a valid email address.";
    }
    if (values.website_url.trim() && !/^https?:\/\/\S+$/.test(values.website_url.trim())) {
      errors.website_url = "Start with https:// (e.g. https://redhill.nala.restaurant).";
    }
    setClientErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) return;
    const trimmed = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, v.trim()]),
    ) as Editable;
    save.mutate(trimmed);
  };

  const errors = mergeErrors(clientErrors, serverError);
  const changed = FIELDS.some((f) => values[f] !== profile[f]);

  return (
    <form noValidate onSubmit={submit} className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <fieldset disabled={!canEdit} className="min-w-0 space-y-4">
        <FormAlert error={serverError} fields={FIELDS} />

        <Card className="space-y-4 p-5">
          <h2 className="text-ink flex items-center gap-2 text-sm font-bold">
            <Phone className="size-4" aria-hidden="true" /> Phone &amp; email
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Phone number"
              type="tel"
              inputMode="tel"
              maxLength={30}
              value={values.phone}
              error={errors.phone}
              hint="Guests call this number (bookings, large parties, order questions)."
              onChange={set("phone")}
            />
            <InputField
              label="Email"
              type="email"
              inputMode="email"
              maxLength={254}
              value={values.email}
              error={errors.email}
              hint="Shown on the website; guests' replies to order emails go here."
              onChange={set("email")}
            />
          </div>
        </Card>

        <Card className="space-y-4 p-5">
          <h2 className="text-ink flex items-center gap-2 text-sm font-bold">
            <MapPin className="size-4" aria-hidden="true" /> Address
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <InputField
              label="Address line 1"
              maxLength={200}
              value={values.address_line1}
              error={errors.address_line1}
              onChange={set("address_line1")}
            />
            <InputField
              label="Address line 2"
              maxLength={200}
              value={values.address_line2}
              error={errors.address_line2}
              hint="Optional."
              onChange={set("address_line2")}
            />
            <InputField
              label="Town / city"
              maxLength={100}
              value={values.city}
              error={errors.city}
              onChange={set("city")}
            />
            <InputField
              label="County / region"
              maxLength={100}
              value={values.region}
              error={errors.region}
              onChange={set("region")}
            />
            <InputField
              label="Postcode"
              maxLength={20}
              value={values.postal_code}
              error={errors.postal_code}
              onChange={set("postal_code")}
            />
          </div>
        </Card>

        <Card className="space-y-4 p-5">
          <h2 className="text-ink flex items-center gap-2 text-sm font-bold">
            <Globe className="size-4" aria-hidden="true" /> Website
          </h2>
          <InputField
            label="Website address"
            type="url"
            maxLength={200}
            value={values.website_url}
            error={errors.website_url}
            hint="This branch's customer website. Order tracking links in emails point here."
            onChange={set("website_url")}
          />
        </Card>

        <div className="flex justify-end gap-2">
          <Button
            allow="branches.manage_profile"
            type="submit"
            loading={save.isPending}
            disabled={!changed}
          >
            Save changes
          </Button>
        </div>
      </fieldset>

      <Card className="h-fit space-y-3 p-5 text-sm">
        <h2 className="text-ink text-sm font-bold">Branch</h2>
        <p className="text-ink text-base font-semibold">{profile.name}</p>
        <div className="flex flex-wrap gap-2">
          <Badge>{profile.code}</Badge>
          <Badge>{profile.timezone}</Badge>
          <Badge>{profile.currency}</Badge>
        </div>
        <p className="text-muted text-xs">
          Name, code, time zone and currency are fixed here. Switch branch with the selector to edit
          another branch&apos;s details.
        </p>
        <p className="text-muted flex items-start gap-2 text-xs">
          <Mail className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          Empty fields fall back to the website&apos;s built-in details.
        </p>
      </Card>
    </form>
  );
}
