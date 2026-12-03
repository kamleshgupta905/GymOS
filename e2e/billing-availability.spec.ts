import { test, expect } from "@playwright/test";
import { loginAsDashboardUser } from "./helpers/auth";
import { PrismaClient } from "@prisma/client";
import { seedGymosCatalog } from "../prisma/seed-gymos";

test.beforeAll(async () => {
  if (process.env.GYMOS_DISPOSABLE_DB !== "1" || !process.env.DATABASE_URL?.includes("gymos_test")) throw new Error("Disposable gymos_test database required");
  const db = new PrismaClient();
  try { await seedGymosCatalog(db); } finally { await db.$disconnect(); }
});

test("billing pauses offline checkout, recovers, and never falls back on an observer 503", async ({
  page,
}) => {
  test.setTimeout(60000);
  let available = false;
  let manualWrites = 0;
  await page.route("**/api/saas/payment-availability", (route) =>
    route.fulfill({
      json: {
        available,
        state: available ? "READY" : "VERIFICATION_OFFLINE",
        message: available
          ? "UPI payments are available."
          : "Bank payment verification is disconnected.",
      },
    }),
  );
  await page.route("**/api/saas/youpi-orders", (route) => {
    if (route.request().method() === "POST") {
      available = false;
      return route.fulfill({
        status: 503,
        json: {
          code: "PAYMENT_VERIFICATION_OFFLINE",
          error:
            "Bank payment verification is disconnected. No payment was started.",
        },
      });
    }
    return route.fulfill({
      json: { providerStatus: { liveEnabled: true }, orders: [] },
    });
  });
  for (const path of ["subscription", "orders"])
    await page.route(`**/api/saas/${path}`, (route) => {
      if (route.request().method() === "POST") {
        manualWrites++;
        return route.fulfill({
          status: 500,
          json: { error: "Unexpected manual fallback" },
        });
      }
      return route.continue();
    });
  await loginAsDashboardUser(page);
  await page.goto("/dashboard/billing");
  const pay = page
    .getByRole("button", { name: "Select & Pay via UPI", exact: true })
    .first();
  await expect(
    page.getByText("UPI payments are currently paused", { exact: true }),
  ).toBeVisible();
  await expect(pay).toBeDisabled();
  await expect(
    page.getByText("AUTO-VERIFY ACTIVE", { exact: true }),
  ).toHaveCount(0);
  available = true;
  await page.getByRole("button", { name: "Check again", exact: true }).click();
  await expect(pay).toBeEnabled();
  await pay.click();
  await expect(
    page.getByText(
      "Bank payment verification is disconnected. No payment was started.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(pay).toBeDisabled();
  expect(manualWrites).toBe(0);
});
