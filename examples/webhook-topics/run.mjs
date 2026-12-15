import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { SendMQCLIClient } from "../../cli/src/client.mjs";

export async function demonstrateTopic(api, { app, topic, first, second, run }) {
  if (![app, topic, first, second, run].every((id) => typeof id === "string" && /^[\w-]+$/.test(id)) || first === second) {
    throw new Error("Use an application, topic, two distinct endpoint IDs, and a run ID.");
  }
  const path = `/v1/webhook-applications/${app}/topics/${topic}`;
  const subscriptions = `${path}/subscriptions`;
  const publish = (id) => api(`${path}/publish`, {
    method: "POST", idempotencyKey: `${run}-${id}`, idempotent: true,
    body: { payload: { invoice: "inv_fixture" } },
  });
  const endpointIDs = (result) => result.deliveries.map(({ endpoint_id }) => endpoint_id).sort();
  for (const endpoint_id of [first, second]) {
    await api(subscriptions, { method: "POST", body: { endpoint_id } });
  }
  const initial = await publish("initial");
  assert.deepEqual(endpointIDs(initial), [first, second].sort());
  await api(`${subscriptions}/${second}`, { method: "PATCH", body: { paused: true } });
  try {
    const replay = await publish("initial");
    assert.equal(replay.event_id, initial.event_id);
    assert.deepEqual(replay.deliveries.map(({ id }) => id).sort(), initial.deliveries.map(({ id }) => id).sort());
    const afterPause = await publish("after-pause");
    assert.notEqual(afterPause.event_id, initial.event_id);
    assert.deepEqual(endpointIDs(afterPause), [first]);
    return { first_event_id: initial.event_id, after_pause_event_id: afterPause.event_id };
  } finally {
    await api(`${subscriptions}/${second}`, { method: "PATCH", body: { paused: false } });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [app, topic, first, second] = process.argv.slice(2);
    const client = new SendMQCLIClient({ apiKey: process.env.SENDMQ_API_KEY, baseURL: process.env.SENDMQ_API_URL });
    console.log(JSON.stringify(await demonstrateTopic(client.request.bind(client), { app, topic, first, second, run: randomUUID() })));
  } catch {
    console.error("Topic recipe failed. Check the workspace key, the empty topic, and both eligible endpoint IDs.");
    process.exitCode = 1;
  }
}
