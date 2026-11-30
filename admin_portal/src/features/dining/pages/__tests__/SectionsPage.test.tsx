import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type * as DiningApi from "@/features/dining/api/diningApi";
import {
  archiveSection,
  createSection,
  fetchSections,
  updateSection,
} from "@/features/dining/api/diningApi";
import { apiError, indoor } from "@/features/dining/pages/__tests__/test-utils";
import { activeBranchStore } from "@/services/branch-store";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, restoreSession: vi.fn(), logout: vi.fn(), login: vi.fn() };
});
vi.mock("@/features/dining/api/diningApi", async (importOriginal) => ({
  ...(await importOriginal<typeof DiningApi>()),
  fetchSections: vi.fn(),
  createSection: vi.fn(),
  updateSection: vi.fn(),
  archiveSection: vi.fn(),
}));

const outdoor = {
  ...indoor,
  id: "sec-out",
  name: "Outdoor",
  description: "",
  display_order: 1,
  table_count: 0,
  is_active: false,
};

describe("SectionsPage", () => {
  beforeEach(() => {
    vi.mocked(authApi.restoreSession).mockResolvedValue(testAdmin);
    vi.mocked(fetchSections).mockResolvedValue([outdoor, indoor]);
  });
  afterEach(() => {
    vi.clearAllMocks();
    activeBranchStore.clear();
  });

  it("lists seating areas in display order with table counts and status", async () => {
    renderApp("/tables/seating-areas");

    expect(await screen.findByRole("heading", { level: 1, name: "Seating Areas" })).toBeVisible();
    const table = await screen.findByRole("table", { name: "Seating areas" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Indoor");
    expect(rows[0]).toHaveTextContent("Main dining room");
    expect(rows[0]).toHaveTextContent("6");
    expect(rows[0]).toHaveTextContent("Active");
    expect(rows[1]).toHaveTextContent("Outdoor");
    expect(rows[1]).toHaveTextContent("Inactive");
  });

  it("shows an empty state", async () => {
    vi.mocked(fetchSections).mockResolvedValue([]);
    renderApp("/tables/seating-areas");
    expect(await screen.findByText("No seating areas yet")).toBeVisible();
  });

  it("validates and creates a seating area", async () => {
    vi.mocked(createSection).mockResolvedValue({ ...indoor, id: "new", name: "Rooftop" });
    const { user } = renderApp("/tables/seating-areas");
    await screen.findByRole("table", { name: "Seating areas" });

    await user.click(screen.getByRole("button", { name: "Add seating area" }));
    const dialog = await screen.findByRole("dialog", { name: "Add seating area" });
    await user.click(within(dialog).getByRole("button", { name: "Add seating area" }));
    expect(within(dialog).getByText("Enter a name for the seating area.")).toBeVisible();
    expect(createSection).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Name"), "Rooftop");
    await user.type(within(dialog).getByLabelText("Description"), "Open air");
    await user.click(within(dialog).getByRole("button", { name: "Add seating area" }));

    await waitFor(() => {
      expect(createSection).toHaveBeenCalledWith({
        name: "Rooftop",
        description: "Open air",
        display_order: 2,
        is_active: true,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("shows server field errors and keeps the dialog open", async () => {
    vi.mocked(updateSection).mockRejectedValue(
      apiError(400, { name: ["A seating area with this name already exists."] }),
    );
    const { user } = renderApp("/tables/seating-areas");
    await user.click(await screen.findByRole("button", { name: "Edit Indoor" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Indoor" });
    await user.click(within(dialog).getByRole("switch", { name: "Active" }));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(
      await within(dialog).findByText("A seating area with this name already exists."),
    ).toBeVisible();
    expect(updateSection).toHaveBeenCalledWith("sec-indoor", {
      name: "Indoor",
      description: "Main dining room",
      display_order: 0,
      is_active: false,
    });
  });

  it("explains why an area in use can't be archived", async () => {
    vi.mocked(archiveSection).mockRejectedValue(
      apiError(409, {
        detail: "Move or archive the tables in this seating area first.",
        code: "section_in_use",
      }),
    );
    const { user } = renderApp("/tables/seating-areas");
    await user.click(await screen.findByRole("button", { name: "Archive Indoor" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive Indoor?" });
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));

    expect(
      await within(dialog).findByText("Move or archive the tables in this seating area first."),
    ).toBeVisible();
    expect(archiveSection).toHaveBeenCalledWith("sec-indoor");
  });
});
