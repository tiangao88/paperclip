# Codex ACP accounting on resumed threads

Codex ACP 1.6.2 uses Codex app-server 0.177.4. A gateway configured in
`config.toml` can return priced Responses without any ACP gateway
authentication. In that case the stock app-server does not send response
receipts. After an app-server restart, `thread/resume` cannot opt back in,
even if the original process opted in via `thread/start`.

The ACP package patch sets `CODEX_ACP_RESPONSE_ACCOUNTING=1` on its app-server
child only, except when `APP_SERVER_LOGS` is enabled. Pair it with
`patches/codex-app-server-0.177.4-acp-accounting.patch` applied to the
`rust-v0.177.4` source. The stock companion ignores the setting. The patched
companion forwards response completion identifiers and token counts on that
pipe, with the amount only when the upstream declared USD. It does not expose
response items, private events or arbitrary usage metadata through this opt-in.
A completion without pricing still arrives, so a partially priced prompt
cannot be mistaken for a fully priced one.

The ACP collector reconciles the per-response counts against the current
prompt's Codex token deltas and deduplicates response IDs. Paperclip continues
to consume the resulting single prompt receipt; it does not calculate the
gateway price or re-attribute previous turns. No Paperclip database migration
or gateway change is needed for this correction.

Build the companion from the Codex Rust workspace with the pinned toolchain
and verified V8 artifacts from the Codex `setup-rusty-v8` release action. If
Cargo rejects the tag's lockfile, run `cargo update --workspace` and review
the lockfile diff in the disposable build before running
`cargo build --locked -p codex-app-server --bin codex-app-server`.
The patched ACP package invokes the standalone companion at
`/opt/paperclip-acp/codex-app-server` when packaged there. For testing it
elsewhere, set `PAPERCLIP_CODEX_ACP_APP_SERVER` on the ACP process. An
explicit `CODEX_PATH` still takes precedence. Run the bridge tests with
`node --test scripts/codex-acp-gateway-usage.test.mjs` after installing the
patched dependencies, or set `CODEX_ACP_TEST_ENTRY` to an already patched ACP
bundle.

The network-free regression entry point is
`node --import tsx scripts/verify-codex-acp-toml-resume.mts` in an isolated
test container with the patched launcher selected through `CODEX_PATH`. It
starts a synthetic Responses gateway on loopback, seeds a persistent session,
then verifies that a fresh ACP subprocess resumes the same Codex thread. The
seed costs USD 0.001; the resumed turn's two calls cost USD 0.013 and 0.027.
The resumed turn must report USD 0.040, never USD 0.041 or a missing price.
The fixture uses the managed API billing classification that Paperclip adds
for a custom Responses connection; it does not change subscription billing.
For a Paperclip server acceptance test, check that the resumed run has one
`cost_events` row, one receipt key, `cost_cents = reported_cost_cents = 4`,
and `cost_status = 'reported'`. The run details should display `$0.0400`.

The stock app-server reproduced the missing cost with the same managed API
classification and resumed thread. The patched 0.177.4 app-server and ACP 1.6.2
passed the same fixture in disposable containers. PostgreSQL 18 contained one
reported cost event and one distinct receipt key for the resumed run.
Paperclip showed `$0.0400` on that run. An independent protocol-double check
also passed with each response receipt deliberately delivered twice.
