import { createCodexAcpExecutor } from "../packages/adapters/codex-local/src/server/acp.js";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { managedAiHomeEnvironment } from "../packages/adapter-utils/src/managed-ai-runtime-env.js";

const root = await mkdtemp("/tmp/toml-gateway-run-");
const managedSession = process.argv.includes("--managed-session");
const toml = [
  'cli_auth_credentials_store = "file"', 'model_provider = "paperclip"', 'model = "gpt-5.4"',
  '[model_providers.paperclip]', 'name = "Paperclip connection"', 'base_url = "http://127.0.0.1:39148/v1"',
  'wire_api = "responses"', 'requires_openai_auth = false', 'env_key = "PAPERCLIP_AI_PROVIDER_KEY"', '',
  '[features]', 'api_key_model_discovery = false', '',
].join("\n");
const home = root + "/home";
if (!managedSession) {
  await mkdir(home);
  await writeFile(home + "/config.toml", toml, { mode: 0o600 });
}
const gateway = spawn(process.execPath, [fileURLToPath(new URL("./fixtures/codex-acp-toml-responses.mjs", import.meta.url))], {
  stdio: "inherit",
  env: { ...process.env, ...(managedSession ? { FIXTURE_MANAGED_SESSION: "1" } : {}) },
});
const pids = new Set<number>();
const url = "http://127.0.0.1:39148/calls";
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    if (gateway.exitCode !== null) break;
    try { if (await (await fetch(url)).text() === "0") { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, "synthetic gateway must start with no calls");
  async function run(runId: string, sessionParams?: Record<string, unknown> | null, connection = "fixture-a") {
    const temporary = managedSession ? await mkdtemp(root + "/credential-") : undefined;
    const homeEnv = temporary ? managedAiHomeEnvironment(temporary) : { CODEX_HOME: home };
    try {
      if (temporary) {
        await mkdir(homeEnv.CODEX_HOME!, { mode: 0o700 });
        await writeFile(homeEnv.CODEX_HOME + "/config.toml", toml, { mode: 0o600 });
      }
      const result = await createCodexAcpExecutor()({
        runId, agent: { id: "fixture-agent", companyId: "fixture-company" },
        runtime: { sessionParams }, context: {}, config: {
          agentCommand: process.env.FIXTURE_CODEX_ACP ?? fileURLToPath(new URL("../packages/paperclip-runner/node_modules/.bin/codex-acp", import.meta.url)),
          cwd: root, stateDir: root + "/state",
          managedAiRouting: { kind: "custom", auth: "api_key" },
          ...(temporary ? { managedAiConnection: { identity: connection, sessionIdentity: connection } } : {}),
          env: { ...homeEnv, PAPERCLIP_AI_PROVIDER_KEY: "fixture-only", ...(process.env.CODEX_PATH ? { CODEX_PATH: process.env.CODEX_PATH } : {}) },
          model: "gpt-5.4", mode: "persistent", timeoutSec: 40, warmHandleIdleMs: 0,
        },
        onLog: async (stream: string, value: string) => {
          if (stream === "stderr" || value.includes("acpx.session")) console.log(value.trim());
        },
        onUsage: async (receipt: unknown) => console.log("usage", JSON.stringify(receipt)),
        onSpawn: async ({ pid }: { pid: number }) => { pids.add(pid); },
        onMeta: async () => {},
      } as never);
      console.log("result", runId, JSON.stringify({
        exitCode: result.exitCode, costUsd: result.costUsd, usage: result.usage,
        status: result.resultJson?.status, errorMessage: result.errorMessage,
        sessionId: result.sessionId,
        billingType: result.billingType,
      }));
      assert.equal(result.exitCode, 0);
      assert.ok(result.sessionParams);
      assert.ok(result.sessionId);
      assert.equal(result.billingType, "api");
      return result;
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    }
  }
  const seed = await run("toml-gateway-start");
  assert.equal(await (await fetch(url)).text(), "1");
  const resumed = await run("toml-gateway-resume", seed.sessionParams);
  assert.equal(await (await fetch(url)).text(), "3");
  assert.equal(seed.sessionId, resumed.sessionId, "existing Codex thread must be reused");
  assert.equal(pids.size, 2, "resume must start a fresh Codex ACP subprocess");
  if (managedSession) {
    const changed = await run("toml-gateway-changed", resumed.sessionParams, "fixture-b");
    assert.ok(changed.sessionId);
    assert.notEqual(changed.sessionId, resumed.sessionId, "a different connection must create a new thread");
    assert.equal(await (await fetch(url)).text(), "4");
    assert.equal(pids.size, 3);
  } else {
    assert.equal(resumed.costUsd, 0.04);
    assert.equal(seed.costUsd, 0.001);
  }
} finally {
  gateway.kill("SIGTERM");
  await rm(root, { recursive: true, force: true });
}
