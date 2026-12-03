import { test, expect } from "@playwright/test";
import { E2E_NAME, loginAsDashboardUser } from "./helpers/auth";

test.describe("Dashboard smoke", () => {
  test.describe.configure({ mode: "serial", timeout: 60_000 });

  test.beforeEach(async ({ page }) => {
    await loginAsDashboardUser(page);
  });

  test("lands on dashboard after login", async ({ page }) => {
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(
      page.getByRole("heading", {
        name: `Welcome back, ${E2E_NAME.split(" ")[0]}`,
        level: 1,
      }),
    ).toBeVisible();
  });

  test("shows GymOS branding and admin header", async ({ page }) => {
    await expect(page.getByText(/gymos/i).first()).toBeVisible();
    await expect(
      page.getByRole("heading", { name: E2E_NAME, exact: true, level: 2 }),
    ).toBeVisible();
    await expect(
      page
        .getByText("Administrator", { exact: true })
        .filter({ visible: true }),
    ).toBeVisible();
  });

  test("shows core navigation links", async ({ page }) => {
    await expect(
      page.getByRole("link", { name: /^dashboard$/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^members(?:\s|$)/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^payments(?:\s|$)/i }),
    ).toBeVisible();
  });

  test("navigates to members and payments", async ({ page }) => {
    await page.getByRole("link", { name: /^members(?:\s|$)/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/members/);

    await page.getByRole("link", { name: /^payments(?:\s|$)/i }).click();
    await expect(page).toHaveURL(/\/dashboard\/payments/);
  });
});
