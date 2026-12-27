# SendMQ TypeScript SDK

`@sendmq/sdk` is the server-side JavaScript and TypeScript client for SendMQ. Use it to queue background HTTP jobs, publish signed webhooks, schedule requests, and submit asynchronous AI work. The package ships as ESM with TypeScript declarations and requires Node.js 22 or newer.

## Install

```sh
npm install @sendmq/sdk
```

## Quickstart

Create a workspace key with `jobs:write` and `jobs:read` in the [SendMQ Console](https://sendmq.com/console). Set it as `SENDMQ_API_KEY` and set `SENDMQ_TARGET_URL` to an HTTPS endpoint you operate.

```ts
import { SendMQ } from "@sendmq/sdk";

const { SENDMQ_API_KEY, SENDMQ_TARGET_URL } = process.env;
if (!SENDMQ_API_KEY || !SENDMQ_TARGET_URL) {
  throw new Error("Set SENDMQ_API_KEY and SENDMQ_TARGET_URL");
}

const sendmq = new SendMQ({ apiKey: SENDMQ_API_KEY });
const job = await sendmq.jobs.create(
  { url: SENDMQ_TARGET_URL, method: "POST", body: { order_id: "123" } },
  { idempotencyKey: "order-123" },
);
console.log(job.id, (await sendmq.jobs.get(job.id)).status);
```

A job ID means SendMQ accepted the request for asynchronous delivery. Call `sendmq.jobs.attempts(job.id)` to inspect its HTTP attempts. Completed attempts may include a retry decision and a request ID supplied by the receiving endpoint. If a submission times out, retry with the same request and idempotency key.

## API methods and scopes

| API | Methods and scopes |
| --- | --- |
| Jobs | `jobs.create` with `jobs:write`. `jobs.list`, `jobs.get` and `jobs.attempts` with `jobs:read`. Use a nonempty `next_page_cursor` as `before` for the next page. |
| Schedules | `schedules.create` with `schedules:write`. `schedules.list` and `schedules.get` with `schedules:read`. |
| Signed webhooks | `webhooks.publishEvent` for workspace-wide events and `webhooks.publish` for application-scoped events, both with `webhooks:write`. |
| AI jobs and batches | `ai.jobs.create` and `ai.batches.create` with `ai:write`. `ai.jobs.get`, `ai.batches.get` and `ai.batches.results` with `ai:read`. |
| Workflows and webhook applications | The SDK also exposes durable workflows and webhook application management. See the API reference for endpoint scopes. |

## Publish an event or create a schedule

```ts
// Publish to existing endpoints subscribed to invoice.paid.
await sendmq.webhooks.publishEvent(
  { event_type: "invoice.paid", payload: { invoice_id: "inv_123" } },
  { idempotencyKey: "invoice-paid-inv_123" },
);

// Save a paused schedule to review before turning it on in the Console.
await sendmq.schedules.create({
  schedule_type: "cron",
  expression: "cron(0 9 * * ? *)",
  timezone: "Asia/Jakarta",
  url: "https://your-service.example/tasks/reconcile",
  status: "paused",
});
```

## Control order and overlap

```ts
// Jobs with the same ordering key are delivered one at a time.
const invoice = await sendmq.jobs.create({ url: "https://your-service.example/invoice", ordering_key: "customer-42" });

// This job starts after its parent succeeds and is canceled if the parent fails. jobs.get reports the wait in waiting_reason.
await sendmq.jobs.create({ url: "https://your-service.example/receipt", parent_job_id: invoice.id });
```

Delivery remains at least once, so keep receivers idempotent. For schedules, set `overlap_policy` to `allow`, `skip`, or `queue` to choose what happens when the previous run is still active.

## Submit an AI job and inspect its callback

Configure an OpenAI key and rates for your chosen model in the workspace first. Set `SENDMQ_AI_MODEL` to the model in `openai/<model>` form and `SENDMQ_CALLBACK_URL` to your HTTPS callback endpoint. This BYOK example sets a budget of 1,000 microdollars for estimated provider costs based on those rates.

```ts
const { SENDMQ_AI_MODEL, SENDMQ_CALLBACK_URL } = process.env;
if (!SENDMQ_AI_MODEL || !SENDMQ_CALLBACK_URL) {
  throw new Error("Set SENDMQ_AI_MODEL and SENDMQ_CALLBACK_URL");
}
const run = await sendmq.ai.jobs.create({
  model: SENDMQ_AI_MODEL,
  prompt: "Classify the sample text 'receipt requested' as billing or support.",
  max_output_tokens: 32,
  max_cost_microusd: 1_000,
  callback_url: SENDMQ_CALLBACK_URL,
}, { idempotencyKey: "example-classification-001" });

const current = await sendmq.ai.jobs.get(run.id);
console.log(current.id, current.status);
if (current.callback?.job_id) {
  // Requires the jobs:read scope in addition to ai:read.
  const delivery = await sendmq.jobs.get(current.callback.job_id);
  console.log(delivery.id, delivery.status);
}
```

Repeat the reads after inference completes. The callback contains the AI job ID and status. Use the AI job endpoint to retrieve the model output. For a single view of inference and callback attempts, open **AI Delivery** in the [SendMQ Console](https://sendmq.com/console?tab=ai-delivery).

## Configuration and errors

Pass `baseURL: "http://localhost:8080"` to connect to the local Go API. Keep workspace keys in a server process and supply only the scopes your application uses. Failed HTTP responses throw `SendMQError` with the HTTP `status` and the parsed `response` when it is JSON.

## Documentation

- [API reference](https://sendmq.com/docs#endpoints)
- [OpenAPI contract](https://sendmq.com/docs/openapi.yaml)

## Development

Run `npm ci`, `npm test`, and `npm pack` in `sdk/typescript/`. To test the tarball in another application, pass its path to `npm install`.

SendMQ is available under the [MIT License](LICENSE).

## Candidate preview and retry preset APIs

When the API origin enables the respective capabilities, call `client.webhooks.previewIngress(sourceID, payload)` to evaluate source rules or `client.schedules.previewBackfill(scheduleID, { scheduled_at })` to inspect a past occurrence. Neither call queues work. Use `client.webhooks.setEndpointRetryPreset(endpointID, "extended", applicationID)` to update retry behavior on new deliveries. Omit `applicationID` for legacy workspace endpoints and pass `""` to restore the default.
