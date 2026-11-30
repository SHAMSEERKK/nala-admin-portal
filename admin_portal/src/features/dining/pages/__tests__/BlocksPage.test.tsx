import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import {
  cancelBlock,
  createBlock,
  fetchBlocks,
  fetchTables,
} from "@/features/dining/api/diningApi";
import type { Block } from "@/features/dining/types";
import { apiError, conflict, paginated, table } from "@/features/dining/pages/__tests__/test-utils";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

// Navigating loads the lazy Reservations route, which can be slow under parallel test load.
const ROUTE_TIMEOUT = { timeout: 5000 };

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchBlocks: vi.fn(),
  fetchTables: vi.fn(),
  createBlock: vi.fn(),
  cancelBlock: vi.fn(),
}));

const future: Block = {
  id: "b1",
  table: { id: "t1", code: "T1" },
  starts_at: "2099-01-05T10:00:00Z",
  ends_at: "2099-01-05T14:00:00Z",
  reason: "maintenance",
  notes: "Chair repair",
  created_by: "Nala Admin",
  created_at: "2026-11-28T09:00:00Z",
  cancelled_at: null,
  is_active: true,
};
const cancelled: Block = {
  ...future,
  id: "b2",
  table: { id: "t2", code: "T2" },
  reason: "private_event",
  notes: "",
  cancelled_at: "2026-11-28T10:00:00Z",
  is_active: false,
};

describe("BlocksPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchBlocks).mockResolvedValue(paginated([future]));
    vi.mocked(fetchTables).mockResolvedValue(paginated([table({ id: "t1", code: "T1" })]));
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("lists active blocks in branch time and switches to all blocks", async () => {
    const { user } = renderApp("/tables/blocks");
    const list = await screen.findByRole("table", { name: "Table blocks" });
    const row = within(list).getAllByRole("row")[1] as HTMLElement;
    expect(row).toHaveTextContent("T1");
    expect(row).toHaveTextContent("10:00");
    expect(row).toHaveTextContent("14:00");
    expect(row).toHaveTextContent("Maintenance");
    expect(row).toHaveTextContent("Chair repair");
    expect(row).toHaveTextContent("Nala Admin");
    expect(row).toHaveTextContent("Scheduled");
    expect(fetchBlocks).toHaveBeenCalledWith({ page: 1, active: true });

    vi.mocked(fetchBlocks).mockResolvedValue(paginated([future, cancelled]));
    await user.click(screen.getByRole("tab", { name: "All" }));
    expect(await screen.findByText("Cancelled")).toBeVisible();
    expect(fetchBlocks).toHaveBeenLastCalledWith({ page: 1 });
    expect(screen.queryByRole("button", { name: "Unblock T2" })).not.toBeInTheDocument();
  });

  it("creates a block converting branch-local times to UTC", async () => {
    vi.mocked(createBlock).mockResolvedValue(future);
    const { user } = renderApp("/tables/blocks");
    await screen.findByRole("table", { name: "Table blocks" });
    await user.click(screen.getByRole("button", { name: "Block a table" }));
    const dialog = await screen.findByRole("dialog", { name: "Block a table" });
    expect(within(dialog).getByText(/never cancelled automatically/)).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Block table" }));
    expect(within(dialog).getByText("Choose a table.")).toBeVisible();

    await waitFor(() => {
      expect(within(dialog).getByLabelText("Table")).toBeEnabled();
    });
    await user.selectOptions(within(dialog).getByLabelText("Table"), "t1");
    await user.clear(within(dialog).getByLabelText("Start date"));
    await user.type(within(dialog).getByLabelText("Start date"), "2026-12-01");
    await user.clear(within(dialog).getByLabelText("Start time"));
    await user.type(within(dialog).getByLabelText("Start time"), "10:00");
    await user.clear(within(dialog).getByLabelText("End date"));
    await user.type(within(dialog).getByLabelText("End date"), "2026-12-01");
    await user.clear(within(dialog).getByLabelText("End time"));
    await user.type(within(dialog).getByLabelText("End time"), "12:30");
    await user.selectOptions(within(dialog).getByLabelText("Reason"), "private_event");
    await user.type(within(dialog).getByLabelText("Notes"), "Birthday");
    await user.click(within(dialog).getByRole("button", { name: "Block table" }));

    await waitFor(() => {
      expect(createBlock).toHaveBeenCalledWith({
        table: "t1",
        starts_at: "2026-12-01T10:00:00.000Z",
        ends_at: "2026-12-01T12:30:00.000Z",
        reason: "private_event",
        notes: "Birthday",
      });
    });
  });

  it("rejects an end before the start", async () => {
    const { user } = renderApp("/tables/blocks");
    await user.click(await screen.findByRole("button", { name: "Block a table" }));
    const dialog = await screen.findByRole("dialog", { name: "Block a table" });
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Table")).toBeEnabled();
    });
    await user.selectOptions(within(dialog).getByLabelText("Table"), "t1");
    await user.clear(within(dialog).getByLabelText("End time"));
    await user.type(within(dialog).getByLabelText("End time"), "00:00");
    await user.clear(within(dialog).getByLabelText("End date"));
    await user.type(within(dialog).getByLabelText("End date"), "2026-01-01");
    await user.click(within(dialog).getByRole("button", { name: "Block table" }));
    expect(within(dialog).getByText("The end must be after the start.")).toBeVisible();
    expect(createBlock).not.toHaveBeenCalled();
  });

  it("shows conflicting reservations and links to them on 409", async () => {
    vi.mocked(createBlock).mockRejectedValue(
      apiError(409, {
        detail:
          "T1 has reservations during this period. Reassign or cancel them first; customer reservations are never cancelled automatically.",
        code: "block_conflicts",
        conflicts: [conflict],
      }),
    );
    const { user, router } = renderApp("/tables/blocks");
    await user.click(await screen.findByRole("button", { name: "Block a table" }));
    const dialog = await screen.findByRole("dialog", { name: "Block a table" });
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Table")).toBeEnabled();
    });
    await user.selectOptions(within(dialog).getByLabelText("Table"), "t1");
    await user.click(within(dialog).getByRole("button", { name: "Block table" }));

    expect(await within(dialog).findByText("NR-1001")).toBeVisible();
    expect(within(dialog).getByText(/T1 has reservations during this period/)).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Block a table" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/reservations/all");
    }, ROUTE_TIMEOUT);
    expect(router.state.location.search).toBe("?open=res-1");
  });

  it("unblocks a table after confirmation", async () => {
    vi.mocked(cancelBlock).mockResolvedValue({ ...future, cancelled_at: "2026-11-29T10:00:00Z" });
    const { user } = renderApp("/tables/blocks");
    await user.click(await screen.findByRole("button", { name: "Unblock T1" }));
    const dialog = await screen.findByRole("dialog", { name: "Unblock T1?" });
    await user.click(within(dialog).getByRole("button", { name: "Unblock" }));
    await waitFor(() => {
      expect(cancelBlock).toHaveBeenCalledWith("b1");
    });
  });
});
