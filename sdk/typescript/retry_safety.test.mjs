import assert from "node:assert/strict";
import { test } from "node:test";
import { SendMQ } from "./dist/index.js";

// Retrying a non-idempotent POST on an ambiguous 5xx duplicates the resource (a second
// schedule, workflow version, portal link, or checkout session). Only endpoints that
// honour Idempotency-Key are retried automatically.
test("SDK does not retry POSTs that are not idempotent", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ error: { code: "INTERNAL_ERROR", message: "maybe committed" } }, { status: 503 });
  });

  const client = new SendMQ({ apiKey: "test-key", maxRetries: 3, initialRetryDelayMs: 1 });
  await assert.rejects(client.schedules.create({ url: "https://example.test/job", schedule_type: "cron", expression: "rate(1 hour)" }));
  assert.equal(calls, 1, "a non-idempotent POST must not be retried");

  calls = 0;
  await assert.rejects(client.webhooks.createApplication({ name: "app", external_id: "ext" }));
  assert.equal(calls, 1, "creating a webhook application must not be retried");

  calls = 0;
  await assert.rejects(client.workflow({ id: "wf", version: 2 }).register());
  assert.equal(calls, 1, "registering a workflow version must not be retried");
});

test("SDK retries POSTs that honour Idempotency-Key", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) return Response.json({ error: { code: "INTERNAL_ERROR" } }, { status: 503 });
    return Response.json({ id: "job_ok", status: "pending" });
  });

  const client = new SendMQ({ apiKey: "test-key", maxRetries: 2, initialRetryDelayMs: 1 });
  const res = await client.jobs.create({ url: "https://example.test/job" });
  assert.equal(res.id, "job_ok");
  assert.equal(calls, 2, "an idempotent POST is retried");
});

test("SDK retries timeouts for idempotent requests only", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    }
    return Response.json({ id: "job_ok" });
  });

  const client = new SendMQ({ apiKey: "test-key", maxRetries: 2, initialRetryDelayMs: 1 });
  const res = await client.jobs.get("job_1");
  assert.equal(res.id, "job_ok");
  assert.equal(calls, 2, "a timed-out idempotent request is retried");
});

test("SDK retries 429 Too Many Requests even on non-idempotent POSTs", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "slow down" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "0" },
      });
    }
    return Response.json({ id: "sch_ok", status: "active" });
  });

  const client = new SendMQ({ apiKey: "test-key", maxRetries: 2, initialRetryDelayMs: 1 });
  const res = await client.schedules.create({
    url: "https://example.test/job",
    schedule_type: "cron",
    expression: "rate(1 hour)",
  });
  assert.equal(res.id, "sch_ok");
  assert.equal(calls, 2, "429 is rejected before execution and must be retried even for non-idempotent POSTs");
});
