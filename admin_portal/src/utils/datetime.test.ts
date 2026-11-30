import { describe, expect, it } from "vitest";

import { addDays, formatTime, localDate, localTime, zonedToIso } from "@/utils/datetime";

describe("branch time zone helpers", () => {
  it("converts London wall-clock time in winter (UTC+0)", () => {
    expect(zonedToIso("2026-12-01", "19:30", "Europe/London")).toBe("2026-12-01T19:30:00.000Z");
  });

  it("converts London wall-clock time in summer (UTC+1)", () => {
    expect(zonedToIso("2026-07-01", "19:30", "Europe/London")).toBe("2026-07-01T18:30:00.000Z");
  });

  it("handles the DST change day correctly", () => {
    // 29 March 2026: clocks go forward at 01:00 UTC.
    expect(zonedToIso("2026-03-29", "12:00", "Europe/London")).toBe("2026-03-29T11:00:00.000Z");
  });

  it("uses the branch zone, not the browser zone", () => {
    expect(zonedToIso("2026-12-01", "09:00", "Asia/Kolkata")).toBe("2026-12-01T03:30:00.000Z");
    expect(localTime("2026-12-01T03:30:00Z", "Asia/Kolkata")).toBe("09:00");
  });

  it("round-trips local date and time", () => {
    const iso = zonedToIso("2026-07-15", "23:45", "Europe/London");
    expect(localDate(iso, "Europe/London")).toBe("2026-07-15");
    expect(localTime(iso, "Europe/London")).toBe("23:45");
    expect(formatTime(iso, "Europe/London")).toBe("23:45");
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
