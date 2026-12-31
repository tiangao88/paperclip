type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(value);

export interface TerminalPromptUsage {
  requestId: string;
  promptId: string;
  event: RecordValue;
}

export function createTerminalPromptUsageCollector(
  parse: (result: RecordValue, sessionId: string) => Omit<TerminalPromptUsage, "requestId"> | null,
) {
  let active: { requestId: string; sessionId: string; wireId?: string | number; invalid: boolean; receipt: TerminalPromptUsage | null } | null = null;
  let previousPromptId: string | undefined;
  return {
    begin(requestId: string, sessionId: string) {
      previousPromptId = active?.receipt?.promptId ?? previousPromptId;
      active = { requestId, sessionId, invalid: false, receipt: null };
    },
    observe(direction: "inbound" | "outbound", value: unknown) {
      if (!active || active.invalid) return;
      const message = record(value);
      if (direction === "outbound") {
        if (message.method !== "session/prompt" || record(message.params).sessionId !== active.sessionId) return;
        if (active.wireId !== undefined || !(id(message.id) || integer(message.id))) { active.invalid = true; return; }
        active.wireId = message.id;
        return;
      }
      if (active.wireId === undefined || message.id !== active.wireId || message.method !== undefined) return;
      const receipt = message.error === undefined ? parse(record(message.result), active.sessionId) : null;
      if (!receipt || receipt.promptId === previousPromptId) { active.invalid = true; return; }
      const bound = { ...receipt, requestId: active.requestId };
      if (active.receipt && JSON.stringify(active.receipt) !== JSON.stringify(bound)) { active.invalid = true; return; }
      active.receipt = bound;
    },
    snapshot(): TerminalPromptUsage | null {
      return active && !active.invalid ? structuredClone(active.receipt) : null;
    },
  };
}
