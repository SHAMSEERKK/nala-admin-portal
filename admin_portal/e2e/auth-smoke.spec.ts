/**
 * End-to-end smoke test against the real stack (Django + PostgreSQL + Vite).
 *
 *   docker compose up -d
 *   docker compose exec backend python manage.py seed_admin
 *   cd admin_portal && npx playwright install chromium   # once
 *   npm run test:e2e
 *
 * Credentials default to the development seed; override with E2E_EMAIL / E2E_PASSWORD.
 */
import { expect, test } from "@playwright/test";

const email = process.env.E2E_EMAIL ?? "nalaadmin@gmail.com";
const password = process.env.E2E_PASSWORD ?? "123";

test("admin can sign in, keep the session on reload, navigate and sign out", async ({ page }) => {
  await page.goto("/orders/all");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "All Orders" })).toBeVisible();
  await expect(page).toHaveURL(/\/orders\/all$/);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "All Orders" })).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Admin navigation" });
  await nav.getByRole("button", { name: "Settings" }).click();
  await nav.getByRole("link", { name: "Integrations" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Integrations" })).toBeVisible();

  await page.getByRole("button", { name: /account menu/i }).click();
  await expect(page.getByRole("menu", { name: "Account" })).toContainText(email);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("wrong password shows a generic error", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("definitely-wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Invalid email or password.");
});
