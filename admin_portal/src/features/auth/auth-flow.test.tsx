import { screen, waitFor, within } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as authApi from "@/features/auth/api/authApi";
import type { AdminUser } from "@/features/auth/types";
import { renderApp, testAdmin } from "@/test/renderApp";

vi.mock("@/features/auth/api/authApi", async (importOriginal) => {
  const actual = await importOriginal<typeof authApi>();
  return { ...actual, login: vi.fn(), logout: vi.fn(), restoreSession: vi.fn() };
});

const login = vi.mocked(authApi.login);
const logout = vi.mocked(authApi.logout);
const restoreSession = vi.mocked(authApi.restoreSession);

function httpError(status: number): AxiosError {
  return new AxiosError("error", "ERR_BAD_REQUEST", undefined, null, {
    status,
    data: {},
  } as AxiosResponse);
}

async function fillAndSubmit(
  user: ReturnType<typeof renderApp>["user"],
  email = "nalaadmin@gmail.com",
  password = "123",
) {
  if (email) await user.type(screen.getByLabelText("Email address"), email);
  if (password) await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("authentication flow", () => {
  beforeEach(() => {
    restoreSession.mockResolvedValue(null);
    logout.mockResolvedValue();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("redirects unauthenticated visitors from protected pages to the login page", async () => {
    renderApp("/orders/all");

    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Admin navigation" })).not.toBeInTheDocument();
  });

  it("shows a loading state while the session is being restored", () => {
    restoreSession.mockReturnValue(new Promise<AdminUser | null>(() => undefined));

    renderApp("/");

    expect(screen.getByRole("status")).toHaveTextContent("Checking your session…");
    expect(screen.queryByRole("heading", { name: /good/i })).not.toBeInTheDocument();
  });

  it("renders the login form with accessible fields", async () => {
    renderApp("/login");

    expect(await screen.findByLabelText("Email address")).toHaveAttribute(
      "autocomplete",
      "username",
    );
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("validates required fields before calling the API", async () => {
    const { user } = renderApp("/login");
    await screen.findByLabelText("Email address");

    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Enter your email address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(screen.getByLabelText("Email address")).toHaveAttribute("aria-invalid", "true");
    expect(login).not.toHaveBeenCalled();
  });

  it("validates the email format", async () => {
    const { user } = renderApp("/login");
    await screen.findByLabelText("Email address");

    await fillAndSubmit(user, "not-an-email", "123");

    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it("toggles password visibility", async () => {
    const { user } = renderApp("/login");
    const password = await screen.findByLabelText("Password");

    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password).toHaveAttribute("type", "password");
  });

  it("submits credentials, shows a loading state, then opens the dashboard", async () => {
    let resolveLogin: (user: AdminUser) => void = () => undefined;
    login.mockReturnValue(
      new Promise<AdminUser>((resolve) => {
        resolveLogin = resolve;
      }),
    );
    const { user } = renderApp("/login");
    await screen.findByLabelText("Email address");

    await fillAndSubmit(user, "nalaadmin@gmail.com", "123");

    expect(login).toHaveBeenCalledWith({ email: "nalaadmin@gmail.com", password: "123" });
    const busy = screen.getByRole("button", { name: /signing in/i });
    expect(busy).toBeDisabled();

    resolveLogin(testAdmin);

    expect(await screen.findByRole("heading", { name: /, Nala$/ })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Admin navigation" })).toBeInTheDocument();
  });

  it("returns to the originally requested page after signing in", async () => {
    login.mockResolvedValue(testAdmin);
    const { user, router } = renderApp("/menu/products");
    await screen.findByLabelText("Email address");

    await fillAndSubmit(user);

    expect(await screen.findByRole("heading", { name: "Products" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/menu/products");
  });

  it.each([
    [401, "Invalid email or password."],
    [429, "Too many sign-in attempts. Please wait a minute and try again."],
  ])("shows a clear message when the API answers %i", async (status, message) => {
    login.mockRejectedValue(httpError(status));
    const { user } = renderApp("/login");
    await screen.findByLabelText("Email address");

    await fillAndSubmit(user, "nalaadmin@gmail.com", "wrong");

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("restores a valid session on reload without showing the login page", async () => {
    restoreSession.mockResolvedValue(testAdmin);

    renderApp("/");

    expect(await screen.findByRole("heading", { name: /, Nala$/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Welcome back" })).not.toBeInTheDocument();
  });

  it("keeps signed-in users away from the login page", async () => {
    restoreSession.mockResolvedValue(testAdmin);
    const { router } = renderApp("/login");

    await screen.findByRole("heading", { name: /, Nala$/ });
    expect(router.state.location.pathname).toBe("/");
  });

  it("signs out from the profile menu and clears the session", async () => {
    restoreSession.mockResolvedValue(testAdmin);
    const { user, router } = renderApp("/");
    await screen.findByRole("heading", { name: /, Nala$/ });

    await user.click(screen.getByRole("button", { name: /account menu/i }));
    const menu = screen.getByRole("menu", { name: "Account" });
    expect(within(menu).getByText("nalaadmin@gmail.com")).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Sign out" }));

    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(logout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/login");
    });
  });

  it("shows a retryable error when the server cannot be reached", async () => {
    restoreSession.mockRejectedValueOnce(new AxiosError("Network Error", "ERR_NETWORK"));
    const { user } = renderApp("/");

    expect(await screen.findByText("We couldn't verify your session")).toBeInTheDocument();

    restoreSession.mockResolvedValue(testAdmin);
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: /, Nala$/ })).toBeInTheDocument();
  });
});
