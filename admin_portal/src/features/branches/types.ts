/** Mirrors BranchSerializer in backend/apps/branches/serializers.py. */
export interface Branch {
  id: string;
  code: string;
  name: string;
  slug: string;
  address_line1: string;
  address_line2: string;
  city: string;
  region: string;
  postal_code: string;
  country: string;
  phone: string;
  email: string;
  timezone: string;
  currency: string;
}
