import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import { apiError, paginated } from "@/features/dining/pages/__tests__/test-utils";
import type * as InventoryApi from "@/features/inventory/api/inventoryApi";
import {
  archiveCategory,
  createCategory,
  createItem,
  createSupplier,
  fetchCategories,
  fetchItem,
  fetchItemOptions,
  fetchItems,
  fetchOverview,
  fetchSuppliers,
  updateItem,
} from "@/features/inventory/api/inventoryApi";
import {
  dairy,
  freshFarms,
  item,
  itemDetail,
  overview,
  vegetables,
} from "@/features/inventory/__tests__/fixtures";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/inventory/api/inventoryApi", async (importOriginal) => ({
  ...(await importOriginal<typeof InventoryApi>()),
  fetchOverview: vi.fn(),
  fetchItems: vi.fn(),
  fetchItem: vi.fn(),
  fetchItemOptions: vi.fn(),
  fetchCategories: vi.fn(),
  fetchSuppliers: vi.fn(),
  createItem: vi.fn(),
  createCategory: vi.fn(),
  archiveCategory: vi.fn(),
  createSupplier: vi.fn(),
  updateItem: vi.fn(),
}));

const cream = item({
  id: "item-cream",
  name: "Double cream",
  unit: "l",
  category: { id: dairy.id, name: dairy.name },
  on_hand: "1.500",
  stock_value: "5.10",
  reorder_level: "2.000",
  stock_status: "low_stock",
  suggested_order: "6.500",
  expiring_soon: true,
});

describe("inventory catalogue pages", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchOverview).mockResolvedValue(overview);
    vi.mocked(fetchCategories).mockResolvedValue([vegetables, dairy]);
    vi.mocked(fetchSuppliers).mockResolvedValue([freshFarms]);
    vi.mocked(fetchItems).mockResolvedValue(paginated([cream, item()]));
    vi.mocked(fetchItemOptions).mockResolvedValue([]);
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("lists items with stock, status and the overview strip", async () => {
    renderApp("/inventory/items");

    expect(await screen.findByRole("heading", { level: 1, name: "Inventory Items" })).toBeVisible();
    const table = await screen.findByRole("table", { name: "Inventory items" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Double cream");
    expect(rows[0]).toHaveTextContent("1.5 L");
    expect(rows[0]).toHaveTextContent("£5.10");
    expect(rows[0]).toHaveTextContent("Low stock");
    expect(rows[0]).toHaveTextContent("Expiring soon");
    // No suggested-order column any more (kept simple).
    expect(within(table).queryByRole("columnheader", { name: "Suggested order" })).toBeNull();
    expect(rows[1]).toHaveTextContent("Tomato");
    expect(rows[1]).toHaveTextContent("In stock");
    const summary = screen.getByRole("region", { name: "Summary" });
    expect(summary).toHaveTextContent("£482.09");
    expect(summary).toHaveTextContent("18");
  });

  it("filters by status, category and search", async () => {
    const { user } = renderApp("/inventory/items");
    await screen.findByRole("table", { name: "Inventory items" });

    await user.selectOptions(screen.getByLabelText("Stock status"), "attention");
    await user.selectOptions(screen.getByLabelText("Category"), dairy.id);
    await user.type(screen.getByLabelText("Search"), "cream");

    await waitFor(() => {
      expect(fetchItems).toHaveBeenLastCalledWith({
        search: "cream",
        category: dairy.id,
        status: "attention",
        ordering: "name",
        page: 1,
        page_size: 25,
      });
    });
  });

  it("shows an empty state for a new catalogue", async () => {
    vi.mocked(fetchItems).mockResolvedValue(paginated([]));
    renderApp("/inventory/items");
    expect(await screen.findByText("No inventory items yet")).toBeVisible();
  });

  it("validates and creates an item with the exact body", async () => {
    vi.mocked(createItem).mockResolvedValue(item({ id: "new", name: "Paneer" }));
    const { user } = renderApp("/inventory/items");
    await screen.findByRole("table", { name: "Inventory items" });

    await user.click(screen.getByRole("button", { name: "Add item" }));
    const dialog = await screen.findByRole("dialog", { name: "Add inventory item" });
    await user.click(within(dialog).getByRole("button", { name: "Add item" }));
    expect(within(dialog).getByText("Enter the item name, e.g. Tomato.")).toBeVisible();
    expect(within(dialog).getByText("Choose the measurement unit.")).toBeVisible();
    expect(createItem).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Item name"), "Paneer");
    await user.selectOptions(within(dialog).getByLabelText("Measurement unit"), "kg");
    await user.selectOptions(within(dialog).getByLabelText("Category"), dairy.id);
    await user.type(within(dialog).getByLabelText("Purchase price per unit (GBP)"), "9.50");
    await user.type(within(dialog).getByLabelText("Validity period (days)"), "6");
    // Stock levels are set later from Edit item, not when adding.
    expect(within(dialog).queryByLabelText(/Reorder level/)).not.toBeInTheDocument();
    // Kept simple: no stock code, description or par level.
    expect(within(dialog).queryByLabelText(/Par level/)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Stock code/)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Description")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Add item" }));

    await waitFor(() => {
      expect(createItem).toHaveBeenCalledWith({
        name: "Paneer",
        category: dairy.id,
        unit: "kg",
        default_supplier: null,
        default_unit_cost: "9.50",
        default_validity_days: 6,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("sets the reorder level from Edit item", async () => {
    vi.mocked(fetchItem).mockResolvedValue(itemDetail());
    vi.mocked(updateItem).mockResolvedValue(item({}));
    const { user } = renderApp("/inventory/items");
    await user.click(await screen.findByRole("button", { name: "Tomato" }));
    await user.click(await screen.findByRole("button", { name: "Edit item" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Tomato" });
    expect(within(dialog).queryByLabelText("Par level")).not.toBeInTheDocument();
    const reorder = within(dialog).getByLabelText("Reorder level");
    await user.clear(reorder);
    await user.type(reorder, "-1");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(within(dialog).getByText("Enter 0 or more.")).toBeVisible();
    expect(updateItem).not.toHaveBeenCalled();
    await user.clear(reorder);
    await user.type(reorder, "8");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(updateItem).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ reorder_level: "8" }),
      );
    });
  });

  it("opens the item drawer with its batches", async () => {
    vi.mocked(fetchItem).mockResolvedValue(itemDetail());
    const { user } = renderApp("/inventory/items");
    await user.click(await screen.findByRole("button", { name: "Tomato" }));

    const drawer = await screen.findByRole("dialog", { name: "Tomato" });
    expect(fetchItem).toHaveBeenCalledWith("item-tomato");
    const batches = await within(drawer).findByRole("table", { name: "Batches of Tomato" });
    expect(batches).toHaveTextContent("261201-K3QX");
    expect(batches).toHaveTextContent("10 kg");
    expect(batches).toHaveTextContent("Active");
    expect(within(drawer).getByRole("button", { name: "Add stock" })).toBeVisible();
  });

  it("creates a category and explains why one in use can't be archived", async () => {
    vi.mocked(createCategory).mockResolvedValue({ ...dairy, id: "new", name: "Bakery" });
    vi.mocked(archiveCategory).mockRejectedValue(
      apiError(409, {
        detail: "Move or archive the items in this category first.",
        code: "category_in_use",
      }),
    );
    const { user } = renderApp("/inventory/categories");
    const table = await screen.findByRole("table", { name: "Inventory categories" });
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Vegetables");

    await user.click(screen.getByRole("button", { name: "Add category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add category" });
    await user.type(within(dialog).getByLabelText("Name"), "Bakery");
    await user.click(within(dialog).getByRole("button", { name: "Add category" }));
    await waitFor(() => {
      expect(createCategory).toHaveBeenCalledWith({
        name: "Bakery",
        description: "",
        display_order: 2,
      });
    });

    await user.click(await screen.findByRole("button", { name: "Archive Vegetables" }));
    const confirm = await screen.findByRole("dialog", { name: "Archive Vegetables?" });
    await user.click(within(confirm).getByRole("button", { name: "Archive" }));
    expect(
      await within(confirm).findByText("Move or archive the items in this category first."),
    ).toBeVisible();
    expect(archiveCategory).toHaveBeenCalledWith("cat-veg");
  });

  it("validates and creates a supplier", async () => {
    vi.mocked(createSupplier).mockResolvedValue({ ...freshFarms, id: "new", name: "Spice Co" });
    const { user } = renderApp("/inventory/suppliers");
    const table = await screen.findByRole("table", { name: "Suppliers" });
    expect(table).toHaveTextContent("Fresh Farms Ltd");
    expect(table).toHaveTextContent("GB123456789");

    await user.click(screen.getByRole("button", { name: "Add supplier" }));
    const dialog = await screen.findByRole("dialog", { name: "Add supplier" });
    await user.type(within(dialog).getByLabelText("Email"), "not-an-email");
    await user.click(within(dialog).getByRole("button", { name: "Add supplier" }));
    expect(within(dialog).getByText("Enter the supplier's name.")).toBeVisible();
    expect(within(dialog).getByText("Enter a valid email address.")).toBeVisible();
    expect(createSupplier).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Supplier name"), " Spice Co ");
    await user.clear(within(dialog).getByLabelText("Email"));
    await user.type(within(dialog).getByLabelText("Email"), "hi@spice.test");
    await user.click(within(dialog).getByRole("button", { name: "Add supplier" }));
    await waitFor(() => {
      expect(createSupplier).toHaveBeenCalledWith({
        name: "Spice Co",
        contact_name: "",
        phone: "",
        email: "hi@spice.test",
        address: "",
        tax_number: "",
        notes: "",
      });
    });
  });
});
