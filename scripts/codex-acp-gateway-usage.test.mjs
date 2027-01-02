import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";

const require = createRequire(new URL("../packages/paperclip-runner/package.json", import.meta.url));
const source = readFileSync(process.env.CODEX_ACP_TEST_ENTRY ?? require.resolve("@agentclientprotocol/codex-acp"), "utf8");
const start = source.indexOf("function toTokenCount(");
const end = source.indexOf("\n// node_modules/diff", start);
assert.ok(start >= 0 && end > start);
const accounting = runInNewContext(source.slice(start, end) + "\npaperclipCodexPromptAccounting");

const tokens = (inputTokens, outputTokens) => ({
  inputTokens, outputTokens, cachedInputTokens: 0, reasoningOutputTokens: 0, totalTokens: inputTokens + outputTokens,
});
const turn = "turn-1";
const sessionId = "session-1";
const raw = (responseId, usage, amount, currency = "USD") => ({ method: "rawResponse/completed", params: {
  threadId: sessionId, turnId: turn, responseId, usage, usageMetadata: { amount, metadata: { currency } },
} });
const update = (total, last) => ({ method: "thread/tokenUsage/updated", params: {
  threadId: sessionId, turnId: turn, tokenUsage: { total, last },
} });
const first = tokens(101, 11);
const second = tokens(203, 23);

function replay({ firstRaw = raw("response-1", first, "0.013"), secondRaw = raw("response-2", second, "0.027"), extra } = {}) {
  const collector = accounting({ sessionId, currentTurnId: turn });
  for (const event of [firstRaw, update(tokens(1101, 21), first), firstRaw,
    secondRaw, extra, update(tokens(1304, 44), second)]) if (event) collector.observe(event);
  const foreign = raw("irrelevant", second, "123");
  collector.observe({ ...foreign, params: { ...foreign.params, threadId: "another-session" } });
  return collector.finish(sessionId, turn);
}

test("counts both unique calls once and subtracts pre-existing thread tokens", () => {
  const result = replay();
  assert.equal(result.usage.totalTokens, 338);
  assert.equal(result.usage.inputTokens, 304);
  assert.equal(result.usage.outputTokens, 34);
  assert.equal(result.receipt.cost.amount, "0.040000000");
  assert.equal(result.receipt.cost.currency, "USD");
});

test("does not report a cost if any call lacks a valid USD amount", () => {
  for (const invalid of [raw("response-2", second, undefined), raw("response-2", second, "-0.027"), raw("response-2", second, "0.027", "EUR")]) {
    const result = replay({ secondRaw: invalid });
    assert.equal(result.usage.totalTokens, 338);
    assert.equal(result.receipt.cost, undefined);
  }
  assert.equal(replay({ firstRaw: raw("response-1", first, "0"), secondRaw: raw("response-2", second, "0") }).receipt.cost.amount, "0.000000000");
});

test("does not settle missing or conflicting completion records", () => {
  assert.equal(replay({ secondRaw: null }), null);
  assert.equal(replay({ extra: raw("response-1", first, "0.014") }), null);
});

test("a zero-token response without a verified cost prevents partial pricing", () => {
  const extra = raw("response-3", tokens(0, 0), undefined);
  const result = replay({ extra });
  assert.equal(result.usage.totalTokens, 338);
  assert.equal(result.receipt.cost, undefined);
});

test("enables response accounting only on the ACP child, never with raw debug logs", () => {
  const from = source.indexOf("function startCodexConnection(");
  const to = source.indexOf("\n  attachLogs(codex);", from);
  assert.ok(from >= 0 && to > from);
  const run = (logFlag, codexPath, appServerPath, packaged = false) => {
    const process = { platform: "linux", env: { APP_SERVER_LOGS: logFlag, CODEX_ACP_RESPONSE_ACCOUNTING: "1" } };
    const original = { FIXTURE_KEY: "fixture", CODEX_ACP_RESPONSE_ACCOUNTING: "external", PAPERCLIP_CODEX_ACP_APP_SERVER: appServerPath };
    const launcher = source.slice(from, to).replace("import.meta.url", '"file:///fixture/acp.js"');
    const connection = runInNewContext(launcher + "\nreturn codex;\n}\nstartCodexConnection", {
      process, fs: { existsSync: () => packaged }, spawn: (bin, args, { env }) => ({ bin, args, env }),
    });
    const result = connection(codexPath, original);
    assert.equal(result.env.FIXTURE_KEY, "fixture");
    assert.equal(original.CODEX_ACP_RESPONSE_ACCOUNTING, "external");
    return result;
  };
  const explicit = run(undefined, "/fixture/codex", "/fixture/companion");
  assert.equal(explicit.bin, "/fixture/codex");
  assert.equal(explicit.args[0], "app-server");
  assert.equal(explicit.env.CODEX_ACP_RESPONSE_ACCOUNTING, "1");
  const companion = run(undefined, undefined, "/fixture/companion");
  assert.equal(companion.bin, "/fixture/companion");
  assert.equal(companion.args.length, 0);
  assert.equal(companion.env.CODEX_ACP_RESPONSE_ACCOUNTING, "1");
  assert.equal(run(undefined, undefined, undefined, true).bin, "/opt/paperclip-acp/codex-app-server");
  assert.equal(run("/fixture/debug", undefined, "/fixture/companion").env.CODEX_ACP_RESPONSE_ACCOUNTING, undefined);
});
