# Contributing to SendMQ Toolkit

Find the kind of change you are making below, then add its code, tests, and documentation to the same package. Start with the existing entry points. Use the [organization contribution guidelines](https://github.com/sendmq/.github/blob/main/CONTRIBUTING.md) for pull request etiquette and the [security policy](https://github.com/sendmq/.github/blob/main/SECURITY.md) for private vulnerability reports.

## Repository layout

```text
.github/workflows/    GitHub Actions checks for the Toolkit
assets/               Artwork used by repository documentation
cli/                  @sendmq/cli
docs/                 Toolkit-wide guides and proposals
examples/             Copyable configurations and integration recipes
integrations/n8n/     @sendmq/n8n-nodes-sendmq
mcp/                  @sendmq/mcp
schemas/              Versioned declarative configuration schemas
scripts/              Repository-level verification tools
sdk/typescript/       @sendmq/sdk
```

## Where to put a change

| Change | Implementation | Verification and docs |
| --- | --- | --- |
| TypeScript SDK method, input type, or response type | [`sdk/typescript/index.ts`](sdk/typescript/index.ts) | Extend [`index.test.mjs`](sdk/typescript/index.test.mjs) and update the [SDK README](sdk/typescript/README.md) for public methods. |
| SDK authentication, errors, timeouts, retries, or signature verification | [`sdk/typescript/index.ts`](sdk/typescript/index.ts) | Cover request and signature behavior in [`index.test.mjs`](sdk/typescript/index.test.mjs) and retry or idempotency semantics in [`retry_safety.test.mjs`](sdk/typescript/retry_safety.test.mjs). |
| CLI command, flag, argument parsing, or terminal output | [`cli/bin/sendmq.mjs`](cli/bin/sendmq.mjs) | Exercise the executable in [CLI tests](cli/test/cli.test.mjs). Update `--help` and the [CLI README](cli/README.md). |
| CLI HTTP request, auth, or response handling | [`cli/src/client.mjs`](cli/src/client.mjs) | Add a request regression to [CLI tests](cli/test/cli.test.mjs). |
| Declarative parsing, environment interpolation, or validation | [`cli/src/config.mjs`](cli/src/config.mjs) and [`cli/src/yaml.mjs`](cli/src/yaml.mjs) | Cover the input in [CLI tests](cli/test/cli.test.mjs). For a public field, also update the [v1 schema](schemas/sendmq.v1.json), CLI README and affected examples. |
| Declarative matching, diff, apply, or pruning | [`cli/src/sync.mjs`](cli/src/sync.mjs) | Cover both the plan and resulting requests in [CLI tests](cli/test/cli.test.mjs), including dry runs or partial failures where relevant. Keep [`cli/src/index.mjs`](cli/src/index.mjs) as the package export boundary. |
| Workspace MCP tool, permission gate, or stdio behavior | [`mcp/sendmq-mcp.mjs`](mcp/sendmq-mcp.mjs) | Verify tool discovery and invocation in [MCP tests](mcp/sendmq-mcp.test.mjs). Document scopes and opt-in behavior in the [MCP README](mcp/README.md). |
| Workspace MCP Registry metadata | [`mcp/server.json`](mcp/server.json) and [`mcp/package.json`](mcp/package.json) | Run [MCP tests](mcp/sendmq-mcp.test.mjs) to check manifest parity. Update the lockfile if package metadata changes. |
| n8n operation, field, or result mapping | [`integrations/n8n/nodes/SendMQ/SendMq.node.ts`](integrations/n8n/nodes/SendMQ/SendMq.node.ts) | Extend [n8n tests](integrations/n8n/test/sendmq.test.cjs) and update the [n8n README](integrations/n8n/README.md). |
| n8n authentication or credential field | [`integrations/n8n/credentials/SendMqApi.credentials.ts`](integrations/n8n/credentials/SendMqApi.credentials.ts) | Test credential wiring in [n8n tests](integrations/n8n/test/sendmq.test.cjs). Register additional entry files in [the n8n manifest](integrations/n8n/package.json). |
| Copyable integration recipe or sample config | [`examples/<recipe>/`](examples/README.md) | Include a README, prerequisites, commands, and expected results. Put test-only input beside the owning package's tests when a fixture file is warranted. |
| Package install instructions or usage reference | The package README | Verify the commands with the package's documented runtime. Link to the package from the root README when the change affects discovery. |
| Instructions used across packages, CI, or release verification | [`docs/`](docs/testing.md), [`.github/workflows/`](.github/workflows/package-checks.yml), [`scripts/`](scripts/test-packages.mjs) | Update the testing guide when commands change. Keep the required `packages` check when modifying the platform jobs. |
| npm exports, dependencies, or packaged files | The owning package's `package.json` and its lockfile if present | Run the package tests and `npm run test:packages`. Review the tarball. The root manifest holds repository commands. |

Use the package's existing language, file naming, and test layout. Keep generated `dist/`, `node_modules/`, tarballs, and local credentials out of Git. If logic grows into a separate module, place it in the owning package and keep the public import or executable path stable.

## Choose the repository

- SendMQ API behavior, workspace policy, hosted infrastructure, and Console pages start in the SendMQ application. For a client change, use the [published API documentation](https://sendmq.com/docs) and document which operations have been verified.
- Python, Go, and Laravel changes belong to [sendmq-python](https://github.com/lelianto/sendmq-python), [sendmq-go](https://github.com/lelianto/sendmq-go), and [sendmq-laravel](https://github.com/lelianto/sendmq-laravel), respectively.
- GitHub Actions distributed to SendMQ users and Agent Skills belong to [sendmq-integrations](https://github.com/lelianto/sendmq-integrations). This Toolkit's CI lives under `.github/workflows/`.
- For a new SDK, integration, shared runtime package, or breaking schema revision, start with the [proposal guide](docs/proposals/README.md) to agree on ownership and placement.

## Submit your change

1. For a cross-package feature, list the affected callers and check the API method, route, scopes, inputs, response, and retry behavior in each affected package.
2. Add a regression test at the entry point that exercises the change. Use mocked requests or a loopback fixture for local tests.
3. Run the [local checks](docs/testing.md#run-the-local-checks). For changes to a package's public entry points or contents, verify the installed tarball with `npm run test:packages`.
4. Update the nearest README or recipe. In the pull request, describe the behavior, compatibility impact, and checks you ran. Include redacted evidence for any hosted smoke test.
