# SendMQ CLI

`@sendmq/cli` manages background jobs, signed webhooks, and schedules from a terminal or CI workflow. Use `sendmq.yaml` to preview and apply workspace configuration.

Requires **Node.js 20.9** or newer.

## Install

Run directly without installing:

```bash
npx @sendmq/cli --help
```

Or install globally:

```bash
npm install -g @sendmq/cli
sendmq --help
```

## Quickstart

Create a scoped workspace API key in the [SendMQ Console](https://sendmq.com/console) and set `SENDMQ_API_KEY` in your shell. Set any environment variables referenced in your configuration before running `validate`, `diff`, or `apply`.

```bash
npx @sendmq/cli init
npx @sendmq/cli validate
npx @sendmq/cli diff
npx @sendmq/cli apply --dry-run
```

Review the plan, then run `npx @sendmq/cli apply` to make the changes. Use `--json` for machine-readable command output. Keep JSON output from declarative commands private when configuration contains secrets.

## Configuration and scopes

| Variable | Purpose |
| --- | --- |
| `SENDMQ_API_KEY` | Scoped workspace API key (or pass `--api-key`). |
| `SENDMQ_API_URL` | Optional API base URL override (defaults to `https://sendmq.com`; use `http://localhost:8080` for local dev). |

Grant only the scopes your workflow needs:

| Command group | Required scopes |
| --- | --- |
| `jobs list`, `jobs get`, `jobs attempts`, `jobs diagnose` | `jobs:read` |
| `jobs create`, `jobs retry`, `jobs cancel` | `jobs:write` |
| `schedules list`, `schedules get`, `diff` (schedules) | `schedules:read` |
| `schedules create`, `schedules delete`, `schedules run-once` | `schedules:write` |
| `webhooks endpoints list`, `diff` (endpoints) | `webhooks:read` |
| `webhooks deliver`, `webhooks endpoints create/delete/test` | `webhooks:write` |
| `listen` | `webhooks:read` and `webhooks:payload-read` explicitly granted |
| `apply` | Read and write scopes for the resources in the plan. A dry run requires the read scopes. |

## Receive webhooks on your computer

```bash
npx @sendmq/cli listen --forward-to localhost:3000/webhooks --event-type invoice.paid
```

`listen` checks for new workspace events about every two seconds and forwards each one once to a local address. It prints a signing secret for the session. Set it in your local app, or pass your own with `--secret`. Forwarding does not change the original deliveries or use your quota. Failed local requests are reported and not retried. Events of webhook applications are included. Stop with Ctrl+C.

The key needs `webhooks:payload-read` because event payloads can contain customer data. Use a key for a test workspace.

## Declarative configuration

```yaml
# yaml-language-server: $schema=https://sendmq.com/schemas/sendmq.v1.json
version: 1

schedules:
  - name: nightly-reconciliation
    schedule_type: cron
    expression: "cron(0 2 * * ? *)"
    timezone: Asia/Jakarta
    url: "${APP_BASE_URL}/api/jobs/reconcile"
    method: POST
    status: active
    retry:
      max_attempts: 5

webhook_endpoints:
  - name: billing-receiver
    url: "${APP_BASE_URL}/api/webhooks/sendmq"
    enabled: true
    event_types:
      - "invoice.paid"
```

- Supports `${ENV_VAR}` and `${ENV_VAR:-default}` interpolation.
- `sendmq init --format json` generates `sendmq.json` with `$schema` attached.
- `sendmq validate` checks syntax, required env vars, and schema locally without network calls.
- `sendmq diff` previews creates, updates, and unchanged resources without mutating your workspace.
- `sendmq apply --dry-run` verifies execution without calling write APIs.
- An explicit `id` binds an entry to an existing resource in the selected workspace. A missing or repeated ID stops planning before any writes. Omit the ID to match by URL (and preferably by expression for schedules) or create a resource when there is no match.
- Pass `--prune` only when you explicitly want to cancel/delete remote resources not listed in `sendmq.yaml`.

## Common commands

```bash
# Enqueue an idempotent HTTP job
npx @sendmq/cli jobs create \
  --url https://api.example.com/hooks/rebuild \
  --method POST \
  --body '{"deploy_id":"dep_123"}' \
  --idempotency-key deploy:dep_123 \
  --json

# Inspect and retry failed jobs
npx @sendmq/cli jobs list --status failed --limit 10 --json
npx @sendmq/cli jobs list --tag payments --status failed --json
npx @sendmq/cli jobs create --url https://receiver.example/jobs --tag payments --tag reconciliation --metadata '{"invoice_id":"inv-42"}' --dry-run --json
npx @sendmq/cli jobs attempts job_123 --json
npx @sendmq/cli jobs retry job_123 --json

# Deliver jobs that share a key in order, or wait for a parent job
npx @sendmq/cli jobs create --url https://api.example.com/hooks/invoice --ordering-key customer-42 --json
npx @sendmq/cli jobs create --url https://api.example.com/hooks/report --parent-job-id job_123 --json

# Manage schedules. --overlap-policy accepts allow, skip, or queue
npx @sendmq/cli schedules list --json
npx @sendmq/cli schedules create \
  --url https://api.example.com/jobs/nightly \
  --type cron \
  --expression "cron(0 2 * * ? *)" \
  --timezone Asia/Jakarta \
  --status paused \
  --json
npx @sendmq/cli schedules run-once sch_123 --json

# Publish webhooks & test endpoints
npx @sendmq/cli webhooks deliver \
  --event-type deploy.succeeded \
  --payload '{"sha":"abc123"}' \
  --idempotency-key deploy:abc123 \
  --json
npx @sendmq/cli webhooks endpoints list --json
npx @sendmq/cli webhooks endpoints test ep_123 --json
```

## Documentation

Run `sendmq jobs diagnose JOB_ID` to get the job status, attempt count, latest HTTP outcome and next retry time when available. Add `--json` for structured output. The summary omits destination URLs, headers, payloads, and receiver-provided text. Try the [retry and idempotency example](../examples/retry-and-deduplication/README.md) from a Toolkit checkout.

- [CLI and GitHub Actions](https://sendmq.com/docs/cli)
- [Configuration schema](https://sendmq.com/schemas/sendmq.v1.json)
- [API reference](https://sendmq.com/docs#endpoints)

## Preview occurrences and inspect migration inventory

`sendmq schedules preview --type cron --expression 'cron(30 1 * * ? *)' --timezone America/New_York --limit 5 --json` calls the occurrence preview API using `schedules:read`. It does not schedule deliveries or check eligibility for backfill.

The following commands require their corresponding backend capabilities to be enabled on the API origin:

- `sendmq webhooks preview-ingress SOURCE_ID --payload '{"kind":"paid"}' --json` evaluates the stored filter and projection using an API key explicitly granted `webhooks:ingress-preview`.
- `sendmq schedules preview-backfill SCHEDULE_ID --scheduled-at 2026-11-01T05:30:00Z --json` checks one historical occurrence using `schedules:read`.
- `sendmq webhooks endpoints retry-preset ENDPOINT_ID --preset extended --json` updates the endpoint using `webhooks:write`. Use `default` to clear the preset. An explicit publish retry policy takes precedence.

Set `SVIX_SERVER_URL` to the API origin from your Svix environment and supply `SVIX_AUTH_TOKEN` through your environment. Run `sendmq migrate svix-inventory APP_ID --json` to list endpoint IDs, receiver origins, enabled state, and filter counts. Receiver paths, query strings, and provider credentials are omitted. The command makes only read requests and reports a result after pagination completes.

## Development

Run `npm test` and `npm pack` from the `cli/` directory.

SendMQ is available under the [MIT License](LICENSE).

## Preview a Svix migration

Run `sendmq migrate svix-preview snapshot.json --json` to compare saved endpoint snapshots and print the proposed enable, disable, or keep actions. The command also reads JSON from standard input when the filename is omitted. It does not contact either service or change endpoint state.

The snapshot contains `source` (Svix endpoints), `target` (SendMQ endpoints in a dedicated application), and `mapping` (Svix endpoint ID to SendMQ endpoint ID). Keep only endpoint IDs, URLs, enabled state, event filters, and any source channel, rate-limit, or transformation settings. The preview checks compatible receiver URLs and filters and prints only endpoint IDs and actions. Keep snapshots private if receiver URLs contain sensitive query values.
