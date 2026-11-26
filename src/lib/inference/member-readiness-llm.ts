/**
 * Modified for GymOS Phase 1: Removed paid `ai` SDK dependency.
 * Member readiness uses rule-based scoring (`InferenceSource.RULES`) at zero API cost.
 */
import type { GymReadinessCalibration } from "@/domains/revenue-opportunities/calibration";
import type {
  MemberOpportunityInput,
  OpportunityScoreResult,
  PredictionLabel,
} from "@/domains/revenue-opportunities/types";

export const LLM_READINESS_MODEL_TAG = "rules-only-v1";

export type LlmReadinessAssessment = {
  predictionLabel: PredictionLabel;
  readinessScore: number;
  churnRisk: number;
  rationale: string;
  recommendedAction: "phone_call" | "wait" | "in_person_visit" | "in_app_alert";
  keySignals: string[];
  model: string;
  assessedAt: string;
  error?: string;
};

export type LlmReadinessResult = {
  applied: boolean;
  assessment?: LlmReadinessAssessment;
  merged?: Pick<
    OpportunityScoreResult,
    | "readinessScore"
    | "payProbability"
    | "churnRisk"
    | "predictionLabel"
    | "outcomeSummary"
    | "readinessModelVersion"
  >;
  inferenceSource: "RULES" | "LLM" | "HYBRID";
};

export async function assessMemberReadinessWithLlm(
  _input: MemberOpportunityInput,
  _rules: OpportunityScoreResult,
  _calibration: GymReadinessCalibration,
): Promise<LlmReadinessResult> {
  return { applied: false, inferenceSource: "RULES" };
}
