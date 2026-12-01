import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import { apiError } from "@/features/dining/pages/__tests__/test-utils";
import type * as InventoryApi from "@/features/inventory/api/inventoryApi";
import {
  fetchBatches,
  fetchItemOptions,
  fetchMovements,
  fetchSuppliers,
  fetchTransactions,
  receiveStock,
  recordUsage,
  updateUsedQuantity,
  voidTransaction,
} from "@/features/inventory/api/inventoryApi";
import {
  batch,
  expiredBatch,
  freshFarms,
  page,
  purchaseMovement,
  today,
  tomatoOption,
  usageTxn,
} from "@/features/inventory/__tests__/stock-fixtures";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/inventory/api/inventoryApi", async (importOriginal) => ({
  ...(await importOriginal<typeof InventoryApi>()),
  fetchBatches: vi.fn(),
  fetchItemOptions: vi.fn(),
  fetchMovements: vi.fn(),
  fetchSuppliers: vi.fn(),
  fetchTransactions: vi.fn(),
  receiveStock: vi.fn(),
  recordUsage: vi.fn(),
  updateUsedQuantity: vi.fn(),
  voidTransaction: vi.fn(),
}));

describe("inventory stock pages", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchItemOptions).mockResolvedValue([tomatoOption]);
    vi.mocked(fetchSuppliers).mockResolvedValue([freshFarms]);
    vi.mocked(fetchBatches).mockResolvedValue(page([], { total_cost: "0.00" }));
    vi.mocked(fetchTransactions).mockResolvedValue(page([usageTxn], { value: "4.50" }));
    vi.mocked(fetchMovements).mockResolvedValue(page([purchaseMovement]));
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  async function openAddStock() {
    const rendered = renderApp("/inventory/stock-in");
    expect(await screen.findByRole("heading", { level: 1, name: "Stock In" })).toBeVisible();
    await screen.findByText("No deliveries found");
    const [headerButton] = screen.getAllByRole("button", { name: "Add stock" });
    if (!headerButton) throw new Error("Add stock button missing");
    await rendered.user.click(headerButton);
    const dialog = await screen.findByRole("dialog", { name: "Add stock" });
    return { ...rendered, dialog };
  }

  it("lists received stock with totals", async () => {
    vi.mocked(fetchBatches).mockResolvedValue(page([batch()], { total_cost: "15.00" }));
    renderApp("/inventory/stock-in");
    const table = await screen.findByRole("table", { name: "Received stock" });
    const row = within(table).getAllByRole("row")[1];
    expect(row).toHaveTextContent("Tomato");
    expect(row).toHaveTextContent("261201-AAAA");
    expect(row).toHaveTextContent("10 kg");
    expect(row).toHaveTextContent("£15.00");
    expect(screen.getByText(/1 delivery · total £15\.00/)).toBeVisible();
    expect(fetchBatches).toHaveBeenCalledWith(
      expect.objectContaining({ ordering: "-received_on", page: 1 }),
    );
  });

  it("validates, pre-fills from the item, totals and records a delivery", async () => {
    vi.mocked(receiveStock).mockResolvedValue(batch());
    const { user, dialog } = await openAddStock();

    await user.click(within(dialog).getByRole("button", { name: "Add stock" }));
    expect(within(dialog).getByText("Choose the item you received.")).toBeVisible();
    expect(within(dialog).getByText("Enter a quantity above 0 (up to 3 decimals).")).toBeVisible();
    expect(receiveStock).not.toHaveBeenCalled();

    await user.selectOptions(within(dialog).getByLabelText("Item"), "item-tomato");
    const price = within(dialog).getByLabelText("Unit price (per kg)");
    expect(price).toHaveValue("1.2500"); // last price paid
    expect(within(dialog).getByLabelText("Validity period (days)")).toHaveValue("3");
    expect(within(dialog).getByLabelText("Supplier")).toHaveValue("sup-1");
    expect(within(dialog).getByText(/marked wasted on/)).toBeVisible();

    await user.type(within(dialog).getByLabelText("Quantity (kg)"), "10");
    await user.clear(price);
    await user.type(price, "1.25");
    expect(within(dialog).getByText("£12.50")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Add stock" }));
    await waitFor(() => {
      expect(receiveStock).toHaveBeenCalledWith({
        item: "item-tomato",
        quantity: "10",
        unit_cost: "1.25",
        received_on: today,
        validity_days: 3,
        supplier: "sup-1",
        invoice_number: "",
        idempotency_key: expect.any(String) as string,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("shows a server expiry error next to the expiry date", async () => {
    vi.mocked(receiveStock).mockRejectedValue(
      apiError(422, {
        detail: "This stock would already be expired.",
        code: "already_expired",
        field: "expires_on",
      }),
    );
    const { user, dialog } = await openAddStock();
    await user.selectOptions(within(dialog).getByLabelText("Item"), "item-tomato");
    await user.type(within(dialog).getByLabelText("Quantity (kg)"), "2");
    await user.click(within(dialog).getByRole("button", { name: "Add stock" }));

    const message = await within(dialog).findByText("This stock would already be expired.");
    expect(message).toBeVisible();
    expect(within(dialog).getByLabelText("Expiry date")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("dialog", { name: "Add stock" })).toBeVisible();
  });

  it("refuses usage above the available stock, then records it", async () => {
    vi.mocked(recordUsage).mockResolvedValue({ ...usageTxn, quantity: "-2.000" });
    const { user } = renderApp("/inventory/stock-out");
    await screen.findByRole("table", { name: "Stock usage" });
    await user.click(screen.getByRole("button", { name: "Record usage" }));
    const dialog = await screen.findByRole("dialog", { name: "Record usage" });

    await user.selectOptions(within(dialog).getByLabelText("Item"), "item-tomato");
    const qty = within(dialog).getByLabelText("Quantity used (kg)");
    await user.type(qty, "6");
    await user.click(within(dialog).getByRole("button", { name: "Record usage" }));
    expect(within(dialog).getByText("Only 5 kg is available.")).toBeVisible();
    expect(recordUsage).not.toHaveBeenCalled();

    await user.clear(qty);
    await user.type(qty, "2");
    await user.click(within(dialog).getByRole("button", { name: "Record usage" }));
    await waitFor(() => {
      expect(recordUsage).toHaveBeenCalledWith({
        item: "item-tomato",
        quantity: "2",
        reason: "kitchen",
        business_date: today,
        batch: null,
        remarks: "",
        idempotency_key: expect.any(String) as string,
      });
    });
  });

  it("voids a usage entry with a reason", async () => {
    vi.mocked(voidTransaction).mockResolvedValue({ ...usageTxn, voided_at: `${today}T10:00Z` });
    const { user } = renderApp("/inventory/stock-out");
    const table = await screen.findByRole("table", { name: "Stock usage" });
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("3 kg");
    expect(screen.getByText(/1 entry · cost £4\.50/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Void usage of Tomato" }));
    const dialog = await screen.findByRole("dialog", { name: "Void usage of Tomato?" });
    await user.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(within(dialog).getByText("Enter a reason.")).toBeVisible();
    await user.type(within(dialog).getByLabelText("Reason"), "Entered twice");
    await user.click(within(dialog).getByRole("button", { name: "Void" }));
    await waitFor(() => {
      expect(voidTransaction).toHaveBeenCalledWith("txn-1", "Entered twice");
    });
  });

  it("filters batches and moves used stock out of an expiry write-off", async () => {
    vi.mocked(fetchBatches).mockResolvedValue(page([expiredBatch]));
    vi.mocked(updateUsedQuantity).mockResolvedValue({
      ...expiredBatch,
      used_qty: "7.000",
      wasted_qty: "3.000",
      waste_cost: "300.00",
    });
    const { user } = renderApp("/inventory/batches");
    const table = await screen.findByRole("table", { name: "Stock batches" });
    expect(fetchBatches).toHaveBeenCalledWith(expect.objectContaining({ status: "open" }));
    expect(within(table).getByText("Waste")).toBeVisible();

    await user.selectOptions(screen.getByLabelText("Status"), "wasted");
    await waitFor(() => {
      expect(fetchBatches).toHaveBeenCalledWith(expect.objectContaining({ status: "wasted" }));
    });

    await user.click(
      await screen.findByRole("button", {
        name: "Update used quantity for Tomato batch 261201-AAAA",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Update used quantity: Tomato" });
    const used = within(dialog).getByLabelText("Total used (kg)");
    expect(used).toHaveValue("0");
    expect(within(dialog).getByText("£1,000.00")).toBeVisible();
    await user.clear(used);
    await user.type(used, "11");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("The used quantity can be at most 10 kg.")).toBeVisible();

    await user.clear(used);
    await user.type(used, "7");
    // 7 kg used, so only the 3 kg left counts as waste: 3 x 100 = 300.
    expect(within(dialog).getByText("3 kg")).toBeVisible();
    expect(within(dialog).getByText("£300.00")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(updateUsedQuantity).toHaveBeenCalledWith("batch-1", {
        used_quantity: "7",
        remarks: "",
      });
    });
  });

  it("shows the stock ledger", async () => {
    renderApp("/inventory/movements");
    const table = await screen.findByRole("table", { name: "Stock movements" });
    const row = within(table).getAllByRole("row")[1];
    expect(row).toHaveTextContent("Tomato");
    expect(row).toHaveTextContent("Purchase");
    expect(row).toHaveTextContent("+10 kg");
    expect(row).toHaveTextContent("£15.00");
  });
});
