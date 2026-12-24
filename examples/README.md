# Toolkit examples

Each example has its own directory and README.

- [Create a paused declarative schedule](declarative-sync/README.md).
- [Verify HTTP retry and idempotency](retry-and-deduplication/README.md).
- [Import the n8n retry and deduplication workflows](n8n/README.md).
- [Queue a job and read its attempts with the SendMQ n8n node](n8n-node/README.md).
- [Export workspace metrics with the OpenTelemetry Collector](opentelemetry/README.md).
- [Try webhook topics with two subscribers](webhook-topics/README.md).
- [Run the installed Python or Laravel package](sdk-quickstarts/README.md).
- [Send a signed event catalog sample from a sandbox](webhook-sandbox/README.md).

Put copyable configurations and any supporting source in `examples/<recipe>/`. Document prerequisites, commands, expected results, and cleanup if the recipe creates resources. Use placeholder URLs and environment variables for credentials. Keep package-specific regression tests with the owning package.
