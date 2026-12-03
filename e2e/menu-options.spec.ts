import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { randomUUID } from "node:crypto";
import { addDaysIST, todayIST } from "../src/domains/kernel/date-utils";
const db = new PrismaClient();
const phone = `96${String(Date.now()).slice(-8)}`;
const employeePhone = `97${phone.slice(2)}`;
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
  for (const [branchId, name, amount] of [
    [gymId, "First Branch Member", 1000],
    [secondGymId, "Second Branch Member", 2000],
  ] as const) {
    const member = await db.member.create({
      data: {
        id: randomUUID(),
        gymId: branchId,
        name,
        phone: `95${String(amount).padStart(8, "0")}`,
      },
    });
    await db.payment.create({
      data: {
        gymId: branchId,
        memberId: member.id,
        receivedById: userId,
        amount,
        method: "CASH",
        receivedAt: todayIST(),
      },
    });
    if (branchId === gymId) {
      await db.payment.createMany({
        data: Array.from({ length: 25 }, (_, index) => ({
          gymId: branchId,
          memberId: member.id,
          receivedById: userId,
          amount: 100 + index,
          method: "CASH",
          receivedAt: addDaysIST(todayIST(), -1 - index),
        })),
      });
    }
  }
});
test.afterAll(async () => {
  if (accountId) {
    await db.$transaction([
      db.member.deleteMany({ where: { Gym: { accountId } } }),
      db.user.deleteMany({ where: { accountId, contactNumber: employeePhone } }),
      db.account.deleteMany({ where: { id: accountId } }),
    ]);
  }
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
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/gym-context") &&
        response.request().method() === "POST",
    ),
    page.locator("#gym-location-select").selectOption(gymId),
  ]);
  await expect(
    page
      .getByRole("region", { name: "Recent payments" })
      .getByText("First Branch Member", { exact: true })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByText("Second Branch Member", { exact: true }),
  ).toHaveCount(0);
  const report = await page.request.get("/api/dashboard/collections");
  expect(report.ok()).toBeTruthy();
  expect((await report.json()).today).toEqual({ total: 1000, count: 1 });

  await page.getByRole("link", { name: "Record fees", exact: true }).click();
  await expect(page.getByPlaceholder("800 cash renewal Aman")).toBeVisible();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.getByText("Showing 26 to 26 of 26 results")).toBeVisible();
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Attendance QR", exact: true }).click();
  await expect(
    page.getByRole("img", { name: "Gym attendance QR for members to scan" }),
  ).toBeVisible();

  await page.route("**/api/attendance?**", (route) =>
    route.fulfill({ status: 503, json: { error: "Test outage" } }),
  );
  await page.reload();
  await expect(
    page.getByRole("alert").filter({ hasText: "Could not load check-ins." }),
  ).toBeVisible();
  await page.unroute("**/api/attendance?**");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByText("No attendance records yet", { exact: true }),
  ).toBeVisible();

  await page.goto("/dashboard/employees");
  await expect(
    page.getByRole("heading", { name: "Employee management" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Reception staff");
  await page.getByLabel("Contact number", { exact: true }).fill(employeePhone);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Employee Created Successfully" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "I've Saved the Password" }).click();
  await expect(page.getByRole("row", { name: /Reception staff/ })).toBeVisible();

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
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/gym-context") &&
        response.request().method() === "POST",
    ),
    page.locator("#gym-location-select").selectOption(secondGymId),
  ]);
  await expect(classes).toHaveAttribute("aria-checked", "false");
  await expect(
    page.getByRole("link", { name: "Classes", exact: true }),
  ).toHaveCount(0);
  const secondReport = await page.request.get("/api/dashboard/collections");
  expect((await secondReport.json()).today).toEqual({ total: 2000, count: 1 });
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/gym-context") &&
        response.request().method() === "POST",
    ),
    page.locator("#gym-location-select").selectOption(gymId),
  ]);
  await expect(classes).toHaveAttribute("aria-checked", "true");
  const members = page.getByRole("switch", { name: "Members", exact: true });
  await members.click();
  await expect(members).toHaveAttribute("aria-checked", "false");
  const mobileErrors: string[] = [];
  page.on("pageerror", (error) => mobileErrors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await expect(
    page.getByRole("combobox", { name: "Active gym location" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await expect(
    page.getByRole("link", { name: "New member", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator("nav").getByRole("link", { name: "Members", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
  expect(mobileErrors).toEqual([]);
});
