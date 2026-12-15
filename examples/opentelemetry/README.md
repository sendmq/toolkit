# Export workspace metrics with OpenTelemetry

Use a disposable SendMQ workspace and a key scoped to `jobs:read`. Set `SENDMQ_READ_KEY` through your Collector credential configuration and `OTEL_EXPORTER_OTLP_ENDPOINT` to your OTLP/HTTP destination.

```sh
otelcol-contrib validate --config examples/opentelemetry/collector.yaml
otelcol-contrib --config examples/opentelemetry/collector.yaml
```

The configuration scrapes `/v1/telemetry/metrics` every 60 seconds. Trigger a synthetic delivery and look for retained attempt counts in the destination. Check the truncation indicator when interpreting the counts. Stop the Collector and revoke the disposable key when finished.
