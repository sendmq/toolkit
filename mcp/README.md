# SendMQ Workspace MCP

`@sendmq/mcp` connects an MCP client to a SendMQ workspace over stdio. It runs in your client’s environment with a scoped API key and defaults to read-only tools.

## Quickstart

Use Node.js 20.9 or newer. Inject `SENDMQ_API_KEY` into the subprocess through your client’s secret settings. Grant `jobs:read`, `schedules:read`, `usage:read` or `ai:read` for the read tools you use.

```json
{
  "mcpServers": {
    "sendmq-workspace": {
      "command": "npx",
      "args": ["--yes", "--package=@sendmq/mcp@1.1.0", "sendmq-mcp"]
    }
  }
}
```

This configuration downloads the pinned npm version on first use. Once connected, ask your client to list recent failed jobs and show the HTTP attempts for one of them. The default API origin is `https://sendmq.com`. Set `SENDMQ_API_URL=http://localhost:8080` in the subprocess to use a local API.

## Configure tools

When running the server from this checkout, use `sendmq_diagnose_job` with a job ID and a `jobs:read` key to summarize delivery status, the latest attempt and retry timing. The summary omits destination URLs, headers, payloads, and receiver-provided text.

| Optional environment variable | Purpose |
| --- | --- |
| `SENDMQ_MCP_ENABLE_WRITES=true` | Exposes enqueue, publish and schedule tools. Each still requires the matching API-key scope. |
| `SENDMQ_MCP_ENABLE_AI_WRITES=true` | Exposes AI job and batch submission tools with an `ai:write` key. You can enable it independently of other write tools. |
| `SENDMQ_MCP_FOLLOW_UP_URL` | Exposes the follow-up tool when writes are enabled. Set this to an HTTPS endpoint you operate. |
| `SENDMQ_MCP_FOLLOW_UP_TOKEN` | Supplies bearer authentication to the configured follow-up endpoint when it requires a token. |

Use a separate, narrowly scoped workspace key for each integration. The hosted [SendMQ documentation MCP](https://sendmq.com/mcp) uses Streamable HTTP and can be used without workspace credentials.

To limit an agent's HTTP jobs to specific hosts, create a key with **Allowed destination hosts** in the Console and set it as `SENDMQ_API_KEY`. This key supports HTTP enqueue and reads covered by its scopes. The SendMQ API enforces the same allowlist for all clients. [API key destination allowlist](https://sendmq.com/docs)

## AI jobs and batches

| Task | Tool | Required scope |
| --- | --- | --- |
| Read a job result or batch progress | `sendmq_get_ai_run` | `ai:read` |
| Read batch item results by page | `sendmq_list_ai_batch_results` | `ai:read` |
| Trace inference, callback enqueue, and HTTP attempts together | `sendmq_inspect_ai_delivery` | `ai:read` and `jobs:read` |
| Submit a billable job or batch | `sendmq_submit_ai_job`, `sendmq_submit_ai_batch` | `ai:write` and `SENDMQ_MCP_ENABLE_AI_WRITES=true` |

To try the delivery trace, ask your client “Did AI job `aij_…` finish, and did its callback reach the endpoint?” Replace the example ID with a real job from your workspace. The trace includes status and HTTP attempt metadata.

Configure the model provider before submitting work. Confirm the model, data, billing mode, cost limits, and callback in your MCP client. If you retry a submission, reuse the original arguments and idempotency key.

## Documentation

- [MCP setup and workspace configuration](https://sendmq.com/docs/mcp)
- [API reference](https://sendmq.com/docs#endpoints)

## Development

Run `npm ci` in this directory and point your MCP client at the absolute path to `sendmq-mcp.mjs` with `node` as its command. Run `npm test` and `npm pack` here to verify and build the package.

SendMQ is available under the [MIT License](LICENSE).
