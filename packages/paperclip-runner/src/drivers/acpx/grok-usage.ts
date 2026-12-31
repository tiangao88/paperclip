import { createTerminalPromptUsageCollector, type TerminalPromptUsage } from "./terminal-prompt-usage.js";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(value);

export function grokPromptUsage(metaValue: unknown, sessionId: string): Omit<TerminalPromptUsage, "requestId"> | null {
  const meta = record(metaValue), usage = record(meta.usage);
  if (meta.sessionId !== sessionId || !id(meta.promptId) || meta.requestId !== meta.promptId
    || (usage.usageIsIncomplete !== undefined && usage.usageIsIncomplete !== false)) return null;
  const { inputTokens, outputTokens, totalTokens, cachedReadTokens, cacheCreationTokens, reasoningTokens, modelCalls } = usage;
  if (![inputTokens, outputTokens, totalTokens, cachedReadTokens, cacheCreationTokens, reasoningTokens, modelCalls].every(integer)
    || Number(inputTokens) + Number(outputTokens) !== totalTokens
    || Number(cachedReadTokens) + Number(cacheCreationTokens) > Number(inputTokens)) return null;
  const costKnown = integer(usage.costUsdTicks) && (usage.costIsPartial === undefined || usage.costIsPartial === false);
  return {
    promptId: meta.promptId,
    event: {
      type: "status", tag: "usage_update", text: "terminal prompt usage",
      ...(costKnown ? { cost: { amount: Number(usage.costUsdTicks) / 10_000_000_000, currency: "USD", basis: "turn" } } : {}),
      breakdown: {
        inputTokens: Number(inputTokens) - Number(cachedReadTokens) - Number(cacheCreationTokens),
        outputTokens, totalTokens, cachedReadTokens, cachedWriteTokens: cacheCreationTokens, thoughtTokens: 0,
      },
    },
  };
}

export function createGrokPromptUsageCollector() {
  return createTerminalPromptUsageCollector((result, sessionId) => grokPromptUsage(result._meta, sessionId));
}
