import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { SendMQ, SendMQError, verifyWebhookSignature } from "./dist/index.js";

test("the SDK sends authenticated requests for the core SendMQ API", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: new URL(url), ...options });
    if (url.endsWith("/jobs/job_missing")) {
      return Response.json({ error: { code: "JOB_NOT_FOUND" } }, { status: 404 });
    }
    return Response.json({ id: "job_test", next_page_cursor: "next,page" });
  });
  const client = new SendMQ({ apiKey: "test-key", baseURL: "http://localhost:8080/" });
  const job = { url: "https://example.test/tasks", body: { task: "reconcile" }, tags: ["payments"], metadata: { invoice_id: "inv-42" } };
  const submitted = await client.jobs.create(job, { idempotencyKey: "run-1" });
  assert.equal(submitted.id, "job_test");
  assert.equal(requests[0].url.href, "http://localhost:8080/v1/jobs");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].headers.get("authorization"), "Bearer test-key");
  assert.equal(requests[0].headers.get("idempotency-key"), "run-1");
  assert.deepEqual(JSON.parse(requests[0].body), job);

  const page = await client.jobs.list({ status: "expired", ticket_id: undefined, q: "outbound + invoice", tag: "payments", limit: 2 });
  await client.jobs.list({ before: page.next_page_cursor });
  assert.deepEqual(Object.fromEntries(requests[1].url.searchParams), { status: "expired", q: "outbound + invoice", tag: "payments", limit: "2" });
  assert.equal(requests[2].url.searchParams.get("before"), "next,page");
  await client.jobs.get(submitted.id);
  await client.jobs.attempts(submitted.id);
  assert.equal(requests[3].url.pathname, "/v1/jobs/job_test");
  assert.equal(requests[4].url.pathname, "/v1/jobs/job_test/attempts");

  const schedule = { url: job.url, schedule_type: "cron", expression: "rate(1 hour)", status: "paused" };
  await client.schedules.create(schedule);
  await client.schedules.list();
  await client.schedules.get("sch_example");
  assert.deepEqual(requests.slice(5, 8).map(({ url, method }) => [url.pathname, method ?? "GET"]), [
    ["/v1/schedules", "POST"],
    ["/v1/schedules", "GET"],
    ["/v1/schedules/sch_example", "GET"],
  ]);
  assert.deepEqual(JSON.parse(requests[5].body), schedule);

  const event = { event_type: "invoice.paid", payload: { invoice_id: "inv_123" } };
  await client.webhooks.publishEvent(event, { idempotencyKey: "evt-1" });
  await client.webhooks.publish("app_123", event);
  assert.equal(requests[8].url.pathname, "/v1/webhooks/deliver");
  assert.equal(requests[8].headers.get("idempotency-key"), "evt-1");
  assert.deepEqual(JSON.parse(requests[8].body), event);
  assert.equal(requests[9].url.pathname, "/v1/webhook-applications/app_123/deliver");

  await assert.rejects(client.jobs.get("job_missing"), (error) => {
    assert.ok(error instanceof SendMQError);
    assert.equal(error.status, 404);
    assert.equal(error.message, "SendMQ job request failed with HTTP 404");
    assert.deepEqual(error.response, { error: { code: "JOB_NOT_FOUND" } });
    return true;
  });
});

test("SDK sends candidate preview and retry preset requests to their scoped routes", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push([new URL(url).pathname, options.method, JSON.parse(options.body)]);
    return Response.json({});
  });
  const client = new SendMQ({ apiKey: "test-key" });
  const payload = { invoice: "inv_fixture" };
  const scheduledAt = "2026-11-01T05:30:00Z";
  await client.webhooks.previewIngress("src_fixture", payload);
  await client.schedules.previewBackfill("sch_fixture", { scheduled_at: scheduledAt });
  await client.webhooks.setEndpointRetryPreset("whk_fixture", "extended");
  await client.webhooks.setEndpointRetryPreset("whk_fixture", "");
  assert.deepEqual(requests, [
    ["/v1/webhook-ingress/src_fixture/preview", "POST", payload],
    ["/v1/schedules/sch_fixture/backfill/preview", "POST", { scheduled_at: scheduledAt }],
    ["/v1/webhook-endpoints/whk_fixture", "PATCH", { retry_preset: "extended" }],
    ["/v1/webhook-endpoints/whk_fixture", "PATCH", { retry_preset: "" }],
  ]);
});

test("SDK sends ordering, parent job, and overlap fields", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: new URL(url), ...options });
    return Response.json({ id: "job_test", jobs: [] });
  });
  const client = new SendMQ({ apiKey: "test-key" });
  const job = { url: "https://example.test/tasks", ordering_key: "customer-42", parent_job_id: "job_parent" };
  const schedule = { url: job.url, schedule_type: "cron", expression: "rate(1 hour)", overlap_policy: "skip" };
  await client.jobs.create(job);
  await client.schedules.create(schedule);
  await client.jobs.list({ parent_job_id: "job_parent" });
  assert.deepEqual(JSON.parse(requests[0].body), job);
  assert.deepEqual(JSON.parse(requests[1].body), schedule);
  assert.equal(requests[2].url.searchParams.get("parent_job_id"), "job_parent");
});

test("SDK requests disable redirects and enforce a deadline", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.signal.aborted, false);
    return Response.json({ id: "job_test" });
  });
  const client = new SendMQ({ apiKey: "test-key" });
  await client.jobs.get("job_test");
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("SDK auto-generates stable Idempotency-Key and retries 429/5xx honoring Retry-After", async (t) => {
  const seenKeys = [];
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    calls++;
    seenKeys.push(options.headers.get("idempotency-key"));
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "slow down" } }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "0" },
      });
    }
    if (calls === 2) {
      return Response.json({ error: { code: "INTERNAL_ERROR", message: "transient" } }, { status: 503 });
    }
    return Response.json({ id: "job_retried", status: "pending" });
  });

  const client = new SendMQ({ apiKey: "test-key", maxRetries: 3, initialRetryDelayMs: 1 });
  const res = await client.jobs.create({ url: "https://example.test/hook" });
  assert.equal(res.id, "job_retried");
  assert.equal(calls, 3);
  assert.ok(seenKeys[0] && seenKeys[0].length > 10, "expected auto-generated Idempotency-Key");
  assert.equal(seenKeys[0], seenKeys[1], "retry 1 must reuse the exact same Idempotency-Key");
  assert.equal(seenKeys[1], seenKeys[2], "retry 2 must reuse the exact same Idempotency-Key");
});

test("SendMQError exposes structured code, requestId, and validation details", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "url is required",
          request_id: "req_abc",
          details: [{ field: "url", code: "required", message: "url is required" }],
        },
      },
      { status: 400 },
    ),
  );
  const client = new SendMQ({ apiKey: "test-key", maxRetries: 2, initialRetryDelayMs: 1 });
  await assert.rejects(client.jobs.create({ url: "" }), (err) => {
    assert.ok(err instanceof SendMQError);
    assert.equal(err.code, "VALIDATION_ERROR");
    assert.equal(err.requestId, "req_abc");
    assert.deepEqual(err.details, [{ field: "url", code: "required", message: "url is required" }]);
    return true;
  });
});

test("verifyWebhookSignature validates both Standard Webhooks and X-SendMQ-Signature headers", async () => {
  const secret = "whsec_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const payload = JSON.stringify({ event: "invoice.paid" });
  const nowSec = 1770000000;
  const nowDate = new Date(nowSec * 1000);

  // Legacy X-SendMQ-Signature
  const hexSig = createHmac("sha256", secret).update(`${nowSec}.${payload}`).digest("hex");
  assert.equal(
    await verifyWebhookSignature({
      secret,
      payload,
      headers: { "x-sendmq-signature": `t=${nowSec},v1=${hexSig}` },
      now: nowDate,
    }),
    true,
  );

  // Standard Webhooks headers
  const stdKey = Buffer.from(secret.slice("whsec_".length), "base64");
  const b64Sig = createHmac("sha256", stdKey).update(`dlv_1.${nowSec}.${payload}`).digest("base64");
  assert.equal(
    await verifyWebhookSignature({
      secret,
      payload,
      headers: {
        "webhook-id": "dlv_1",
        "webhook-timestamp": String(nowSec),
        "webhook-signature": `v1,${b64Sig}`,
      },
      now: nowDate,
    }),
    true,
  );

  // Tampered payload rejected
  assert.equal(
    await verifyWebhookSignature({
      secret,
      payload: `{"event":"tampered"}`,
      headers: {
        "webhook-id": "dlv_1",
        "webhook-timestamp": String(nowSec),
        "webhook-signature": `v1,${b64Sig}`,
      },
      now: nowDate,
    }),
    false,
  );
});

test("verifyWebhookSignature rejects malformed hex, non-integer timestamps, and empty whsec_ secret", async () => {
  const secret = "whsec_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const payload = JSON.stringify({ event: "invoice.paid" });
  const nowSec = 1770000000;
  const nowDate = new Date(nowSec * 1000);

  // 1. Empty effective secret ("whsec_") must return false rather than throwing DataError.
  const emptyKeySig = createHmac("sha256", Buffer.alloc(0)).update(`dlv_1.${nowSec}.${payload}`).digest("base64");
  assert.equal(
    await verifyWebhookSignature({
      secret: "whsec_",
      payload,
      headers: {
        "webhook-id": "dlv_1",
        "webhook-timestamp": String(nowSec),
        "webhook-signature": `v1,${emptyKeySig}`,
      },
      now: nowDate,
    }),
    false,
  );

  // 2. Non-hex characters in legacy v1 signature must be rejected even if parseInt() would coerce them.
  let hexTs = nowSec;
  let validHex = "";
  let idx = -1;
  while (idx === -1) {
    validHex = createHmac("sha256", secret).update(`${hexTs}.${payload}`).digest("hex");
    idx = Buffer.from(validHex, "hex").findIndex((b) => b <= 0x0f);
    if (idx === -1) hexTs++;
  }
  const nibble = Buffer.from(validHex, "hex")[idx].toString(16);
  const forgedHex = validHex.slice(0, idx * 2) + `${nibble}!` + validHex.slice(idx * 2 + 2);
  assert.equal(
    await verifyWebhookSignature({
      secret,
      payload,
      headers: { "x-sendmq-signature": `t=${hexTs},v1=${forgedHex}` },
      now: nowDate,
    }),
    false,
  );

  // 3. Non-integer timestamps (float, hex, scientific notation) must be rejected.
  const stdKey = Buffer.from(secret.slice("whsec_".length), "base64");
  const b64Sig = createHmac("sha256", stdKey).update(`dlv_1.${nowSec}.${payload}`).digest("base64");
  for (const badTs of [`${nowSec}.5`, `0x${nowSec.toString(16)}`, "1.77e9"]) {
    assert.equal(
      await verifyWebhookSignature({
        secret,
        payload,
        headers: {
          "webhook-id": "dlv_1",
          "webhook-timestamp": badTs,
          "webhook-signature": `v1,${b64Sig}`,
        },
        now: nowDate,
      }),
      false,
      `Standard Webhooks must reject non-integer timestamp ${badTs}`,
    );
    assert.equal(
      await verifyWebhookSignature({
        secret,
        payload,
        headers: { "x-sendmq-signature": `t=${badTs},v1=${validHex}` },
        now: nowDate,
      }),
      false,
      `Legacy signature must reject non-integer timestamp ${badTs}`,
    );
  }

  // 4. Unpadded custom secret falls back to raw UTF-8 bytes, matching Go base64.StdEncoding.
  const unpaddedSecret = "whsec_abcdef"; // length 6, not divisible by 4
  const rawUtf8Sig = createHmac("sha256", Buffer.from("abcdef", "utf8"))
    .update(`dlv_2.${nowSec}.${payload}`)
    .digest("base64");
  assert.equal(
    await verifyWebhookSignature({
      secret: unpaddedSecret,
      payload,
      headers: {
        "webhook-id": "dlv_2",
        "webhook-timestamp": String(nowSec),
        "webhook-signature": `v1,${rawUtf8Sig}`,
      },
      now: nowDate,
    }),
    true,
  );
});

test("SDK cancels retryable response bodies, sanitizes NaN options, and does not retry redirect/timeout errors", async (t) => {
  let cancelled = 0;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (calls === 1) {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`{"error":{"code":"RATE_LIMITED"}}`));
        },
        cancel() {
          cancelled++;
        },
      });
      return new Response(stream, { status: 429, headers: { "Retry-After": "0" } });
    }
    return Response.json({ id: "job_ok" });
  });

  const client = new SendMQ({ apiKey: "test-key", maxRetries: Number.NaN, initialRetryDelayMs: Number.NaN });
  const res = await client.jobs.get("job_ok");
  assert.equal(res.id, "job_ok");
  assert.equal(calls, 2);
  assert.equal(cancelled, 1, "retryable response body must be cancelled to avoid connection leaks");

  // Redirect errors must not be retried.
  let redirectCalls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    redirectCalls++;
    throw new TypeError("fetch failed: unexpected redirect");
  });
  const redirectClient = new SendMQ({ apiKey: "test-key", maxRetries: 3, initialRetryDelayMs: 1 });
  await assert.rejects(redirectClient.jobs.get("job_redirect"), /redirect/i);
  assert.equal(redirectCalls, 1, "redirect errors must not be retried");
});
