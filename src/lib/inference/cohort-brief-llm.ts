/**
 * Modified for GymOS Phase 1: Removed paid `ai` SDK dependency.
 * Cohort brief runs deterministically without paid LLM API calls.
 */
import type { ChasePlanStep } from "@/domains/revenue-opportunities/chase-plan";
import type { GymReadinessCalibration } from "@/domains/revenue-opportunities/calibration";

export async function generateCohortBriefWithLlm(
  _gymId: string,
  _steps: ChasePlanStep[],
  _calibration: GymReadinessCalibration,
): Promise<null> {
  return null;
}
