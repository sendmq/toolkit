import assert from "node:assert/strict";
import { test } from "node:test";
import { demonstrateTopic } from "./webhook-topics/run.mjs";

test("topic recipe subscribes both endpoints, checks replay and pauses one subscription", async () => {
  const requests = [];
  const first = { event_id: "evt_first", deliveries: [{ id: "job_a", endpoint_id: "whk_a" }, { id: "job_b", endpoint_id: "whk_b" }] };
  const second = { event_id: "evt_second", deliveries: [{ id: "job_c", endpoint_id: "whk_a" }] };
  const publishResults = [first, first, second];
  const api = async (path, options) => {
    requests.push([path, options]);
    return path.endsWith("/publish") ? publishResults.shift() : {};
  };
  await demonstrateTopic(api, { app: "app_fixture", topic: "top_fixture", first: "whk_a", second: "whk_b", run: "demo" });
  const prefix = "/v1/webhook-applications/app_fixture/topics/top_fixture";
  assert.deepEqual(requests.map(([path, { method }]) => [path, method]), [
    [`${prefix}/subscriptions`, "POST"], [`${prefix}/subscriptions`, "POST"],
    [`${prefix}/publish`, "POST"], [`${prefix}/subscriptions/whk_b`, "PATCH"],
    [`${prefix}/publish`, "POST"], [`${prefix}/publish`, "POST"],
    [`${prefix}/subscriptions/whk_b`, "PATCH"],
  ]);
  assert.equal(requests[2][1].idempotencyKey, requests[4][1].idempotencyKey);
  assert.notEqual(requests[4][1].idempotencyKey, requests[5][1].idempotencyKey);
  assert.deepEqual(requests[6][1].body, { paused: false });
});
