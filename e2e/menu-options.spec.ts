import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { randomUUID } from "node:crypto";
const db = new PrismaClient();
const phone = `96${String(Date.now()).slice(-8)}`;
const password = "GymOS-menu-local-browser-2026!";
let accountId: string;
let userId: string;
let gymId: string;
let secondGymId: string;
test.beforeAll(async () => {
  if (
    process.env.GYMOS_DISPOSABLE_DB !== "1" ||
    !process.env.DATABASE_URL?.includes("gymos_test")
  )
    throw new Error("Disposable gymos_test database required");
  const started = new Date();
  accountId = (
    await db.account.create({
      data: {
        name: `menu-e2e-${randomUUID()}`,
        status: "TRIAL",
        trialStartedAt: started,
        trialExpiresAt: new Date(started.getTime() + 48 * 3600000),
      },
    })
  ).id;
  gymId = (await db.gym.create({ data: { name: "Menu Test Gym", accountId } }))
    .id;
  secondGymId = (
    await db.gym.create({ data: { name: "Menu Second Gym", accountId } })
  ).id;
  userId = (
    await db.user.create({
      data: {
        name: "Menu Owner",
        contactNumber: phone,
        passwordHash: await hash(password, 10),
        accountId,
        role: "ADMIN",
        mustChangePassword: false,
        AccountMembership: {
          create: { accountId, role: "OWNER", isActive: true },
        },
      },
    })
  ).id;
});
test.afterAll(async () => {
  if (accountId) await db.account.deleteMany({ where: { id: accountId } });
  if (userId) await db.user.deleteMany({ where: { id: userId } });
  await db.$disconnect();
});
test("gym menu toggles persist, stay isolated by branch and hide mobile shortcuts", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto("/login");
  await page.locator("#contactNumber").fill(phone);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 45000 });
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/gym-context") && response.request().method() === "POST"), page.locator("#gym-location-select").selectOption(gymId)]);
  await page.goto("/dashboard/settings?tab=features");
  const classes = page.getByRole("switch", { name: "Classes", exact: true });
  await expect(classes).toHaveAttribute("aria-checked", "false");
  await classes.click();
  await expect(classes).toHaveAttribute("aria-checked", "true");
  await expect(
    page.getByRole("link", { name: "Classes", exact: true }),
  ).toHaveCount(1);
  await page.reload();
  await expect(classes).toHaveAttribute("aria-checked", "true");
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/gym-context") && response.request().method() === "POST"), page.locator("#gym-location-select").selectOption(secondGymId)]);
  await expect(classes).toHaveAttribute("aria-checked", "false");
  await expect(
    page.getByRole("link", { name: "Classes", exact: true }),
  ).toHaveCount(0);
  await Promise.all([page.waitForResponse(response => response.url().endsWith("/api/gym-context") && response.request().method() === "POST"), page.locator("#gym-location-select").selectOption(gymId)]);
  await expect(classes).toHaveAttribute("aria-checked", "true");
  const members = page.getByRole("switch", { name: "Members", exact: true });
  await members.click();
  await expect(members).toHaveAttribute("aria-checked", "false");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await expect(
    page.getByRole("link", { name: "New member", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator("nav").getByRole("link", { name: "Members", exact: true }),
  ).toHaveCount(0);
});
