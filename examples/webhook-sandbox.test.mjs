import assert from "node:assert/strict";
import { test } from "node:test";
import { sendCatalogSample } from "./webhook-sandbox/run.mjs";

test("sandbox sample looks up the catalog and sends only a matching test delivery", async () => {
  const requests = [];
  const api = async (path, options) => {
    requests.push([path, options]);
    if (path.endsWith("/catalog")) return { event_types: [], next_after: "invoice.created" };
    if (path.includes("?after=")) return { event_types: [{ name: "invoice.paid" }] };
    return { event_id: "evt_fixture", deliveries: [{ id: "job_fixture" }] };
  };
  const input = { app: "app_sandbox", endpoint: "whk_sandbox", eventType: "invoice.paid", key: "fixture" };
  assert.deepEqual(await sendCatalogSample(api, input), { event_id: "evt_fixture", job_ids: ["job_fixture"] });
  const base = "/v1/webhook-applications/app_sandbox";
  assert.deepEqual(requests, [[`${base}/catalog`, undefined], [`${base}/catalog?after=invoice.created`, undefined],
    [`${base}/endpoints/whk_sandbox/test`, { method: "POST", body: { event_type: "invoice.paid" }, idempotencyKey: "fixture" }]]);
  requests.length = 0;
  await assert.rejects(sendCatalogSample(api, { ...input, eventType: "unknown" }), /not present/i);
  assert.ok(requests.every(([, options]) => options === undefined));
});
