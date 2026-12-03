import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { randomUUID } from "node:crypto";
const db = new PrismaClient();
const fixture = randomUUID();
const password = "GymOS-local-whatsapp-test-2026!";
const phone = `97${String(Date.now()).slice(-8)}`;
let accountId: string;
let gymId: string;
let userId: string;
let planId: string;
test.describe("Trial and paid WhatsApp connection", () => {
  test.beforeAll(async () => {
    if (
      process.env.GYMOS_DISPOSABLE_DB !== "1" ||
      !process.env.DATABASE_URL?.includes("gymos_test")
    )
      throw new Error("Disposable database required");
    const account = await db.account.create({
      data: { name: `e2e-whatsapp-${fixture}`, status: "ACTIVE" },
    });
    accountId = account.id;
    gymId = (
      await db.gym.create({ data: { name: "WhatsApp E2E Gym", accountId } })
    ).id;
    userId = (
      await db.user.create({
        data: {
          name: "WhatsApp E2E Owner",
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
    await db.workerHeartbeat.create({
      data: { id: fixture, version: "e2e-fixture-no-socket" },
    });
  });
  test.afterAll(async () => {
    const senders = await db.whatsAppSender.findMany({
      where: { accountId },
      select: { id: true },
    });
    await db.whatsAppConnection.deleteMany({ where: { gymId } });
    await db.whatsAppSender.deleteMany({
      where: { id: { in: senders.map((s) => s.id) } },
    });
    await db.auditLog.deleteMany({ where: { gymId } });
    await db.workerHeartbeat.deleteMany({ where: { id: fixture } });
    await db.account.deleteMany({ where: { id: accountId } });
    await db.user.deleteMany({ where: { id: userId } });
    if (planId) await db.saasPlan.deleteMany({ where: { id: planId } });
    await db.$disconnect();
  });
  test("blocks expired access, permits the free trial, accepts owner risk, and never returns credentials", async ({
    page,
    context,
  }) => {
    await page.goto("/login");
    await page.locator("#contactNumber").fill(phone);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 45000 });
    await page.goto("/dashboard/communications");
    await expect(
      page.getByRole("heading", { name: "Activate a trial or paid plan" }),
    ).toBeVisible();
    const blocked = await context.request.post("/api/communications/whatsapp", {
      data: { action: "connect-qr", acceptRisk: true },
    });
    expect(blocked.status()).toBe(402);
    expect(await db.whatsAppSender.count({ where: { accountId } })).toBe(0);
    const trialStartedAt = new Date();
    await db.account.update({
      where: { id: accountId },
      data: {
        status: "TRIAL",
        trialStartedAt,
        trialExpiresAt: new Date(trialStartedAt.getTime() + 48 * 3600000),
      },
    });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Connect / refresh QR" }),
    ).toBeEnabled();
    const missingRisk = await context.request.post(
      "/api/communications/whatsapp",
      { data: { action: "connect-qr", acceptRisk: false } },
    );
    expect(missingRisk.ok()).toBe(false);
    await page.getByRole("checkbox", { name: /I own this number/ }).check();
    await page.getByRole("button", { name: "Connect / refresh QR" }).click();
    await expect(page.getByRole("status")).toContainText(
      "Connection requested",
    );
    const sender = await db.whatsAppSender.findFirstOrThrow({
      where: { accountId },
    });
    expect(sender.provider).toBe("LINKED_DEVICE");
    expect(sender.riskAcceptedBy).toBe(userId);
    const response = await context.request.get("/api/communications/whatsapp");
    const state = await response.json();
    expect(state.accessAvailable).toBe(true);
    expect(state.connection.Sender.connectionStatus).toBe("CONNECTING");
    expect(JSON.stringify(state)).not.toMatch(
      /encryptedSession|encryptedQr|encryptedToken|sessionOwner/,
    );
    expect(state.qrImage).toBeNull(); // No worker/WhatsApp socket is simulated by this fixture.
    const foreign = await context.request.get(
      `/api/communications/whatsapp?gymId=${randomUUID()}`,
    );
    expect(foreign.status()).toBe(403);
    const expiredStartedAt = new Date(Date.now() - 72 * 3600000);
    await db.account.update({
      where: { id: accountId },
      data: {
        trialStartedAt: expiredStartedAt,
        trialExpiresAt: new Date(expiredStartedAt.getTime() + 48 * 3600000),
      },
    });
    await db.saasSubscription.updateMany({
      where: { accountId },
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    const expiredQueue = await context.request.post(
      "/api/communications/whatsapp",
      {
        data: {
          action: "queue",
          memberId: "unused",
          message: "Test",
          parameters: [],
          idempotencyKey: fixture,
          expiresAt: new Date(Date.now() + 60000).toISOString(),
        },
      },
    );
    expect(expiredQueue.status()).toBe(402);
    const plan = await db.saasPlan.create({
      data: { slug: `e2e-${fixture}`, name: "E2E paid plan", priceInr: 999 },
    });
    planId = plan.id;
    await db.account.update({
      where: { id: accountId },
      data: { status: "ACTIVE" },
    });
    await db.saasSubscription.create({
      data: {
        accountId,
        planId,
        status: "ACTIVE",
        currentPeriodStart: new Date(Date.now() - 60000),
        currentPeriodEnd: new Date(Date.now() + 86400000),
      },
    });
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Connect / refresh QR" }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("disconnected");
    expect(
      (await db.whatsAppSender.findUniqueOrThrow({ where: { id: sender.id } }))
        .enabled,
    ).toBe(false);
  });
});
