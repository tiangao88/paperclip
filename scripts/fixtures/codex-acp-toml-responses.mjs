import http from "node:http";

// Synthetic Responses gateway, confined to loopback. A fake tool call causes
// a second model response without invoking any real tool.
let calls = 0;
http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (pathname === "/calls") return res.end(String(calls));
  if (pathname.endsWith("/models")) {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ object: "list", data: [{ id: "gpt-5.4", object: "model" }] }));
  }
  if (pathname !== "/v1/responses" || req.method !== "POST") { res.writeHead(404); return res.end(); }
  const body = JSON.parse(Buffer.concat(chunks).toString());
  const request = ++calls;
  const call = request - 1;
  console.log("fixture call", call, body.model);
  if (call > (process.env.FIXTURE_MANAGED_SESSION === "1" ? 3 : 2)) { res.writeHead(400); return res.end(); }
  const id = "resp_fixture_" + call;
  const item = call === 1
    ? { id: "fc_fixture", type: "function_call", status: "completed", call_id: "call_fixture", name: "fixture_read_only", arguments: "{}" }
    : { id: "msg_fixture_" + call, type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text: "Accounting fixture complete.", annotations: [] }] };
  const usage = {
    input_tokens: call === 0 ? 50 : call === 1 ? 90 : 110,
    output_tokens: call === 0 ? 5 : call === 1 ? 8 : 12,
    total_tokens: call === 0 ? 55 : call === 1 ? 98 : 122,
    input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 }, currency: "USD",
  };
  const base = { id, object: "response", created_at: 1700000000, model: body.model };
  let sequence_number = 0;
  res.setHeader("content-type", "text/event-stream");
  const emit = (type, fields) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, sequence_number: sequence_number++, ...fields }) + "\n\n");
  emit("response.created", { response: { ...base, status: "in_progress", output: [] } });
  emit("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", ...(call === 1 ? { arguments: "" } : { content: [] }) } });
  if (call !== 1) emit("response.output_text.delta", { output_index: 0, content_index: 0, item_id: item.id, delta: item.content[0].text });
  emit("response.output_item.done", { output_index: 0, item });
  emit("response.completed", { response: { ...base, status: "completed", output: [item], usage, usage_metadata: { amount: call === 0 ? "0.001" : call === 1 ? "0.013" : "0.027" } } });
  res.end();
}).listen(39148, "127.0.0.1");
