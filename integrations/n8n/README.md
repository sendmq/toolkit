# SendMQ node for n8n

Use [SendMQ](https://sendmq.com) in your n8n workflows. SendMQ accepts an HTTP request, delivers it to your URL, retries when delivery does not succeed, and records every attempt. With this node you can queue jobs, create schedules, and publish signed webhooks.

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Usage](#usage) · [Example workflow](#example-workflow) · [Upgrade from n8n-nodes-sendmq](#upgrade-from-n8n-nodes-sendmq)

## Installation

On self-hosted n8n, open **Settings > Community nodes**, select **Install**, and enter `@sendmq/n8n-nodes-sendmq`. See the [n8n installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for other methods.

If you install with npm in queue mode, install the package on every worker that runs the workflow.

## Credentials

1. Sign in to the [SendMQ Console](https://sendmq.com/console) and create an API key with the scopes for the operations you use.
2. In n8n, create a **SendMQ API** credential and paste the key. n8n checks the key when you save it.

If your workflows call a fixed set of hosts, use a key restricted to those destinations.

## Operations

| Resource | Operation | Result | API key scope |
| --- | --- | --- | --- |
| Job | Enqueue | Queues an HTTP request and returns the job ID | `jobs:write` |
| Job | Get | Returns the status and details of a job | `jobs:read` |
| Job | Get Attempts | Returns the HTTP status and timing of each attempt | `jobs:read` |
| Job | Cancel | Stops a pending or retrying job | `jobs:write` |
| Schedule | Create | Calls a URL once at a set time or on a recurring schedule | `schedules:write` |
| Webhook | Publish | Sends a signed event to every matching endpoint | `webhooks:write` |
| Webhook | Get Delivery | Returns the status and attempts of a delivery | `webhooks:read` |
| Webhook | Replay Delivery | Sends a delivery again | `webhooks:write` |

You can also attach the node to an n8n AI Agent as a tool.

## Usage

**Queue a request.** Select **Job > Enqueue** and enter the target URL, method, and JSON body. The node returns as soon as SendMQ accepts the job. Pass the returned `id` to **Get** or **Get Attempts** to check the delivery.

**Avoid duplicate jobs.** Set **Idempotency Key** to a stable value from your input, such as `{{ $json.order_id }}`. If the workflow runs again with the same key and request, SendMQ returns the original job. This also makes it safe to turn on **Retry On Fail** for the node.

**Create a schedule.** Use `rate(1 hour)` or `cron(0 12 * * ? *)` for a recurring schedule, or a time such as `2027-01-31T09:00:00Z` for a one-time schedule.

**Replay a webhook.** **Publish** returns a `deliveries` array. Use the `id` of an entry, which starts with `job_`, as the **Delivery Job ID**.

**Handle errors.** The node stops on the first item that does not succeed. To keep processing the other items, set **On Error** to continue in the node settings.

## Example workflow

Import [workflow.json](https://github.com/sendmq/toolkit/blob/main/examples/n8n-node/workflow.json) to queue a job and read its delivery attempts. The [example guide](https://github.com/sendmq/toolkit/blob/main/examples/n8n-node/README.md) has the setup steps.

## Upgrade from n8n-nodes-sendmq

This package replaces `n8n-nodes-sendmq`. The existing operations, parameter names, and the **SendMQ API** credential type are the same. n8n identifies a node by its package name, so existing workflows keep using the old package until you change them:

1. Install `@sendmq/n8n-nodes-sendmq`.
2. Export the workflow and replace `"type": "n8n-nodes-sendmq.sendMq"` with `"type": "@sendmq/n8n-nodes-sendmq.sendMq"`.
3. Import the workflow, check the credential in each SendMQ node, and run it.
4. Uninstall `n8n-nodes-sendmq` when no workflow uses it.

Both packages can be installed during the change. n8n then logs that the `sendMqApi` credential type already exists and uses the definition from one of them. The definitions are compatible, and your saved credentials keep working.

## Compatibility

Tested with n8n 2.50.20. The package has no runtime dependencies.

## Development

```sh
npm ci --ignore-scripts
npm run lint
npm run build
npm test
```

`npm run dev` starts a local n8n with the node loaded.

## Resources

- [SendMQ documentation](https://sendmq.com/docs)
- [n8n community nodes](https://docs.n8n.io/integrations/community-nodes/)
- [Report an issue](https://github.com/sendmq/toolkit/issues)

## License

[MIT](LICENSE)
