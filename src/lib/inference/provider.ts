/**
 * Modified for GymOS Phase 1: Removed paid `@ai-sdk/anthropic` and `@ai-sdk/openai`
 * dependencies under zero-paid-infrastructure policy. Uses rule-based scoring (`RULES`).
 */
export type InferenceProviderId = "rules";

export const GROQ_STRUCTURED_OUTPUT_MODEL = "rules-only";

export function resolveInferenceModel(): string {
  return GROQ_STRUCTURED_OUTPUT_MODEL;
}

export function resolveAnthropicApiKey(): string | undefined {
  return undefined;
}

export function isDevMockInferenceEnabled(): boolean {
  return false;
}

export function isInferenceEnabled(): boolean {
  return false;
}

export function resolveMaxLlmMembersPerRun(): number {
  return 0;
}

export function isCohortBriefInferenceEnabled(): boolean {
  return false;
}

export function isCronLlmInferenceEnabled(): boolean {
  return false;
}

export function getInferenceConfig(): {
  enabled: boolean;
  provider: InferenceProviderId | null;
  model: string | null;
  hint: string | null;
  isDevMock: boolean;
} {
  return {
    enabled: false,
    provider: null,
    model: null,
    hint: "Paid external LLM inference is disabled in GymOS; rule-based scoring is active.",
    isDevMock: false,
  };
}

export function getInferenceModel(): never {
  throw new Error("External LLM inference is disabled under GymOS zero-paid-infrastructure policy");
}
