import { describe, expect, it } from "vitest";
import { codexGatewayPromptUsage, createCodexGatewayPromptUsageCollector } from "./codex-gateway-usage.js";
import { persistedAcpxTurnUsage } from "./usage-accounting.js";

const usage = { inputTokens: 304, cachedReadTokens: 0, outputTokens: 34, thoughtTokens: 0, totalTokens: 338 };
const result = { stopReason: "end_turn", usage, _meta: { paperclipCodexUsage: {
  sessionId: "session-1", promptId: "turn-1", cost: { amount: "0.040000000", currency: "USD" },
} } };

describe("Codex gateway prompt usage", () => {
  it("reports the real turn amount only from the matching terminal ACP reply", () => {
    const collector = createCodexGatewayPromptUsageCollector();
    collector.begin("request-1", "session-1");
    collector.observe("outbound", { id: 8, method: "session/prompt", params: { sessionId: "session-1" } });
    collector.observe("inbound", { id: 7, result });
    expect(collector.snapshot()).toBeNull();
    collector.observe("inbound", { id: 8, result });
    const state = { lastRequestId: "request-1", terminalPromptUsage: collector.snapshot() };
    expect(persistedAcpxTurnUsage({}, state, "request-1", "codex")).toMatchObject({
      cost: { amount: 0.04, currency: "USD", basis: "turn" }, breakdown: { totalTokens: 338 },
    });
    expect(persistedAcpxTurnUsage(state, state, "request-1", "codex")).toBeNull();
    collector.begin("request-2", "session-1");
    collector.observe("outbound", { id: 9, method: "session/prompt", params: { sessionId: "session-1" } });
    collector.observe("inbound", { id: 9, result });
    expect(collector.snapshot()).toBeNull();
  });

  it("preserves counts without treating absent or non-USD prices as zero", () => {
    for (const cost of [undefined, { amount: "0.04", currency: "EUR" }, { amount: "-0.04", currency: "USD" }]) {
      const meta = { ...result._meta.paperclipCodexUsage, cost };
      const receipt = codexGatewayPromptUsage({ ...result, _meta: { paperclipCodexUsage: meta } }, "session-1");
      expect(receipt?.event.breakdown).toMatchObject({ totalTokens: 338 });
      expect(receipt?.event).not.toHaveProperty("cost");
    }
    expect(codexGatewayPromptUsage(result, "session-2")).toBeNull();
    expect(codexGatewayPromptUsage({ ...result, usage: { ...usage, totalTokens: 226 } }, "session-1")).toBeNull();
  });
});
