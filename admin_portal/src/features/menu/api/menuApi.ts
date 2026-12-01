/** Typed client for /api/v1/admin/menu/*. X-Branch-ID is added by the API client. */
import { apiClient } from "@/services/api-client";

export type Diet = "" | "veg" | "vegan";

export interface MenuCategory {
  id: string;
  name: string;
  description: string;
  display_order: number;
  is_active: boolean;
  item_count: number;
}

export interface MenuVariant {
  id?: string | null;
  name: string;
  price: string;
  is_active: boolean;
}

export interface MenuItem {
  id: string;
  category: string;
  category_name: string;
  name: string;
  description: string;
  price: string;
  /** relative /media/... path, or null */
  image_url: string | null;
  diet: Diet;
  spice: 0 | 1 | 2;
  is_available: boolean;
  display_order: number;
  variants: MenuVariant[];
  updated_at: string;
}

export type CategoryInput = Pick<
  MenuCategory,
  "name" | "description" | "display_order" | "is_active"
>;
export type ItemInput = Pick<
  MenuItem,
  | "category"
  | "name"
  | "description"
  | "price"
  | "diet"
  | "spice"
  | "is_available"
  | "display_order"
> & { variants: MenuVariant[] };

const M = "/admin/menu";

export async function fetchCategories(): Promise<MenuCategory[]> {
  return (await apiClient.get<MenuCategory[]>(`${M}/categories/`)).data;
}
export async function createCategory(body: CategoryInput): Promise<MenuCategory> {
  return (await apiClient.post<MenuCategory>(`${M}/categories/`, body)).data;
}
export async function updateCategory(
  id: string,
  body: Partial<CategoryInput>,
): Promise<MenuCategory> {
  return (await apiClient.patch<MenuCategory>(`${M}/categories/${id}/`, body)).data;
}
export async function deleteCategory(id: string): Promise<void> {
  await apiClient.delete(`${M}/categories/${id}/`);
}

export async function fetchItems(params: {
  category?: string;
  search?: string;
  available?: string;
}): Promise<MenuItem[]> {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v));
  return (await apiClient.get<MenuItem[]>(`${M}/items/`, { params: clean })).data;
}
export async function createItem(body: ItemInput): Promise<MenuItem> {
  return (await apiClient.post<MenuItem>(`${M}/items/`, body)).data;
}
export async function updateItem(id: string, body: Partial<ItemInput>): Promise<MenuItem> {
  return (await apiClient.patch<MenuItem>(`${M}/items/${id}/`, body)).data;
}
export async function deleteItem(id: string): Promise<void> {
  await apiClient.delete(`${M}/items/${id}/`);
}
export async function uploadItemImage(id: string, file: File): Promise<MenuItem> {
  const form = new FormData();
  form.append("image", file);
  return (await apiClient.post<MenuItem>(`${M}/items/${id}/image/`, form)).data;
}
export async function removeItemImage(id: string): Promise<MenuItem> {
  return (await apiClient.delete<MenuItem>(`${M}/items/${id}/image/`)).data;
}
