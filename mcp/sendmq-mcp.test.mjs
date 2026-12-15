import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const manifest = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const registryEntry = JSON.parse(readFileSync(new URL("./server.json", import.meta.url), "utf8"));

test("CLI and MCP package the same job diagnosis logic", () => {
  const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.equal(source("./job-diagnosis.mjs"), source("../cli/src/job-diagnosis.mjs"));
});

test("the npm and registry metadata describe the same stdio package", () => {
  assert.equal(registryEntry.name, manifest.mcpName);
  assert.equal(registryEntry.version, manifest.version);
  assert.equal(registryEntry.packages[0].identifier, manifest.name);
  assert.equal(registryEntry.packages[0].version, manifest.version);
  assert.equal(registryEntry.packages[0].transport.type, "stdio");
});

test("workspace MCP finds agent actions and schedules only with an opted-in endpoint", { timeout: 10000 }, async (t) => {
  const requests = [];
  const api = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url.startsWith("/v1/jobs/job_diagnose")) {
      const history = req.url.endsWith("/attempts");
      const status = history && req.url.includes("denied") ? 403 : 200;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(status === 403 ? { error: "hidden" } : history
        ? { attempts: [{ attempt_number: 1, http_status: req.url.includes("throttled") ? 429 : 503, response_excerpt: "hidden" }] }
        : { id: req.url.split("/").at(-1), type: "http_job", status: "retrying", attempt_count: 1, headers: "hidden" }));
      return;
    }
    if (req.url === "/v1/ai/delivery-traces/aib_123") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: "aib_123", kind: "batch", status: "completed", counts: { succeeded: 1, failed: 1 },
        callback: { status: "queued", job_id: "job_123" },
        delivery: { status: "retrying", attempts: [{ attempt_number: 1, http_status: 503 }] },
      }));
      return;
    }
    res.writeHead(req.method === "GET" ? 200 : 202, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.method === "GET" ? { jobs: [] } : { id: "job_123" }));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());

  async function connect(writes, endpoint = "https://support.example.test/follow-up", aiWrites = false) {
    const entry = fileURLToPath(new URL(manifest.bin["sendmq-mcp"], import.meta.url));
    const child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        SENDMQ_API_URL: `http://127.0.0.1:${api.address().port}`,
        SENDMQ_API_KEY: "test-key",
        SENDMQ_MCP_ENABLE_WRITES: String(writes),
        SENDMQ_MCP_ENABLE_AI_WRITES: String(aiWrites),
        SENDMQ_MCP_FOLLOW_UP_URL: endpoint,
        SENDMQ_MCP_FOLLOW_UP_TOKEN: "fake-receiver-token",
      },
      stdio: ["pipe", "pipe", "inherit"],
    });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    async function rpc(method, params) {
      const requestID = ++id;
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: requestID, method, params }) + "\n");
      const next = await lines.next();
      assert.equal(next.done, false);
      const reply = JSON.parse(next.value);
      assert.equal(reply.id, requestID);
      assert.equal(reply.error, undefined, JSON.stringify(reply.error));
      return reply.result;
    }
    const initialized = await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "test", version: "1" }, capabilities: {} });
    assert.equal(initialized.serverInfo.version, manifest.version);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    return rpc;
  }

  const read = await connect(false);
  const readTools = await read("tools/list", {});
  assert.ok(readTools.tools.some(({ name }) => name === "sendmq_list_agent_actions"));
  assert.ok(readTools.tools.every(({ annotations }) => annotations.readOnlyHint));
  await read("tools/call", { name: "sendmq_list_agent_actions", arguments: { ticket_id: "ticket-123", agent_run_id: "run-123" } });
  assert.equal(requests[0].url, "/v1/jobs?agent_actions=true&ticket_id=ticket-123&agent_run_id=run-123");
  assert.equal(requests[0].headers.authorization, "Bearer test-key");

  const unconfigured = await connect(true, "");
  assert.ok(!(await unconfigured("tools/list", {})).tools.some(({ name }) => name === "sendmq_schedule_follow_up"));
  const write = await connect(true);
  const writeTools = await write("tools/list", {});
  assert.ok(writeTools.tools.some(({ name }) => name === "sendmq_schedule_follow_up"));
  assert.ok(!writeTools.tools.some(({ name }) => name.startsWith("sendmq_submit_ai_")));
  const runAt = "2026-11-27T10:00:00+07:00";
  const result = await write("tools/call", {
    name: "sendmq_schedule_follow_up",
    arguments: { ticket_id: "ticket-123", agent_run_id: "run-123", run_at: runAt, idempotency_key: "follow-up-123" },
  });
  assert.equal(Boolean(result.isError), false);
  assert.equal(requests[1].headers["idempotency-key"], "follow-up-123");
  assert.deepEqual(JSON.parse(requests[1].body), {
    url: "https://support.example.test/follow-up",
    run_at: runAt,
    agent_action: { agent_run_id: "run-123", ticket_id: "ticket-123" },
    headers: { "Content-Type": "application/json", Authorization: "Bearer fake-receiver-token" },
    body: { ticket_id: "ticket-123" },
  });

  assert.ok(readTools.tools.some(({ name }) => name === "sendmq_inspect_ai_delivery"));
  assert.ok(!readTools.tools.some(({ name }) => name.startsWith("sendmq_submit_ai_")));
  const trace = await read("tools/call", { name: "sendmq_inspect_ai_delivery", arguments: { id: "aib_123" } });
  const { result: deliveryTrace } = JSON.parse(trace.content[0].text);
  assert.equal(deliveryTrace.status, "completed");
  assert.equal(deliveryTrace.counts.failed, 1);
  assert.equal(deliveryTrace.delivery.status, "retrying");
  assert.equal(deliveryTrace.delivery.attempts[0].http_status, 503);
  assert.equal(requests.at(-1).url, "/v1/ai/delivery-traces/aib_123");

  const tool = readTools.tools.find(({ name }) => name === "sendmq_diagnose_job");
  assert.equal(tool?.annotations.readOnlyHint, true);
  const diagnose = (id) => read("tools/call", { name: "sendmq_diagnose_job", arguments: { id } });
  const diagnosis = await diagnose("job_diagnose");
  assert.equal(Boolean(diagnosis.isError), false);
  const { result: summary } = JSON.parse(diagnosis.content[0].text);
  assert.equal(summary.status, "retrying");
  assert.equal(summary.latest_attempt.http_status, 503);
  assert.doesNotMatch(diagnosis.content[0].text, /hidden/);
  assert.deepEqual(requests.slice(-2).map(({ method, url }) => [method, url]).sort(), [
    ["GET", "/v1/jobs/job_diagnose"], ["GET", "/v1/jobs/job_diagnose/attempts"],
  ]);
  const throttled = await diagnose("job_diagnose_throttled");
  assert.match(JSON.parse(throttled.content[0].text).result.check, /rate limit/i);
  const denied = await diagnose("job_diagnose_denied");
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /403/);
  assert.doesNotMatch(denied.content[0].text, /hidden/);

  for (const [id, url] of [["aij_123", "/v1/ai/jobs/aij_123"], ["aib_123", "/v1/ai/batches/aib_123"]]) {
    const status = await read("tools/call", { name: "sendmq_get_ai_run", arguments: { id } });
    assert.equal(Boolean(status.isError), false);
    assert.equal(requests.at(-1).url, url);
  }
  await read("tools/call", { name: "sendmq_list_ai_batch_results", arguments: { id: "aib_123", cursor: "aij_456" } });
  assert.equal(requests.at(-1).url, "/v1/ai/batches/aib_123/results?cursor=aij_456");

  const job = {
    model: "openai/example", prompt: "Classify this ticket", max_cost_microusd: 100,
    callback_url: "https://receiver.example.test/completion", idempotency_key: "ai-job-123",
  };
  const batch = { model: job.model, items: [{ id: "one", prompt: job.prompt }], idempotency_key: "ai-batch-123" };
  const aiWrite = await connect(false, "", true);
  const aiWriteTools = await aiWrite("tools/list", {});
  assert.ok(!aiWriteTools.tools.some(({ name }) => name === "sendmq_enqueue_job"));
  for (const [name, path, arguments_] of [
    ["sendmq_submit_ai_job", "/v1/ai/jobs", job],
    ["sendmq_submit_ai_batch", "/v1/ai/batches", batch],
  ]) {
    assert.ok(aiWriteTools.tools.some((tool) => tool.name === name && !tool.annotations.readOnlyHint));
    const submitted = await aiWrite("tools/call", { name, arguments: arguments_ });
    assert.equal(Boolean(submitted.isError), false);
    const { idempotency_key, ...body } = arguments_;
    assert.equal(requests.at(-1).url, path);
    assert.equal(requests.at(-1).method, "POST");
    assert.equal(requests.at(-1).headers["idempotency-key"], idempotency_key);
    assert.deepEqual(JSON.parse(requests.at(-1).body), body);
  }
  const beforeRejected = requests.length;
  const rejected = await aiWrite("tools/call", { name: "sendmq_submit_ai_job", arguments: { model: job.model, prompt: job.prompt } });
  assert.ok(rejected.isError);
  const malformed = await read("tools/call", { name: "sendmq_inspect_ai_delivery", arguments: { id: "aib_123/../../usage" } });
  assert.ok(malformed.isError);
  assert.equal(requests.length, beforeRejected);

  const filtered = await read("tools/call", { name: "sendmq_list_jobs", arguments: { tag: "payments", status: "failed" } });
  assert.equal(Boolean(filtered.isError), false);
  const listRequest = requests.at(-1);
  assert.equal(listRequest.method, "GET");
  const listURL = new URL(listRequest.url, "https://sendmq.test");
  assert.equal(listURL.pathname, "/v1/jobs");
  assert.deepEqual(Object.fromEntries(listURL.searchParams), { status: "failed", tag: "payments" });
});

test("MCP server validates URLs on startup and preserves status on non-JSON responses", { timeout: 10000 }, async (t) => {
  const entry = fileURLToPath(new URL(manifest.bin["sendmq-mcp"], import.meta.url));

  async function spawnExpectFailure(envOverrides) {
    const child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        SENDMQ_API_KEY: "test-key",
        ...envOverrides,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    const [code] = await once(child, "exit");
    return { code, stderr };
  }

  // 1. Invalid SENDMQ_API_URL exits non-zero with a clean message (not an uncaught TypeError stack trace)
  const badApiUrl = await spawnExpectFailure({ SENDMQ_API_URL: "not a valid url" });
  assert.notEqual(badApiUrl.code, 0);
  assert.match(badApiUrl.stderr, /SENDMQ_API_URL/);
  assert.doesNotMatch(badApiUrl.stderr, /TypeError/);

  // 2. Invalid SENDMQ_MCP_FOLLOW_UP_URL fails fast
  const badFollowUp = await spawnExpectFailure({
    SENDMQ_API_URL: "https://sendmq.com",
    SENDMQ_MCP_ENABLE_WRITES: "true",
    SENDMQ_MCP_FOLLOW_UP_URL: "ftp://invalid.example.test/hook",
  });
  assert.notEqual(badFollowUp.code, 0);
  assert.match(badFollowUp.stderr, /SENDMQ_MCP_FOLLOW_UP_URL/);

  // 3. Plain HTTP follow-up URL with follow-up token and non-loopback API URL fails fast
  const insecureFollowUp = await spawnExpectFailure({
    SENDMQ_API_URL: "https://sendmq.com",
    SENDMQ_MCP_ENABLE_WRITES: "true",
    SENDMQ_MCP_FOLLOW_UP_URL: "http://receiver.example.test/follow-up",
    SENDMQ_MCP_FOLLOW_UP_TOKEN: "secret-token",
  });
  assert.notEqual(insecureFollowUp.code, 0);
  assert.match(insecureFollowUp.stderr, /HTTPS/i);

  // 4. Non-JSON error response preserves HTTP status instead of masking as network error
  const api = createServer((_req, res) => {
    res.writeHead(502, { "Content-Type": "text/html" });
    res.end("<html><body>502 Bad Gateway</body></html>");
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());

  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      SENDMQ_API_URL: `http://127.0.0.1:${api.address().port}`,
      SENDMQ_API_KEY: "test-key",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params) {
    const requestID = ++id;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: requestID, method, params }) + "\n");
    const next = await lines.next();
    assert.equal(next.done, false);
    const reply = JSON.parse(next.value);
    assert.equal(reply.id, requestID);
    return reply.result;
  }
  await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "test", version: "1" }, capabilities: {} });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  const res = await rpc("tools/call", { name: "sendmq_list_schedules", arguments: {} });
  assert.equal(res.isError, true);
  const parsed = JSON.parse(res.content[0].text);
  assert.equal(parsed.http_status, 502);
});
