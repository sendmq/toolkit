<h1 align="center">
  <img src="assets/sendmq-logo-light.png" alt="SendMQ" width="280">
  <br>
  Developer Toolkit
</h1>

Open-source packages for building with [SendMQ](https://sendmq.com). Use a scoped workspace key from the [SendMQ Console](https://sendmq.com/console) and follow the [product documentation](https://sendmq.com/docs) for API behavior and setup.

| Component | Source | Install |
| --- | --- | --- |
| TypeScript SDK | [sdk/typescript](sdk/typescript) | `npm install @sendmq/sdk` |
| CLI and declarative sync | [cli](cli) · [configuration schema](schemas/sendmq.v1.json) | `npx @sendmq/cli --help` |
| Workspace MCP server | [mcp](mcp) | [Connect a client](mcp/README.md) |
| Self-hosted n8n node | [integrations/n8n](integrations/n8n) | `npm install n8n-nodes-sendmq` |

For other languages, see the [Python SDK](https://github.com/lelianto/sendmq-python), [Go SDK](https://github.com/lelianto/sendmq-go), and [Laravel package](https://github.com/lelianto/sendmq-laravel). The [integrations repository](https://github.com/lelianto/sendmq-integrations) contains GitHub Actions and Agent Skills.

## Contributing

Use Node.js 22 or newer. Run the following checks from the repository root:

```sh
npm --prefix sdk/typescript ci --ignore-scripts
npm --prefix sdk/typescript test
npm --prefix cli test
npm --prefix mcp ci --ignore-scripts
npm --prefix mcp test
npm --prefix integrations/n8n test
```

Local tests use mocked requests or loopback fixtures and don't need a SendMQ account. Open issues and pull requests here for the packages listed above. See the [contribution guidelines](https://github.com/sendmq/.github/blob/main/CONTRIBUTING.md) and the [security policy](https://github.com/sendmq/.github/blob/main/SECURITY.md).

Licensed under [MIT](LICENSE).
