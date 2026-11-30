import { AxiosError, type AxiosResponse } from "axios";
import { describe, expect, it } from "vitest";

import { ApiError, toApiError } from "@/services/api-error";

function axiosError(status: number, data: unknown) {
  return new AxiosError("x", "ERR", undefined, null, { status, data } as AxiosResponse);
}

describe("toApiError", () => {
  it("keeps domain code, detail, conflicts and alternatives from a 409", () => {
    const err = toApiError(
      axiosError(409, {
        detail: "No table is available.",
        code: "no_availability",
        alternatives: [{ start_at: "2026-12-01T13:00:00Z", end_at: "2026-12-01T14:00:00Z" }],
        conflicts: [],
      }),
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 409,
      code: "no_availability",
      detail: "No table is available.",
    });
    expect(err.alternatives).toHaveLength(1);
  });

  it("flattens DRF field errors on 400", () => {
    const err = toApiError(
      axiosError(400, { max_capacity: ["Ensure this value is greater than or equal to 1."] }),
    );
    expect(err.code).toBe("validation");
    expect(err.fieldErrors.max_capacity).toMatch(/greater than/);
    expect(err.detail).toMatch(/greater than/);
  });

  it("describes network failures and rate limits", () => {
    expect(toApiError(new AxiosError("Network Error", "ERR_NETWORK")).code).toBe("network");
    expect(toApiError(axiosError(429, {})).detail).toMatch(/Too many requests/);
  });

  it("never leaks raw server errors", () => {
    expect(toApiError(axiosError(500, "<html>Traceback…</html>")).detail).toBe(
      "Something went wrong. Please try again.",
    );
  });
});
