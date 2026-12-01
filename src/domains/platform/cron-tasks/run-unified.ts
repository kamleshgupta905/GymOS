import { NextRequest, NextResponse } from "next/server";
import { startJob, completeJob, failJob } from "@/lib/cron/job-tracker";
import { createLogger } from "@/lib/logger";
import { ApiErrors } from "@/lib/api-response";
import { UNIFIED_CRON_TASK_ENTRIES, type CronJobResult } from "@/domains/platform/cron-tasks";

const logger = createLogger("cron-unified");
const JOB_NAME = "unified-daily-maintenance";
export const DEFAULT_UNIFIED_CRON_SOFT_BUDGET_MS = 240_000;

function resolveSoftBudgetMs(overrideMs?: number): number {
  if (overrideMs !== undefined && Number.isFinite(overrideMs) && overrideMs > 0) {
    return Math.floor(overrideMs);
  }
  const raw = process.env.CRON_SOFT_BUDGET_MS ? Number(process.env.CRON_SOFT_BUDGET_MS) : NaN;
  if (Number.isFinite(raw) && raw >= 5_000 && raw <= 270_000) {
    return Math.floor(raw);
  }
  return DEFAULT_UNIFIED_CRON_SOFT_BUDGET_MS;
}

export async function runUnifiedCronMaintenance(
  request?: NextRequest,
  opts?: { softBudgetMs?: number; task?: string | null },
): Promise<NextResponse> {
  const requestedTask =
    opts?.task !== undefined
      ? opts.task?.trim() || null
      : request?.nextUrl?.searchParams.get("task")?.trim() || null;

  const selectedEntries = requestedTask
    ? UNIFIED_CRON_TASK_ENTRIES.filter((entry) => entry.name === requestedTask)
    : UNIFIED_CRON_TASK_ENTRIES;

  if (requestedTask && selectedEntries.length === 0) {
    return ApiErrors.badRequest(
      `Unknown cron task '${requestedTask}'. Allowed: ${UNIFIED_CRON_TASK_ENTRIES.map((e) => e.name).join(", ")}`,
    );
  }

  const start = await startJob(JOB_NAME);
  if (!start.ok || !start.executionId) {
    logger.warn("Job already running or failed to start", { error: start.error });
    return NextResponse.json({ error: start.error ?? "Job already running" }, { status: 409 });
  }
  const executionId = start.executionId;
  const softBudgetMs = resolveSoftBudgetMs(opts?.softBudgetMs);

  const results: CronJobResult[] = [];
  const overallStart = Date.now();
  let stoppedEarlyDueToBudget = false;

  try {
    logger.info("Starting unified daily maintenance", {
      requestedTask,
      softBudgetMs,
      recoveredStaleCount: start.recoveredStaleCount ?? 0,
    });

    for (let i = 0; i < selectedEntries.length; i++) {
      const entry = selectedEntries[i];
      if (i > 0 && Date.now() - overallStart >= softBudgetMs) {
        stoppedEarlyDueToBudget = true;
        for (let j = i; j < selectedEntries.length; j++) {
          const skipped = selectedEntries[j];
          results.push({
            task: skipped.name,
            success: false,
            error: "Skipped due to runtime budget; re-run or target ?task= to resume",
            duration: 0,
          });
        }
        break;
      }

      let result: CronJobResult;
      const taskStart = Date.now();
      try {
        result = await entry.run();
      } catch (error) {
        result = {
          task: entry.name,
          success: false,
          error: error instanceof Error ? error.message : String(error),
          duration: Date.now() - taskStart,
        };
      }
      results.push(result);
      if (result.success) {
        logger.info(`Task ${result.task} completed`, result.data);
      } else {
        logger.error(`Task ${result.task} failed`, new Error(result.error ?? "unknown"));
      }
    }

    const overallDuration = Date.now() - overallStart;
    const successCount = results.filter((r) => r.success).length;
    const failureCount = results.filter((r) => !r.success).length;

    const summary = {
      totalTasks: results.length,
      successful: successCount,
      failed: failureCount,
      duration: overallDuration,
      stoppedEarlyDueToBudget,
      ...(requestedTask ? { targetedTask: requestedTask } : {}),
    };

    await completeJob(executionId, {
      results,
      summary,
    });

    return NextResponse.json({
      success: !stoppedEarlyDueToBudget && failureCount === 0,
      results,
      summary,
    });
  } catch (error) {
    await failJob(executionId, String(error));
    logger.error("Unified daily maintenance failed", error as Error);
    return ApiErrors.internal("Failed to complete daily maintenance");
  }
}
