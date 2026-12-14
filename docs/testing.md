# Test a Toolkit change

Use Node.js 22 or newer. Fork [SendMQ Toolkit](https://github.com/sendmq/toolkit), clone your fork, and run the commands below from its root.

## Run the local checks

```sh
npm --prefix sdk/typescript ci --ignore-scripts
npm --prefix sdk/typescript test
npm --prefix cli test
npm --prefix mcp ci --ignore-scripts
npm --prefix mcp test
npm --prefix integrations/n8n test
```

These are the checks that run on pull requests. The SDK and n8n tests mock requests, and the CLI and MCP tests use a loopback HTTP fixture. You can run them with no SendMQ account or API key.

## Send one real job from your checkout

1. Create a personal test workspace on the [Developer plan](https://sendmq.com/pricing). In the [Console](https://sendmq.com/console), create a key with `jobs:write` and `jobs:read`. If the workspace supports destination restrictions, restrict the key to the hostname of your test receiver.
2. Set `SENDMQ_API_KEY` in your private shell environment. Set `SENDMQ_TARGET_URL` to an HTTPS endpoint you control that accepts a POST, records its body, and returns a 2xx response. Use a receiver and payload reserved for testing.
3. Run the CLI from the checkout you changed. The commands below use a POSIX shell. Run the block once per smoke test and keep the same idempotency key if you retry the submission after a timeout.

```sh
export SENDMQ_API_URL=https://sendmq.com
SMOKE_ID="$(node -p 'require("node:crypto").randomUUID()')"
node cli/bin/sendmq.mjs jobs create \
  --url "${SENDMQ_TARGET_URL:?Set SENDMQ_TARGET_URL to your test receiver}" \
  --method POST \
  --body "{\"fixture\":\"toolkit-smoke\",\"run_id\":\"$SMOKE_ID\"}" \
  --tag toolkit-smoke \
  --max-attempts 1 \
  --idempotency-key "toolkit-smoke:$SMOKE_ID" \
  --json
```

Copy the returned `id` into `JOB_ID`, then inspect the job and its HTTP attempts.

```sh
JOB_ID=job_replace_with_returned_id
node cli/bin/sendmq.mjs jobs get "$JOB_ID" --json
node cli/bin/sendmq.mjs jobs attempts "$JOB_ID" --json
```

An accepted job can still be pending. Check again after delivery. A passing smoke test shows a `succeeded` job, a 2xx attempt, and a receiver record with the same `run_id`. If delivery fails, inspect the attempt and check the destination URL and receiver authentication before submitting another job.

For a change specific to the SDK, MCP, or n8n node, repeat the scenario with that component from your checkout. The CLI smoke test verifies the hosted delivery path. It only exercises your package change when the changed package makes the request.

In your pull request, record the local checks and any hosted smoke test you ran. Share the observed status and redacted evidence. Keep API keys, receiver credentials, and customer data out of issues and pull requests.
