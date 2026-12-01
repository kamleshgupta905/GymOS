/**
 * Job tracker - persist cron execution state to DB
 * Prevents overlapping runs, tracks status and duration.
 */

import type { Prisma } from "@prisma/client";
import { JobExecutionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type JobStatus = "RUNNING" | "COMPLETED" | "FAILED";

/** Any RUNNING lock older than 15 minutes is assumed orphaned after a serverless timeout/crash. */
export const DEFAULT_STALE_JOB_LOCK_MS = 15 * 60 * 1000;

export async function startJob(
  jobName: string,
  opts?: { staleAfterMs?: number },
): Promise<{
  ok: boolean;
  executionId?: string;
  error?: string;
  recoveredStaleCount?: number;
}> {
  return prisma.$transaction(async (tx) => {
    // Serialize check-and-create across all serverless instances, not just one process.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"cron:" + jobName}, 0))`;
    const staleAfterMs = opts?.staleAfterMs ?? DEFAULT_STALE_JOB_LOCK_MS;
    const staleCutoff = new Date(Date.now() - staleAfterMs);
    let recoveredStaleCount = 0;

    if (typeof tx.jobExecution.updateMany === "function") {
      const recovered = await tx.jobExecution.updateMany({
        where: {
          jobName,
          status: JobExecutionStatus.RUNNING,
          startedAt: { lt: staleCutoff },
        },
        data: {
          status: JobExecutionStatus.FAILED,
          completedAt: new Date(),
          error:
            "Marked FAILED automatically after exceeding stale RUNNING lock window",
        },
      });
      recoveredStaleCount = recovered.count;
    }

    const running = await tx.jobExecution.findFirst({
      where: { jobName, status: JobExecutionStatus.RUNNING },
    });
    if (running) {
      return { ok: false, error: "Job already running", recoveredStaleCount };
    }
    const exec = await tx.jobExecution.create({
      data: { jobName, status: JobExecutionStatus.RUNNING },
    });
    return { ok: true, executionId: exec.id, recoveredStaleCount };
  });
}

export async function completeJob(
  executionId: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  await prisma.jobExecution.update({
    where: { id: executionId },
    data: {
      status: JobExecutionStatus.COMPLETED,
      completedAt: new Date(),
      metadata: metadata as Prisma.InputJsonValue | undefined,
    },
  });
}

export async function failJob(
  executionId: string,
  error: string,
): Promise<void> {
  await prisma.jobExecution.update({
    where: { id: executionId },
    data: {
      status: JobExecutionStatus.FAILED,
      completedAt: new Date(),
      error,
    },
  });
}

export async function withJobTracking<T>(
  jobName: string,
  fn: () => Promise<T>,
): Promise<{ ok: boolean; result?: T; error?: string }> {
  const { ok, executionId } = await startJob(jobName);
  if (!ok || !executionId) {
    return { ok: false, error: "Job already running" };
  }
  try {
    const result = await fn();
    await completeJob(executionId, { result: "success" });
    return { ok: true, result };
  } catch (e) {
    await failJob(executionId, String(e));
    throw e;
  }
}
