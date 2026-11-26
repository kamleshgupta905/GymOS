/**
 * Modified for GymOS Phase 1: Removed paid `@ai-sdk/openai` and `ai` dependencies.
 * Routes assistant queries to the zero-cost deterministic rule-based assistant.
 */
import { ruleBasedAssistantReply } from "@/lib/assistant/fallback";
import type { AssistantRequestBody } from "@/lib/assistant/types";

export function isGroqToolUseError(_err: unknown): boolean {
  return false;
}

export async function runAssistantLlm(
  _apiKey: string,
  body: AssistantRequestBody,
): Promise<{ text: string; mode: "rules" }> {
  const fallback = ruleBasedAssistantReply(body.message, body.context, {
    reason: "no_key",
  });
  return { text: fallback.text, mode: "rules" };
}
