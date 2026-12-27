import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SendMQAPIError } from "../src/client.mjs";
import { deliveryHeaders, listen, newListenSecret, resolveForwardTarget } from "../src/listen.mjs";

const CLI_BIN = fileURLToPath(new URL("../bin/sendmq.mjs", import.meta.url));
const run = (...args) => promisify(execFile)(process.execPath, [CLI_BIN, ...args]);

test("CLI passes ordering, parent job, and overlap options", async () => {
  const target = ["--url", "https://example.test/h", "--dry-run", "--json"];
  const job = JSON.parse((await run("jobs", "create", ...target, "--ordering-key", "customer-42", "--parent-job-id", "job_1")).stdout);
  assert.deepEqual(job.payload, { url: "https://example.test/h", ordering_key: "customer-42", parent_job_id: "job_1" });
  const schedule = ["schedules", "create", ...target, "--type", "cron", "--expression", "rate(1 hour)", "--overlap-policy"];
  assert.equal(JSON.parse((await run(...schedule, "skip")).stdout).payload.overlap_policy, "skip");
  await assert.rejects(run(...schedule, "never"), /--overlap-policy must be/);
  await assert.rejects(run("jobs", "create", ...target, "--ordering-key"), /--ordering-key requires a value/);
});

test("the listen command forwards the exact payload with a valid signature", { timeout: 30_000 }, async (t) => {
  const payload = '{ "amount": 1.0 }';
  let polls = 0;
  let deliver;
  const delivered = new Promise((done) => (deliver = done));
  const server = createServer((req, res) => {
    if (req.url === "/hook") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        res.writeHead(204).end();
        deliver({ headers: req.headers, body });
      });
      return;
    }
    assert.equal(req.headers.authorization, "Bearer test-key");
    if (req.url === "/v1/webhook-events/evt_1/payload") return res.end(payload);
    const events = polls++ === 0 ? [] : [{ id: "evt_1", event_type: "order.paid", created_at: new Date().toISOString() }];
    res.setHeader("Content-Type", "application/json").end(JSON.stringify({ events }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath, [CLI_BIN, "listen", "--forward-to", `${origin}/hook`, "--secret", "local-secret", "--api-url", origin, "--api-key", "test-key"], { stdio: "ignore" });
  t.after(() => {
    child.kill();
    server.closeAllConnections();
    server.close();
  });
  const { headers, body } = await delivered;
  assert.equal(body, payload);
  const signature = createHmac("sha256", "local-secret").update(`${headers["x-sendmq-timestamp"]}.${payload}`).digest("hex");
  assert.equal(headers["x-sendmq-signature"], `t=${headers["x-sendmq-timestamp"]},v1=${signature}`);
});

test("forward target stays on this computer", () => {
  assert.equal(resolveForwardTarget("3000"), "http://localhost:3000/");
  assert.equal(resolveForwardTarget("localhost:3000/hooks?x=1"), "http://localhost:3000/hooks?x=1");
  assert.equal(resolveForwardTarget("https://[::1]:8443/a"), "https://[::1]:8443/a");
  for (const value of ["", "https://example.com", "http://10.0.0.1", "http://localhost.example.com", "http://user:pass@localhost"]) {
    assert.throws(() => resolveForwardTarget(value));
  }
});

test("signatures match the documented delivery format", () => {
  const headers = deliveryHeaders({ id: "evt_1", event_type: "order.paid" }, '{"a":1}', "whsec_dGVzdC1rZXk=", 1_700_000_000_000);
  assert.equal(headers["X-SendMQ-Signature"], `t=1700000000,v1=${createHmac("sha256", "whsec_dGVzdC1rZXk=").update('1700000000.{"a":1}').digest("hex")}`);
  assert.equal(headers["webhook-signature"], `v1,${createHmac("sha256", "test-key").update('local_evt_1.1700000000.{"a":1}').digest("base64")}`);
});

test("forwards only new matching events, once and in order", async () => {
  const received = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push([req.headers["x-sendmq-event-id"], body]);
      res.writeHead(received.length === 1 ? 500 : 204).end();
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const at = (seconds) => new Date(1_800_000_000_000 + seconds * 1000).toISOString();
  const events = [{ id: "old", event_type: "order.paid", created_at: at(0) }];
  let polls = 0;
  const stop = new AbortController();
  const client = {
    listWebhookEvents: async () => {
      polls++;
      if (polls === 2) {
        events.unshift({ id: "a", event_type: "order.paid", created_at: at(1) }, { id: "skip", event_type: "user.created", created_at: at(1) });
        events.unshift({ id: "b", event_type: "order.paid", created_at: at(2) });
      }
      if (polls === 3) throw new SendMQAPIError(503, null, "GET", "/v1/webhook-events");
      // Committed late, with a time before the newest event already forwarded.
      if (polls === 4) events.splice(1, 0, { id: "late", event_type: "order.paid", created_at: at(1.5) });
      if (polls === 6) stop.abort();
      return { events: [...events] };
    },
    getWebhookEventPayload: async (id) => JSON.stringify({ id }),
  };
  const results = [];
  const errors = [];
  await listen(client, {
    target: `http://127.0.0.1:${server.address().port}/`, secret: newListenSecret(), eventTypes: ["order.paid"], intervalMs: 5,
    signal: stop.signal, onEvent: (event) => results.push(event), onError: (err) => errors.push(err),
  });
  server.close();
  assert.deepEqual(received, [["a", '{"id":"a"}'], ["b", '{"id":"b"}'], ["late", '{"id":"late"}']]);
  assert.deepEqual(results.map((r) => r.status), [500, 204, 204]);
  assert.equal(errors.length, 1);
});

test("a missing scope stops the listener", async () => {
  const client = {
    listWebhookEvents: async () => ({ events: [] }),
    getWebhookEventPayload: async () => "",
  };
  let calls = 0;
  client.listWebhookEvents = async () => {
    if (calls++ === 0) return { events: [] };
    throw new SendMQAPIError(403, { error: { code: "INSUFFICIENT_SCOPE", message: "missing" } }, "GET", "/v1/webhook-events");
  };
  await assert.rejects(listen(client, { target: "http://localhost:1/", secret: "s", intervalMs: 1 }), /INSUFFICIENT_SCOPE/);
});
