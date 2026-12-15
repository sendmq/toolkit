import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { SendMQCLIClient } from "../../cli/src/client.mjs";

export async function sendCatalogSample(api, { app, endpoint, eventType, key }) {
  if (![app, endpoint, eventType, key].every((value) => typeof value === "string" && value.trim())) {
    throw new Error("Provide the sandbox application, endpoint, event type, and idempotency key.");
  }
  const base = `/v1/webhook-applications/${encodeURIComponent(app)}`;
  const cursors = new Set();
  let suffix = "";
  for (let page = 0; page < 100; page++) {
    const catalog = await api(`${base}/catalog${suffix}`);
    if (catalog.event_types.some(({ name }) => name === eventType)) {
      const result = await api(`${base}/endpoints/${encodeURIComponent(endpoint)}/test`, {
        method: "POST", body: { event_type: eventType }, idempotencyKey: key,
      });
      return { event_id: result.event_id, job_ids: result.deliveries.map(({ id }) => id) };
    }
    if (!catalog.next_after) throw new Error("Event type is not present in the sandbox catalog.");
    if (cursors.has(catalog.next_after)) break;
    cursors.add(catalog.next_after);
    suffix = `?${new URLSearchParams({ after: catalog.next_after })}`;
  }
  throw new Error("Catalog pagination did not complete.");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [app, endpoint, eventType] = process.argv.slice(2);
    const apiKey = process.env.SENDMQ_SANDBOX_KEY;
    if (!apiKey) throw new Error("Set SENDMQ_SANDBOX_KEY.");
    const client = new SendMQCLIClient({ apiKey, baseURL: process.env.SENDMQ_API_URL });
    console.log(JSON.stringify(await sendCatalogSample(client.request.bind(client), { app, endpoint, eventType, key: randomUUID() })));
  } catch {
    console.error("Sandbox sample failed. Check the sandbox key, IDs, and event type.");
    process.exitCode = 1;
  }
}
