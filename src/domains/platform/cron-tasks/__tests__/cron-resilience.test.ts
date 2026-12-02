import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => null),
}));

type MockExecution = {
  id: string;
  jobName: string;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  startedAt: Date;
  completedAt: Date | null;
  error: string | null;
  metadata?: unknown;
};

const mockState = {
  executions: [] as MockExecution[],
  taskDelayMs: 0,
};

jest.mock("@/lib/prisma", () => ({
  prisma: {
    $executeRaw: jest.fn(async () => 0),
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma)),
    jobExecution: {
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { jobName: string; status: string; startedAt?: { lt: Date } };
          data: { status: "FAILED"; completedAt: Date; error: string };
        }) => {
          let count = 0;
          for (const row of mockState.executions) {
            if (
              row.jobName === where.jobName &&
              row.status === where.status &&
              (!where.startedAt?.lt || row.startedAt < where.startedAt.lt)
            ) {
              row.status = data.status;
              row.completedAt = data.completedAt;
              row.error = data.error;
              count++;
            }
          }
          return { count };
        },
      ),
      findFirst: jest.fn(
        async ({ where }: { where: { jobName: string; status: string } }) =>
          mockState.executions.find(
            (e) => e.jobName === where.jobName && e.status === where.status,
          ) ?? null,
      ),
      create: jest.fn(
        async ({ data }: { data: { jobName: string; status: "RUNNING" } }) => {
          const row: MockExecution = {
            id: `exec-${mockState.executions.length + 1}`,
            jobName: data.jobName,
            status: data.status,
            startedAt: new Date(),
            completedAt: null,
            error: null,
          };
          mockState.executions.push(row);
          return row;
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<MockExecution>;
        }) => {
          const row = mockState.executions.find((e) => e.id === where.id);
          if (!row) throw new Error("Missing execution");
          Object.assign(row, data);
          return row;
        },
      ),
    },
  },
}));

const mockTaskRunCounts: Record<string, number> = {};

jest.mock("@/domains/platform/cron-tasks", () => {
  const makeTask = (name: string) =>
    jest.fn(async () => {
      if (mockState.taskDelayMs > 0) {
        await new Promise((r) => setTimeout(r, mockState.taskDelayMs));
      }
      mockTaskRunCounts[name] = (mockTaskRunCounts[name] ?? 0) + 1;
      return { task: name, success: true, duration: 5, data: { ok: true } };
    });

  const entries = [
    { name: "saas-lifecycle-sync", run: makeTask("saas-lifecycle-sync") },
    { name: "update-membership-status", run: makeTask("update-membership-status") },
    { name: "resolve-expired-overdue", run: makeTask("resolve-expired-overdue") },
  ];

  return {
    UNIFIED_CRON_TASK_ENTRIES: entries,
    UNIFIED_CRON_TASKS: entries.map((e) => e.run),
  };
});

import { DEFAULT_STALE_JOB_LOCK_MS, startJob } from "@/lib/cron/job-tracker";
import { runUnifiedCronMaintenance } from "@/domains/platform/cron-tasks/run-unified";

describe("Cron resilience and Vercel Hobby budget controls", () => {
  beforeEach(() => {
    mockState.executions = [];
    mockState.taskDelayMs = 0;
    for (const k of Object.keys(mockTaskRunCounts)) {
      delete mockTaskRunCounts[k];
    }
    jest.clearAllMocks();
  });

  it("automatically recovers orphaned RUNNING locks older than 15 minutes while blocking active locks", async () => {
    mockState.executions.push({
      id: "stale-1",
      jobName: "unified-daily-maintenance",
      status: "RUNNING",
      startedAt: new Date(Date.now() - DEFAULT_STALE_JOB_LOCK_MS - 60_000),
      completedAt: null,
      error: null,
    });

    const recovered = await startJob("unified-daily-maintenance");
    expect(recovered.ok).toBe(true);
    expect(recovered.recoveredStaleCount).toBe(1);
    expect(mockState.executions[0].status).toBe("FAILED");
    expect(mockState.executions[1].status).toBe("RUNNING");

    // Second concurrent invocation with fresh RUNNING lock must still be rejected
    const blocked = await startJob("unified-daily-maintenance");
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toBe("Job already running");
  });

  it("supports ?task= targeting and rejects unknown tasks cleanly with 400", async () => {
    const badRes = await runUnifiedCronMaintenance(
      new NextRequest("http://localhost:3000/api/cron/unified?task=unknown-task"),
    );
    expect(badRes.status).toBe(400);
    expect(mockState.executions).toHaveLength(0);

    const res = await runUnifiedCronMaintenance(
      new NextRequest("http://localhost:3000/api/cron/unified?task=saas-lifecycle-sync"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.summary.targetedTask).toBe("saas-lifecycle-sync");
    expect(mockTaskRunCounts["saas-lifecycle-sync"]).toBe(1);
    expect(mockTaskRunCounts["update-membership-status"]).toBeUndefined();
    expect(mockState.executions[0].status).toBe("COMPLETED");
  });

  it("stops safely on soft runtime budget without leaving RUNNING lock orphaned", async () => {
    // Task delay 35ms with 20ms soft budget stops after task #1 cleanly
    mockState.taskDelayMs = 35;
    const res = await runUnifiedCronMaintenance(undefined, { softBudgetMs: 20 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.stoppedEarlyDueToBudget).toBe(true);
    expect(body.summary.successful).toBe(1);
    expect(body.summary.failed).toBe(2);
    expect(body.success).toBe(false);
    expect(mockState.executions[0].status).toBe("COMPLETED");
  });
});
