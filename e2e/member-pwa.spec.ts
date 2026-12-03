import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
const db = new PrismaClient();
const fixtureId = randomUUID();
let gymId: string;
let accountId: string;
let ownerId: string;
const ownerPhone = `96${String(Date.now()).slice(-8)}`;
const memberId = `member-e2e-${fixtureId}`;
const activation = randomBytes(32).toString("hex");
const password = "GymOS-local-member-test-2026!";
test.describe("GymOS Member PWA", () => {
  test.beforeAll(async () => {
    if (
      process.env.GYMOS_DISPOSABLE_DB !== "1" ||
      !process.env.DATABASE_URL?.includes("gymos_test")
    )
      throw new Error("Requires disposable gymos_test PostgreSQL");
    const account = await db.account.create({
      data: { name: `e2e-${fixtureId}`, status: "ACTIVE" },
    });
    accountId = account.id;
    const gym = await db.gym.create({
      data: { name: "GymOS E2E Fitness", accountId },
    });
    gymId = gym.id;
    ownerId = (
      await db.user.create({
        data: {
          name: "Member app test owner",
          contactNumber: ownerPhone,
          passwordHash: await hash(password, 10),
          role: "ADMIN",
          mustChangePassword: false,
          accountId,
          AccountMembership: { create: { accountId, role: "OWNER" } },
        },
      })
    ).id;
    await db.member.create({
      data: {
        id: memberId,
        gymId,
        name: "Member E2E",
        phone: "919876543210",
        nextRenewalDate: new Date(Date.now() + 30 * 86400000),
      },
    });
    await db.memberIdentity.create({
      data: {
        memberId,
        gymId,
        tokenHash: createHash("sha256").update(activation).digest("hex"),
        tokenExpires: new Date(Date.now() + 3600000),
      },
    });
    await db.gymClass.create({
      data: {
        gymId,
        name: "Strength fundamentals",
        startsAt: new Date(Date.now() + 86400000),
        endsAt: new Date(Date.now() + 90000000),
        capacity: 1,
      },
    });
    await db.memberNotification.create({
      data: {
        gymId,
        memberId,
        dedupeKey: fixtureId,
        title: "Welcome to your gym",
        body: "Your membership is ready.",
      },
    });
  });
  test.afterAll(async () => {
    if (gymId) {
      await db.attendance.deleteMany({ where: { gymId } });
      await db.auditLog.deleteMany({ where: { gymId } });
      await db.memberNotification.deleteMany({ where: { gymId } });
      await db.memberIdentity.deleteMany({ where: { gymId } });
      await db.classBooking.deleteMany({ where: { gymId } });
      await db.memberPushDevice.deleteMany({ where: { gymId } });
      await db.member.deleteMany({ where: { gymId } });
      await db.account.deleteMany({ where: { id: accountId } });
      await db.user.deleteMany({ where: { id: ownerId } });
    }
    await db.$disconnect();
  });
  test("activates once, signs in, books classes, reads inbox, and revokes sessions", async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(90000);
    await page.goto(`/member#activate=${activation}`);
    await expect(
      page.getByRole("heading", { name: "Set your password" }),
    ).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Activate account" }).click();
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    const replay = await context.request.post("/api/member/activate", {
      data: { token: activation, password },
    });
    expect(replay.status()).toBe(400);
    await page.getByLabel("Gym ID", { exact: true }).fill(gymId);
    await page
      .getByLabel("Registered phone", { exact: true })
      .fill("9876543210");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Hello, Member" }),
    ).toBeVisible();
    await expect(
      page.getByAltText("Your personal attendance QR"),
    ).toBeVisible();
    const ownerContext = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      ignoreHTTPSErrors: !!process.env.CI,
    });
    const ownerPage = await ownerContext.newPage();
    await ownerPage.goto("/login");
    await ownerPage.locator("#contactNumber").fill(ownerPhone);
    await ownerPage.locator("#password").fill(password);
    await ownerPage.getByRole("button", { name: /^sign in$/i }).click();
    await ownerPage.waitForURL(/\/dashboard/, { timeout: 45000 });
    await ownerPage.goto("/dashboard/attendance");
    await expect(
      ownerPage.getByAltText("Gym attendance QR for members to scan"),
    ).toBeVisible();
    const gymQrResponse = await ownerContext.request.get(
      "/api/attendance/gym-qr",
    );
    expect(gymQrResponse.ok()).toBe(true);
    const gymQr = await gymQrResponse.json();
    const requestPromise = page.waitForRequest(
      (request) =>
        request.url().endsWith("/api/member/attendance") &&
        request.method() === "POST",
    );
    await page
      .locator('input[type="file"]')
      .setInputFiles({
        name: "gym-qr.png",
        mimeType: "image/png",
        buffer: Buffer.from(gymQr.qrImage.split(",")[1], "base64"),
      });
    await expect(
      page.getByText("Checked in successfully", { exact: true }),
    ).toBeVisible();
    const attendanceRequest = (await requestPromise).postDataJSON();
    const replayCheckIn = await context.request.post("/api/member/attendance", {
      data: attendanceRequest,
    });
    expect(replayCheckIn.ok()).toBe(true);
    expect(await db.attendance.count({ where: { gymId, memberId } })).toBe(1);
    await expect(
      ownerPage.getByText("Member E2E", { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    const overrideIdentity = await context.request.post(
      "/api/member/attendance",
      { data: { ...attendanceRequest, memberId: "another-member" } },
    );
    expect(overrideIdentity.ok()).toBe(false);
    await page.getByRole("button", { name: "Check out", exact: true }).click();
    await page
      .locator('input[type="file"]')
      .setInputFiles({
        name: "gym-qr.png",
        mimeType: "image/png",
        buffer: Buffer.from(gymQr.qrImage.split(",")[1], "base64"),
      });
    await expect(
      page.getByText("Checked out successfully", { exact: true }),
    ).toBeVisible();
    expect(
      (await db.attendance.findFirstOrThrow({ where: { gymId, memberId } }))
        .checkOut,
    ).not.toBeNull();
    await ownerContext.close();

    expect((await context.request.get("/api/members")).status()).toBe(401);
    const profile = await context.request.get(
      `/api/member/profile?gymId=${randomUUID()}&memberId=other`,
    );
    expect(profile.status()).toBe(200);
    expect((await profile.json()).id).toBe(memberId);
    expect(profile.headers()["cache-control"]).toContain("no-store");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/member.webmanifest",
    );
    await page.getByRole("link", { name: "Browse and book classes" }).click();
    await page.getByRole("button", { name: "Book class", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Cancel booking" }),
    ).toBeVisible();
    await expect
      .poll(async () =>
        db.classBooking.count({
          where: { gymId, memberId, status: "CONFIRMED" },
        }),
      )
      .toBe(1);
    await page.getByRole("button", { name: "Cancel booking" }).click();
    await expect(
      page.getByRole("button", { name: "Book class", exact: true }),
    ).toBeVisible();
    await page.goto("/member");
    await page.getByRole("button", { name: "Inbox", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Welcome to your gym" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Mark read" }).click();
    await expect(
      page.getByRole("button", { name: "Mark read" }),
    ).not.toBeVisible();
    const cookies = await context.cookies();
    const session = cookies.find((c) => c.name === "gymos_member")!;
    expect(session.httpOnly).toBe(true);
    expect(session.secure).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Sign out on all devices" }).click();
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await context.addCookies([{ ...session, url: undefined }]);
    expect((await context.request.get("/api/member/profile")).status()).toBe(
      401,
    );
  });
});
