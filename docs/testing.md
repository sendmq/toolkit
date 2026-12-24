# Test a Toolkit change

Use Node.js 22 or newer. Fork [SendMQ Toolkit](https://github.com/sendmq/toolkit), clone your fork, and run the commands below from its root.

## Run the local checks

```sh
npm --prefix sdk/typescript ci --ignore-scripts
npm --prefix sdk/typescript test
npm --prefix cli test
node cli/bin/sendmq.mjs validate -f examples/declarative-sync/sendmq.yaml
npm --prefix mcp ci --ignore-scripts
npm --prefix mcp test
npm --prefix integrations/n8n ci --ignore-scripts
npm --prefix integrations/n8n run lint
npm --prefix integrations/n8n run build
npm --prefix integrations/n8n test
node --test examples/retry-and-deduplication/receiver.test.mjs
npm run test:packages
```

CI runs these checks on Linux and Windows with Node.js 22. The SDK and n8n tests mock requests, and the CLI and MCP tests use a loopback HTTP fixture. The packaging check builds each npm tarball, installs all four into a temporary project, and checks the SDK's runtime export and types, the CLI entry point, MCP startup diagnostics, and n8n's manifest entries. Installation can contact npm for dependencies. The checks require no SendMQ account or API key.

Update both copies of `job-diagnosis.mjs` together when changing the CLI and MCP diagnosis. The MCP test suite checks that each independently installable package ships the same logic.

## Prepare a package release

1. Run the checks above from the release commit. Review user-facing changes against the affected package README and the [SendMQ API reference](https://sendmq.com/docs).
2. Verify the package name and next version with `npm view <package> version`. For an MCP release, keep the versions in `mcp/package.json`, `mcp/package-lock.json`, and `mcp/server.json` aligned.
3. Run `npm pack --dry-run` in the package directory. Review the file list for local configuration, credentials, and unrelated files. Build the candidate with `npm pack` and retain the resulting archive.
4. Exercise the affected package with the hosted smoke test below. For an n8n release, install the candidate in a disposable self-hosted n8n instance and run each changed operation.
5. For the n8n node, follow the [n8n release steps](#release-the-n8n-node). n8n only verifies packages that GitHub Actions published with provenance. For the other packages, publish the reviewed tarball from the release commit using an account with package access. Install the exact released version from npm in a clean project and repeat the relevant smoke check before updating installation examples or announcing the release. For MCP, verify the corresponding version in the MCP Registry.

## Release the n8n node

The [publish workflow](../.github/workflows/publish-n8n.yml) publishes `@sendmq/n8n-nodes-sendmq` through npm trusted publishing. It holds no npm token. An npm maintainer registers `publish-n8n.yml` in `sendmq/toolkit` as the trusted publisher once.

1. Merge the version change in `integrations/n8n/package.json` and `package-lock.json` to `main`.
2. Tag that commit `n8n-v<version>` and push the tag. The workflow stops if the tag and the package version differ, or if the commit is not on `main`.
3. After npm shows the version, run `npx @n8n/scan-community-package @sendmq/n8n-nodes-sendmq`.

Before a release, scan the build with `npx @n8n/scan-community-package integrations/n8n`. A local scan skips the provenance and source checks.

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
