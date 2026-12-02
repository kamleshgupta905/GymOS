import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
const db = new PrismaClient();
const fixtureId = randomUUID();
let gymId: string;
let accountId: string;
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
      await db.memberNotification.deleteMany({ where: { gymId } });
      await db.memberIdentity.deleteMany({ where: { gymId } });
      await db.classBooking.deleteMany({ where: { gymId } });
      await db.memberPushDevice.deleteMany({ where: { gymId } });
      await db.member.deleteMany({ where: { gymId } });
      await db.account.deleteMany({ where: { id: accountId } });
    }
    await db.$disconnect();
  });
  test("activates once, signs in, books classes, reads inbox, and revokes sessions", async ({
    page,
    context,
  }) => {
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
      .fill("919876543210");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Hello, Member" }),
    ).toBeVisible();
    await expect(
      page.getByAltText("Your personal attendance QR"),
    ).toBeVisible();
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
