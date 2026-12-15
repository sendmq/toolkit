import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const sample = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("collector uses a read key reference and exports only the metrics pipeline", async () => {
  const config = await sample("./opentelemetry/collector.yaml");
  assert.match(config, /metrics_path: \/v1\/telemetry\/metrics/);
  assert.match(config, /credentials: \$\{env:SENDMQ_READ_KEY\}/);
  assert.match(config, /endpoint: \$\{env:OTEL_EXPORTER_OTLP_ENDPOINT\}/);
  assert.match(config, /metrics:\s+receivers: \[prometheus\/sendmq\]/);
});

test("n8n exports use credentials, stable event IDs, and parameterized persistence", async () => {
  const enqueue = JSON.parse(await sample("./n8n/enqueue.json"));
  const process = JSON.parse(await sample("./n8n/process.json"));
  const storage = await sample("./n8n/schema.sql");
  assert.match(JSON.stringify(enqueue), /Idempotency-Key.*event_id/);
  assert.match(JSON.stringify(process), /ON CONFLICT \(event_id\) DO NOTHING/i);
  assert.match(JSON.stringify(process), /responseCode.*503/);
  assert.match(JSON.stringify(process), /responseCode.*204/);
  assert.match(storage, /event_id\s+text\s+primary key/i);
  assert.ok([...enqueue.nodes, ...process.nodes].every((node) => !node.credentials));
});
