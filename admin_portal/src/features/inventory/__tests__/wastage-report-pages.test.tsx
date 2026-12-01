import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import { apiError, paginated } from "@/features/dining/pages/__tests__/test-utils";
import type * as InventoryApi from "@/features/inventory/api/inventoryApi";
import {
  completeStocktake,
  downloadBatchReport,
  fetchAlerts,
  fetchBatchReport,
  fetchCategories,
  fetchOverview,
  fetchReport,
  fetchStocktake,
  fetchStocktakes,
  fetchTransactions,
  saveStocktake,
  startStocktake,
  updateInventorySettings,
  voidTransaction,
} from "@/features/inventory/api/inventoryApi";
import {
  batch,
  batchReport,
  item,
  overview,
  report,
  stocktake,
  txn,
} from "@/features/inventory/__tests__/wastage-fixtures";
import type { StocktakeLine } from "@/features/inventory/types";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";
import { addDays, todayIn } from "@/utils/datetime";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/inventory/api/inventoryApi", async (importOriginal) => ({
  ...(await importOriginal<typeof InventoryApi>()),
  fetchAlerts: vi.fn(),
  updateInventorySettings: vi.fn(),
  fetchTransactions: vi.fn(),
  fetchOverview: vi.fn(),
  voidTransaction: vi.fn(),
  fetchStocktakes: vi.fn(),
  fetchStocktake: vi.fn(),
  startStocktake: vi.fn(),
  saveStocktake: vi.fn(),
  completeStocktake: vi.fn(),
  cancelStocktake: vi.fn(),
  fetchCategories: vi.fn(),
  fetchReport: vi.fn(),
  fetchBatchReport: vi.fn(),
  downloadBatchReport: vi.fn(),
  fetchItemOptions: vi.fn().mockResolvedValue([]),
  fetchBatches: vi.fn(),
}));

const today = todayIn("Europe/London");
const monthStart = `${today.slice(0, 8)}01`;

const soon = batch({
  id: "batch-tomato",
  batch_code: "B-2",
  expires_on: addDays(today, 1),
  days_to_expiry: 1,
  expiring_soon: true,
});
const low = item({
  id: "item-cream",
  name: "Double cream",
  unit: "l",
  on_hand: "1.500",
  reorder_level: "2.000",
  par_level: "8.000",
  suggested_order: "6.500",
  stock_status: "low_stock",
});

describe("inventory expiry, wastage, stocktake and report pages", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchAlerts).mockResolvedValue({
      today,
      expiry_alert_days: 2,
      expiring_soon: [soon],
      low_stock: [low],
    });
    vi.mocked(fetchOverview).mockResolvedValue(overview);
    vi.mocked(fetchCategories).mockResolvedValue([]);
    vi.mocked(fetchReport).mockResolvedValue(report);
    vi.mocked(fetchBatchReport).mockResolvedValue(batchReport);
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  // --- expiry alerts -----------------------------------------------------------------

  it("lists stock expiring soon and low stock, without a manual review step", async () => {
    renderApp("/wastage/expiry-alerts");

    expect(await screen.findByRole("heading", { level: 1, name: "Expiry Alerts" })).toBeVisible();
    const soonTable = await screen.findByRole("table", { name: "Batches expiring soon" });
    expect(within(soonTable).getByText("Tomato")).toBeVisible();
    expect(within(soonTable).getByText("Expires tomorrow")).toBeVisible();
    const lowTable = screen.getByRole("table", { name: "Low and out of stock items" });
    expect(within(lowTable).getByText("Double cream")).toBeVisible();
    expect(within(lowTable).getByText("Low stock")).toBeVisible();
    // Expired stock is written off automatically: no review section or dialog.
    expect(screen.queryByText(/awaiting waste review/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Record waste/ })).toBeNull();
  });

  it("validates and saves the expiry alert window", async () => {
    vi.mocked(updateInventorySettings).mockResolvedValue({ expiry_alert_days: 3 });
    const { user } = renderApp("/wastage/expiry-alerts");
    await user.click(await screen.findByRole("button", { name: /Alert window: 2 days/ }));
    const dialog = await screen.findByRole("dialog", { name: "Expiry alert window" });
    const input = within(dialog).getByLabelText("Days before expiry");
    await user.clear(input);
    await user.type(input, "99");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a whole number of days from 0 to 60.")).toBeVisible();
    expect(updateInventorySettings).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "3");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(updateInventorySettings).toHaveBeenCalledWith({ expiry_alert_days: 3 });
    });
  });

  // --- wastage logs ------------------------------------------------------------------

  it("shows wastage totals, voided entries, and voids an entry with a reason", async () => {
    const voided = txn({
      id: "txn-2",
      item: { id: "item-milk", name: "Whole milk", unit: "l" },
      reason: "damaged",
      reason_label: "Damaged",
      quantity: "-2.000",
      value: "-2.10",
      voided_at: "2026-12-01T11:00:00Z",
      voided_by: "Nala Admin",
      void_reason: "Wrong branch",
    });
    vi.mocked(fetchTransactions).mockResolvedValue({
      ...paginated([txn({ id: "txn-1" }), voided]),
      summary: { count: 1, value: "2.70" },
    });
    vi.mocked(voidTransaction).mockResolvedValue({ ...txn({ id: "txn-1" }), voided_at: "x" });
    const { user } = renderApp("/wastage/logs");

    const table = await screen.findByRole("table", { name: "Wastage log" });
    expect(fetchTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "waste", date_from: monthStart, date_to: today }),
    );
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Tomato");
    expect(rows[0]).toHaveTextContent("1.5 kg");
    expect(rows[0]).toHaveTextContent("£2.70");
    expect(rows[0]).toHaveTextContent("Dropped");
    expect(rows[1]).toHaveTextContent("Voided");
    expect(rows[1]).toHaveTextContent("Void reason: Wrong branch");
    expect(screen.queryByRole("button", { name: "Void waste entry for Whole milk" })).toBeNull();
    expect(screen.getByText("£1.50")).toBeVisible(); // wasted today

    await user.click(screen.getByRole("button", { name: "Void waste entry for Tomato" }));
    const dialog = await screen.findByRole("dialog", { name: "Void waste of Tomato?" });
    await user.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(within(dialog).getByText("Enter a reason.")).toBeVisible();
    await user.type(within(dialog).getByLabelText("Reason"), "Wrong item");
    await user.click(within(dialog).getByRole("button", { name: "Void" }));
    await waitFor(() => {
      expect(voidTransaction).toHaveBeenCalledWith("txn-1", "Wrong item");
    });
  });

  it("shows the server error when a void is refused", async () => {
    vi.mocked(fetchTransactions).mockResolvedValue({
      ...paginated([txn({ id: "txn-1" })]),
      summary: { count: 1, value: "2.70" },
    });
    vi.mocked(voidTransaction).mockRejectedValue(
      apiError(409, { detail: "This entry is already voided.", code: "already_voided" }),
    );
    const { user } = renderApp("/wastage/logs");
    await user.click(await screen.findByRole("button", { name: "Void waste entry for Tomato" }));
    const dialog = await screen.findByRole("dialog", { name: "Void waste of Tomato?" });
    await user.type(within(dialog).getByLabelText("Reason"), "dup");
    await user.click(within(dialog).getByRole("button", { name: "Void" }));
    expect(await within(dialog).findByText("This entry is already voided.")).toBeVisible();
  });

  // --- stocktake ---------------------------------------------------------------------

  it("starts a stocktake, previews variance, validates waste reasons and completes", async () => {
    vi.mocked(fetchStocktakes).mockResolvedValue(paginated([]));
    vi.mocked(startStocktake).mockResolvedValue(stocktake());
    vi.mocked(fetchStocktake).mockResolvedValue(stocktake());
    vi.mocked(saveStocktake).mockResolvedValue(stocktake());
    vi.mocked(completeStocktake).mockResolvedValue(stocktake({ status: "completed" }));
    const { user } = renderApp("/wastage/stocktake");

    expect(await screen.findByText("No stocktakes yet")).toBeVisible();
    await user.click(screen.getAllByRole("button", { name: "Start stocktake" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Start stocktake" });
    await user.click(within(dialog).getByRole("button", { name: "Start counting" }));
    await waitFor(() => {
      expect(startStocktake).toHaveBeenCalledWith({
        shift: "closing",
        count_date: today,
        category: null,
        notes: "",
      });
    });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Stocktake ST-261201-ABCD" }),
    ).toBeVisible();
    await user.type(screen.getByLabelText("Counted quantity for Tomato (kg)"), "7");
    await user.type(screen.getByLabelText("Waste quantity for Tomato (kg)"), "1");
    expect(screen.getByLabelText("Variance for Tomato")).toHaveTextContent("-2 kg");

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(screen.getByText("Choose a waste reason.")).toBeVisible();
    expect(saveStocktake).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("Waste reason for Tomato"), "spoiled");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    const lines = [
      { item: "item-tomato", counted_qty: "7", waste_qty: "1", waste_reason: "spoiled", note: "" },
      { item: "item-salt", counted_qty: null, waste_qty: "0", waste_reason: "", note: "" },
    ];
    await waitFor(() => {
      expect(saveStocktake).toHaveBeenCalledWith("st-1", { lines });
    });

    await user.click(screen.getByRole("button", { name: "Complete stocktake" }));
    const confirm = await screen.findByRole("dialog", {
      name: "Complete stocktake ST-261201-ABCD?",
    });
    await user.click(within(confirm).getByRole("button", { name: "Complete stocktake" }));
    await waitFor(() => {
      expect(completeStocktake).toHaveBeenCalledWith("st-1");
    });
    expect(saveStocktake).toHaveBeenCalledTimes(2);
  });

  it("shows a completed stocktake read-only with totals", async () => {
    vi.mocked(fetchStocktake).mockResolvedValue(
      stocktake({
        status: "completed",
        completed_at: "2026-12-01T22:30:00Z",
        lines: [
          {
            ...(stocktake().lines[0] as StocktakeLine),
            counted_qty: "7.000",
            waste_qty: "1.000",
            waste_reason: "spoiled",
            expected_qty: "10.000",
            variance_qty: "-2.000",
            variance_value: "-3.00",
            waste_value: "1.50",
          },
        ],
      }),
    );
    renderApp("/wastage/stocktake?stocktake=st-1");
    const table = await screen.findByRole("table", { name: "Stocktake results" });
    expect(within(table).getByText("-2 kg")).toBeVisible();
    expect(within(table).getByText("-£3.00", { selector: "tfoot td" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  });

  // --- reports -----------------------------------------------------------------------

  it("renders the per-purchase inventory report for the owner's example", async () => {
    renderApp("/reports/inventory");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Inventory Report" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(fetchBatchReport).toHaveBeenCalledWith({
        from: monthStart,
        to: today,
        item: undefined,
        status: undefined,
      });
    });
    const totals = await screen.findByRole("region", { name: "Summary" });
    expect(totals).toHaveTextContent("£1,001.00");
    expect(totals).toHaveTextContent("£700.00");
    expect(totals).toHaveTextContent("£300.00");
    expect(totals).toHaveTextContent("30.0% of purchase cost");

    const table = screen.getByRole("table", { name: "Inventory report" });
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual([
      "Received",
      "Item",
      "Purchased",
      "Unit price",
      "Purchase cost",
      "Used",
      "Remaining",
      "Waste",
      "Waste cost",
      "Expiry",
      "Status",
    ]);
    const tomato = within(table).getByRole("row", { name: /Tomato/ });
    const cells = within(tomato)
      .getAllByRole("cell")
      .map((c) => c.textContent);
    expect(cells).toEqual([
      "1 Dec 2026",
      "10 kg",
      "£100.00",
      "£1,000.00",
      "7 kg",
      "0 kg",
      "3 kg",
      "£300.00",
      "3 Dec 20262 days",
      "Waste",
    ]);
    const salt = within(table).getByRole("row", { name: /Sea salt/ });
    expect(salt).toHaveTextContent("No expiry");
    expect(salt).toHaveTextContent("Active");
    const footer = within(table).getAllByRole("rowgroup")[2] as HTMLElement;
    expect(footer).toHaveTextContent("Totals (2 purchases)");
    expect(footer).toHaveTextContent("£1,001.00");
    expect(footer).toHaveTextContent("£300.00");
  });

  it("refetches the inventory report for new filters and exports the current view", async () => {
    vi.mocked(downloadBatchReport).mockResolvedValue();
    const { user } = renderApp("/reports/inventory");
    await screen.findByRole("table", { name: "Inventory report" });

    await user.selectOptions(screen.getByLabelText("Status"), "wasted");
    await waitFor(() => {
      expect(fetchBatchReport).toHaveBeenLastCalledWith({
        from: monthStart,
        to: today,
        item: undefined,
        status: "wasted",
      });
    });
    await user.click(screen.getByRole("button", { name: "Last 7 days" }));
    const params = { from: addDays(today, -6), to: today, item: undefined, status: "wasted" };
    await waitFor(() => {
      expect(fetchBatchReport).toHaveBeenLastCalledWith(params);
    });

    await user.click(await screen.findByRole("button", { name: "Export to Excel (CSV)" }));
    await waitFor(() => {
      expect(downloadBatchReport).toHaveBeenCalledWith(params);
    });
  });

  it("shows an empty state and disables export when nothing was purchased", async () => {
    vi.mocked(fetchBatchReport).mockResolvedValue({
      ...batchReport,
      totals: { ...batchReport.totals, purchases: 0, purchase_cost: "0.00", waste_pct: null },
      rows: [],
    });
    renderApp("/reports/inventory");
    expect(await screen.findByText("No purchases in this period")).toBeVisible();
    expect(screen.getByRole("button", { name: "Export to Excel (CSV)" })).toBeDisabled();
  });

  it("renders the wastage report with reasons, items and an accessible daily table", async () => {
    renderApp("/reports/wastage");
    const reasons = await screen.findByRole("table", { name: "Waste by reason" });
    expect(within(reasons).getAllByRole("row")[1]).toHaveTextContent("Spoiled");
    expect(within(reasons).getAllByRole("row")[1]).toHaveTextContent("£2.00");
    expect(screen.getByRole("table", { name: "Most wasted items" })).toHaveTextContent("Tomato");
    expect(screen.getByText("10.0%")).toBeVisible();
    const daily = screen.getByRole("table", { name: "Daily waste cost" });
    expect(daily).toHaveTextContent("1 Dec 2026");
    expect(daily).toHaveTextContent("£3.00");
    expect(screen.getByTestId("daily-waste-chart").children).toHaveLength(1);
  });
});
