import { createTerminalPromptUsageCollector, type TerminalPromptUsage } from "./terminal-prompt-usage.js";

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function codexGatewayPromptUsage(result: Record<string, unknown>, sessionId: string): Omit<TerminalPromptUsage, "requestId"> | null {
  const receipt = record(record(result._meta).paperclipCodexUsage);
  const { promptId } = receipt;
  if (result.stopReason !== "end_turn" || receipt.sessionId !== sessionId || typeof promptId !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(promptId)) return null;
  const { inputTokens, cachedReadTokens, outputTokens, thoughtTokens, totalTokens } = record(result.usage);
  if (!count(inputTokens) || !count(cachedReadTokens) || !count(outputTokens) || !count(thoughtTokens) || !count(totalTokens)
    || inputTokens + cachedReadTokens + outputTokens !== totalTokens || thoughtTokens > outputTokens) return null;
  const cost = record(receipt.cost);
  const amount = cost.currency === "USD" && typeof cost.amount === "string" && /^(?:0|[1-9]\d{0,6})(?:\.\d{1,9})?$/.test(cost.amount)
    ? Number(cost.amount) : undefined;
  return { promptId, event: {
    type: "status", tag: "usage_update", text: "terminal prompt usage",
    ...(amount === undefined ? {} : { cost: { amount, currency: "USD", basis: "turn" } }),
    breakdown: { inputTokens, cachedReadTokens, outputTokens, thoughtTokens: 0, cachedWriteTokens: 0, totalTokens },
  } };
}

export function createCodexGatewayPromptUsageCollector() {
  return createTerminalPromptUsageCollector(codexGatewayPromptUsage);
}
