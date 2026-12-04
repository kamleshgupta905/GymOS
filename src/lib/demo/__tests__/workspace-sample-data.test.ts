import {
  clearWorkspaceSampleDataIfActive,
  ensureWorkspaceSampleDataIfEmpty,
  parseSampleManifest,
  SAMPLE_MANIFEST_KEY,
} from "@/lib/demo/workspace-sample-data";
import type { PrismaClient } from "@prisma/client";

describe("workspace sample data lifecycle", () => {
  beforeEach(() => { jest.replaceProperty(process, "env", { ...process.env, ENABLE_PUBLIC_DEMO: "true" }); });
  afterEach(() => jest.restoreAllMocks());
  it("never seeds production even when a demo flag is enabled", async () => {
    jest.replaceProperty(process, "env", { ...process.env, NODE_ENV: "production", ENABLE_PUBLIC_DEMO: "true", ALLOW_DEMO_ACCOUNT_AUTO_LINK: "true" });
    const db = { setting: { findUnique: jest.fn().mockResolvedValue(null) }, $transaction: jest.fn() } as unknown as PrismaClient;
    expect(await ensureWorkspaceSampleDataIfEmpty("gym", "user", db)).toBe(false);
    expect(db.setting.findUnique).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    // Clearing previously seeded sample data remains allowed safely when manifest is checked
    expect(await clearWorkspaceSampleDataIfActive("gym", { prismaClient: db })).toBe(false);
  });

  it("parses and normalizes manifests defensively", () => {
    expect(parseSampleManifest(null)).toBeNull();
    expect(parseSampleManifest("not-json")).toBeNull();
    const parsed = parseSampleManifest(
      JSON.stringify({
        active: true,
        seededAt: "2026-11-27T10:00:00.000Z",
        ids: { memberIds: ["smp_1"], expenseIds: ["exp_1"] },
      }),
    );
    expect(parsed).toMatchObject({
      active: true,
      version: 1,
      ids: {
        memberIds: ["smp_1"],
        expenseIds: ["exp_1"],
        starterPlanIds: [],
      },
    });
  });

  it("skips seeding when real operational records already exist", async () => {
    const createSetting = jest.fn().mockResolvedValue({});
    const mockPrisma = {
      setting: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: createSetting,
      },
      member: { count: jest.fn().mockResolvedValue(3) },
      payment: { count: jest.fn().mockResolvedValue(0) },
      lead: { count: jest.fn().mockResolvedValue(0) },
      expense: { count: jest.fn().mockResolvedValue(0) },
      salary: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn(),
    } as unknown as PrismaClient;

    const seeded = await ensureWorkspaceSampleDataIfEmpty(
      "00000000-0000-4000-8000-000000000001",
      "user-1",
      mockPrisma,
    );

    expect(seeded).toBe(false);
    expect(createSetting).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          key: SAMPLE_MANIFEST_KEY,
        }),
      }),
    );
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("clears tracked sample records in FK-safe order when first real record is entered", async () => {
    const calls: string[] = [];
    const del = (label: string) =>
      jest.fn().mockImplementation(() => {
        calls.push(label);
        return Promise.resolve({ count: 1 });
      });

    const manifest = {
      active: true,
      version: 1,
      seededAt: "2026-11-27T10:00:00.000Z",
      clearedAt: null,
      ids: {
        memberIds: ["smp_1", "smp_2"],
        membershipIds: ["mship_1"],
        paymentIds: ["pay_1"],
        billIds: ["bill_1"],
        invoiceTransactionIds: ["itx_1"],
        leadIds: ["lead_1"],
        leadFollowUpIds: ["lfu_1"],
        attendanceIds: ["att_1"],
        expenseIds: ["exp_1"],
        salaryIds: ["sal_1"],
        productIds: ["prod_1"],
        orderLineIds: ["ol_1"],
        supplementInvoiceIds: [],
        workoutIds: ["wk_1"],
        starterPlanIds: ["plan_1"],
      },
    };

    const settingUpdate = jest.fn().mockResolvedValue({});
    const mockTx = {
      workout: { deleteMany: del("workout") },
      attendance: { deleteMany: del("attendance") },
      leadFollowUp: { deleteMany: del("leadFollowUp") },
      lead: { deleteMany: del("lead") },
      orderLine: { deleteMany: del("orderLine") },
      supplementGstInvoice: { deleteMany: del("supplementGstInvoice") },
      product: { deleteMany: del("product") },
      invoiceTransaction: { deleteMany: del("invoiceTransaction") },
      bill: { deleteMany: del("bill") },
      payment: { deleteMany: del("payment") },
      membership: { deleteMany: del("membership") },
      member: { deleteMany: del("member") },
      expense: { deleteMany: del("expense") },
      salary: { deleteMany: del("salary") },
      setting: { update: settingUpdate },
    };

    const mockPrisma = {
      setting: {
        findUnique: jest.fn().mockResolvedValue({ value: JSON.stringify(manifest) }),
      },
      $transaction: jest.fn(async (cb: (tx: typeof mockTx) => Promise<void>) => cb(mockTx)),
    } as unknown as PrismaClient;

    const cleared = await clearWorkspaceSampleDataIfActive(
      "00000000-0000-4000-8000-000000000001",
      { prismaClient: mockPrisma },
    );

    expect(cleared).toBe(true);
    expect(calls.indexOf("workout")).toBeLessThan(calls.indexOf("member"));
    expect(calls.indexOf("attendance")).toBeLessThan(calls.indexOf("member"));
    expect(calls.indexOf("invoiceTransaction")).toBeLessThan(calls.indexOf("bill"));
    expect(calls.indexOf("bill")).toBeLessThan(calls.indexOf("payment"));
    expect(calls.indexOf("payment")).toBeLessThan(calls.indexOf("member"));
    expect(calls.indexOf("membership")).toBeLessThan(calls.indexOf("member"));
    expect(settingUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          value: expect.stringContaining('"active":false'),
        }),
      }),
    );
  });
});
