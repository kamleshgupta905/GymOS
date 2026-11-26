/**
 * Modified for GymOS Phase 1: Removed paid `inngest` SDK dependency.
 * Background maintenance runs via PostgreSQL / Supabase scheduled functions and n8n.
 */
type JobSpec = Record<string, unknown>;
type InngestStep = {
  run: <T>(id: string, fn: () => Promise<T> | T) => Promise<T>;
};
type InngestEvent = {
  name: string;
  data: Record<string, any>;
};

export const inngest = {
  id: "gymos",
  createFunction(
    _config: JobSpec,
    _trigger: JobSpec | JobSpec[],
    handler: (ctx: { event: InngestEvent; step: InngestStep }) => unknown,
  ) {
    return { handler };
  },
  async send(_event: unknown): Promise<{ ids: string[] }> {
    return { ids: [] };
  },
};
