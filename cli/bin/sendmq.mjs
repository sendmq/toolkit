#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.mjs";
import { SendMQCLIClient } from "../src/client.mjs";
import { listen, newListenSecret, resolveForwardTarget } from "../src/listen.mjs";
import { summarizeJob } from "../src/job-diagnosis.mjs";
import { buildSvixPreview } from "../src/svix-preview.mjs";
import { readSvixInventory } from "../src/svix-inventory.mjs";
import { applySync, formatPlanMarkdown, planSync } from "../src/sync.mjs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const INIT_YAML_TEMPLATE = `# yaml-language-server: $schema=https://sendmq.com/schemas/sendmq.v1.json
version: 1

schedules:
  - name: nightly-healthcheck
    schedule_type: cron
    expression: "cron(0 2 * * ? *)"
    timezone: UTC
    url: "\${APP_BASE_URL}/api/jobs/healthcheck"
    method: POST
    status: paused
    retry:
      max_attempts: 5

webhook_endpoints:
  - name: primary-webhook-receiver
    url: "\${APP_BASE_URL}/api/webhooks/sendmq"
    enabled: true
    event_types:
      - "*"
`;

const INIT_JSON_TEMPLATE = `${JSON.stringify(
  {
    $schema: "https://sendmq.com/schemas/sendmq.v1.json",
    version: 1,
    schedules: [
      {
        name: "nightly-healthcheck",
        schedule_type: "cron",
        expression: "cron(0 2 * * ? *)",
        timezone: "UTC",
        url: "${APP_BASE_URL}/api/jobs/healthcheck",
        method: "POST",
        status: "paused",
        retry: { max_attempts: 5 },
      },
    ],
    webhook_endpoints: [
      {
        name: "primary-webhook-receiver",
        url: "${APP_BASE_URL}/api/webhooks/sendmq",
        enabled: true,
        event_types: ["*"],
      },
    ],
  },
  null,
  2,
)}\n`;

function printHelp() {
  console.log(`sendmq v${version} — Official CLI for SendMQ

Usage:
  sendmq <command> [subcommand] [options]

Commands:
  init [--format yaml|json] [--force]          Scaffold sendmq.yaml (or sendmq.json)
  validate [-f sendmq.yaml] [--json]           Validate declarative config locally
  diff [-f sendmq.yaml] [--prune] [--json]     Preview changes against SendMQ workspace
  apply [-f sendmq.yaml] [--dry-run] [--prune] [--json]
  migrate svix-preview [snapshot.json] [--json]
  migrate svix-inventory <app> [--json]
  schedules preview --type <cron|one_time> --expression <expression>
                    [--timezone <zone>] [--after <RFC3339>] [--anchor <RFC3339>] [--limit <1–20>] [--json]
  schedules preview-backfill <id> --scheduled-at <RFC3339> [--expected-target-url <url>] [--json]
                                               Apply sendmq.yaml to SendMQ workspace

  listen --forward-to <port|local URL> [--event-type <a,b>] [--secret <whsec_…>] [--json]
                                               Forward new webhook events to this computer

  jobs create --url <url> [--method POST] [--body <json>] [--header "K: V"]
              [--queue <name>] [--delay <sec>] [--max-attempts <n>]
              [--tag <tag> ...] [--metadata <json>]
              [--ordering-key <key>] [--parent-job-id <id>]
              [--idempotency-key <key>] [--dry-run] [--json]
  jobs list [--status <status>] [--queue <name>] [--tag <tag>] [--limit <n>] [--json]
  jobs get <id> [--json]
  jobs attempts <id> [--json]
  jobs diagnose <id> [--json]
  jobs retry <id> [--json]
  jobs cancel <id> [--json]

  schedules list [--json]
  schedules get <id> [--json]
  schedules create --url <url> --type <cron|one_time> --expression <expr>
                   [--overlap-policy <allow|skip|queue>]
                   [--timezone UTC] [--method POST] [--status active|paused]
                   [--body <json>] [--dry-run] [--json]
  schedules delete <id> [--json]
  schedules run-once <id> [--json]

  webhooks deliver --event-type <type> --payload <json> [--endpoint-ids a,b]
                   [--idempotency-key <key>] [--dry-run] [--json]
  webhooks endpoints list [--json]
  webhooks preview-ingress <source> --payload <json> [--json]
  webhooks endpoints retry-preset <id> --preset <default|single_attempt|extended> [--json]
  webhooks endpoints create --url <url> [--event-types a,b] [--enabled true|false]
                            [--test-only] [--json]
  webhooks endpoints delete <id> [--json]
  webhooks endpoints test <id> [--event-type <type>] [--idempotency-key <key>] [--json]

Global Options:
  --api-key <key>     Override SENDMQ_API_KEY
  --api-url <url>     Override SENDMQ_API_URL (default: https://sendmq.com)
  --json              Output machine-readable JSON
  -h, --help          Show help
  -v, --version       Show version`);
}

function parseArgs(argv) {
  const positionals = [];
  const flags = { header: [], tag: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      flags.help = true;
    } else if (token === "-v" || token === "--version") {
      flags.version = true;
    } else if (token === "-f" || token === "--file") {
      flags.file = argv[++i];
    } else if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      let key;
      let val;
      if (eq !== -1) {
        key = token.slice(2, eq);
        val = token.slice(eq + 1);
      } else {
        key = token.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("-")) {
          val = true;
        } else {
          val = argv[++i];
        }
      }
      if (key === "header") {
        flags.header.push(val);
      } else if (key === "tag") {
        if (typeof val !== "string" || !val.trim()) throw new Error("--tag requires a value");
        flags.tag.push(val);
      } else {
        flags[key] = val;
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function parseHeaders(headerList) {
  if (!headerList || headerList.length === 0) return undefined;
  const headers = {};
  for (const entry of headerList) {
    const idx = entry.indexOf(":");
    if (idx <= 0) throw new Error(`Invalid --header "${entry}". Expected "Key: Value".`);
    headers[entry.slice(0, idx).trim()] = entry.slice(idx + 1).trim();
  }
  return headers;
}

function parseJSONFlag(raw, name) {
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON for --${name}: ${err.message}`);
  }
}

function parseIntFlag(raw, name, { min = 0 } = {}) {
  const n = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n) || String(n) !== String(raw).trim() || n < min) {
    throw new Error(`Invalid integer for --${name}: "${raw}" (expected integer >= ${min})`);
  }
  return n;
}

function parseTextFlag(raw, name) {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !raw.trim()) throw new Error(`--${name} requires a value`);
  return raw;
}

function makeClient(flags, configApiUrl) {
  return new SendMQCLIClient({
    apiKey: flags["api-key"] || process.env.SENDMQ_API_KEY,
    baseURL: flags["api-url"] || process.env.SENDMQ_API_URL || configApiUrl || "https://sendmq.com",
  });
}

function output(data, asJson, humanFormatter) {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
  } else if (humanFormatter) {
    console.log(humanFormatter(data));
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  if (flags.version) {
    console.log(version);
    return;
  }
  if (flags.help || positionals.length === 0) {
    printHelp();
    return;
  }

  const [cmd, sub, arg] = positionals;
  const asJson = Boolean(flags.json);

  if (cmd === "listen") {
    const target = resolveForwardTarget(parseTextFlag(flags["forward-to"], "forward-to"));
    const secret = parseTextFlag(flags.secret, "secret") ?? newListenSecret();
    const eventTypes = (parseTextFlag(flags["event-type"], "event-type") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const client = makeClient(flags);
    const stop = new AbortController();
    for (const name of ["SIGINT", "SIGTERM"]) process.once(name, () => stop.abort());
    console.error(`Forwarding new webhook events to ${target}\nSigning secret for this session: ${secret}\nPress Ctrl+C to stop.`);
    await listen(client, {
      target,
      secret,
      eventTypes,
      signal: stop.signal,
      onEvent: (event) =>
        console.log(asJson ? JSON.stringify(event) : `${event.event_type}\t${event.id}\t${event.status ?? `failed: ${event.error}`}\t${event.duration_ms}ms`),
      onError: (err) => console.error(`Retrying: ${err.message}`),
    });
    return;
  }

  if (cmd === "init") {
    const format = flags.format === "json" ? "json" : "yaml";
    const targetName = format === "json" ? "sendmq.json" : "sendmq.yaml";
    const targetPath = resolve(process.cwd(), targetName);
    if (existsSync(targetPath) && !flags.force) {
      throw new Error(`${targetName} already exists. Pass --force to overwrite.`);
    }
    writeFileSync(targetPath, format === "json" ? INIT_JSON_TEMPLATE : INIT_YAML_TEMPLATE, "utf8");
    output({ created: targetPath, format }, asJson, () => `Created ${targetName}`);
    return;
  }

  if (cmd === "migrate" && sub === "svix-inventory") {
    const inventory = await readSvixInventory(arg, {
      serverURL: process.env.SVIX_SERVER_URL, token: process.env.SVIX_AUTH_TOKEN,
    });
    output(inventory, asJson, ({ endpoints }) => endpoints.length
      ? endpoints.map(({ id, origin, disabled }) => `${id}\t${origin}\t${disabled ? "disabled" : "enabled"}`).join("\n")
      : "No Svix endpoints found.");
    return;
  }

  if (cmd === "migrate" && sub === "svix-preview") {
    let snapshot;
    try {
      snapshot = JSON.parse(readFileSync(arg ?? 0, "utf8"));
    } catch {
      throw new Error("Could not read migration snapshot JSON.");
    }
    if (!snapshot || typeof snapshot !== "object") throw new Error("Invalid migration snapshot.");
    const { source, target, mapping } = snapshot;
    output({ steps: buildSvixPreview(source, target, mapping) }, asJson,
      ({ steps }) => steps.map(({ sourceID, targetID, action }) => `${sourceID} → ${targetID}\t${action}`).join("\n"));
    return;
  }

  if (cmd === "validate") {
    const { filePath, config } = loadConfig(flags.file, { allowMissingEnv: Boolean(flags["allow-missing-env"]) });
    output(
      {
        valid: true,
        file: filePath,
        schedules: config.schedules.length,
        webhook_endpoints: config.webhook_endpoints.length,
      },
      asJson,
      (d) => `Valid SendMQ config: ${d.file} (${d.schedules} schedule(s), ${d.webhook_endpoints} webhook endpoint(s))`,
    );
    return;
  }

  if (cmd === "diff") {
    const { config } = loadConfig(flags.file);
    const client = makeClient(flags, config.api_url);
    const plan = await planSync(config, client, { prune: Boolean(flags.prune) });
    output(plan, asJson, (p) => formatPlanMarkdown(p));
    return;
  }

  if (cmd === "apply") {
    const { config } = loadConfig(flags.file);
    const client = makeClient(flags, config.api_url);
    const plan = await planSync(config, client, { prune: Boolean(flags.prune) });
    const dryRun = Boolean(flags["dry-run"]);
    const applied = await applySync(plan, client, { dryRun });
    output(applied, asJson, (res) => {
      let text = formatPlanMarkdown(plan, { applied: true, dryRun });
      const createdEndpoints = (res.results ?? []).filter(
        (r) => r.resource === "webhook_endpoint" && r.action === "create" && r.applied,
      );
      if (createdEndpoints.length > 0) {
        const ids = createdEndpoints.map((r) => r.id).filter(Boolean).join(", ");
        text += `\n\nNote: Created webhook endpoint(s) (${ids}). Raw signing secrets are returned once; run with --json or rotate in Console if you need to capture them.`;
      }
      return text;
    });
    return;
  }

  if (cmd === "jobs") {
    if (sub === "create") {
      if (!flags.url) throw new Error("--url is required for 'jobs create'");
      const payload = { url: flags.url };
      if (flags.method) payload.method = String(flags.method).toUpperCase();
      if (flags.queue) payload.queue = flags.queue;
      const orderingKey = parseTextFlag(flags["ordering-key"], "ordering-key");
      if (orderingKey) payload.ordering_key = orderingKey;
      const parentJobID = parseTextFlag(flags["parent-job-id"], "parent-job-id");
      if (parentJobID) payload.parent_job_id = parentJobID;
      if (flags.tag.length) payload.tags = flags.tag;
      const metadata = parseJSONFlag(flags.metadata, "metadata");
      if (metadata !== undefined) {
        if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
            Object.values(metadata).some((value) => typeof value !== "string")) {
          throw new Error("--metadata must be a JSON object with string values");
        }
        payload.metadata = metadata;
      }
      if (flags.delay !== undefined) payload.delay_seconds = parseIntFlag(flags.delay, "delay", { min: 0 });
      const headers = parseHeaders(flags.header);
      if (headers) payload.headers = headers;
      const body = parseJSONFlag(flags.body, "body");
      if (body !== undefined) payload.body = body;
      if (flags["max-attempts"] !== undefined) {
        payload.retry = { max_attempts: parseIntFlag(flags["max-attempts"], "max-attempts", { min: 1 }) };
      }
      const idempotencyKey = flags["idempotency-key"] || undefined;
      if (flags["dry-run"]) {
        output({ dry_run: true, endpoint: "/v1/jobs", idempotency_key: idempotencyKey, payload }, asJson);
        return;
      }
      const client = makeClient(flags);
      const res = await client.createJob(payload, idempotencyKey);
      output(res, asJson, (r) => `Created job ${r.id} (status: ${r.status}, queue: ${r.queue})`);
      return;
    }
    const client = makeClient(flags);
    if (sub === "list") {
      if (flags.tag.length > 1) throw new Error("jobs list accepts one --tag");
      const res = await client.listJobs({
        status: flags.status,
        queue: flags.queue,
        limit: flags.limit !== undefined ? parseIntFlag(flags.limit, "limit", { min: 1 }) : undefined,
        q: flags.q,
        tag: flags.tag[0],
      });
      output(res, asJson, (r) => {
        const jobs = r.jobs ?? [];
        if (jobs.length === 0) return "No jobs found.";
        return jobs.map((j) => `${j.id}\t${j.status}\t${j.http_method} ${j.target_url}`).join("\n");
      });
      return;
    }
    if (sub === "get") {
      if (!arg) throw new Error("Job ID is required: sendmq jobs get <id>");
      output(await client.getJob(arg), asJson);
      return;
    }
    if (sub === "attempts") {
      if (!arg) throw new Error("Job ID is required: sendmq jobs attempts <id>");
      output(await client.getJobAttempts(arg), asJson);
      return;
    }
    if (sub === "diagnose") {
      if (!/^job_[A-Za-z0-9_-]+$/.test(arg ?? "")) throw new Error("Enter a valid SendMQ job ID.");
      const [job, history] = await Promise.all([client.getJob(arg), client.getJobAttempts(arg)]).catch((error) => {
        const status = Number.isInteger(error.status) ? ` (HTTP ${error.status})` : "";
        throw new Error(`Could not read the job or its attempt history${status}. Check the API URL and jobs:read scope.`);
      });
      output(summarizeJob(arg, job, history), asJson, (diagnosis) => [
        `${diagnosis.job_id}: ${diagnosis.status} (${diagnosis.attempt_count} attempts)`,
        diagnosis.summary,
        diagnosis.next_retry_at && `Next retry: ${diagnosis.next_retry_at}`,
        diagnosis.check,
      ].filter(Boolean).join("\n"));
      return;
    }
    if (sub === "retry") {
      if (!arg) throw new Error("Job ID is required: sendmq jobs retry <id>");
      output(await client.retryJob(arg), asJson);
      return;
    }
    if (sub === "cancel") {
      if (!arg) throw new Error("Job ID is required: sendmq jobs cancel <id>");
      output(await client.cancelJob(arg), asJson);
      return;
    }
    throw new Error(`Unknown jobs subcommand: ${sub ?? "(none)"}`);
  }

  if (cmd === "schedules") {
    if (sub === "preview-backfill") {
      const scheduledAt = flags["scheduled-at"];
      const expectedTarget = flags["expected-target-url"];
      if (!arg || typeof scheduledAt !== "string" || !scheduledAt.trim() || (expectedTarget !== undefined && typeof expectedTarget !== "string")) {
        throw new Error("Provide a schedule ID and --scheduled-at for 'schedules preview-backfill'.");
      }
      output(await makeClient(flags).previewBackfill(arg, { scheduled_at: scheduledAt, expected_target_url: expectedTarget }), asJson);
      return;
    }
    if (sub === "preview") {
      if (!["cron", "one_time"].includes(flags.type) || typeof flags.expression !== "string" || !flags.expression.trim()) {
        throw new Error("--type (cron|one_time) and --expression are required for 'schedules preview'.");
      }
      const payload = { schedule_type: flags.type, expression: flags.expression };
      for (const flag of ["timezone", "after", "anchor"]) {
        if (flags[flag] === undefined) continue;
        if (typeof flags[flag] !== "string") throw new Error(`--${flag} requires a value.`);
        payload[flag] = flags[flag];
      }
      if (flags.limit !== undefined) {
        if (typeof flags.limit !== "string" || !/^(?:[1-9]|1[0-9]|20)$/.test(flags.limit)) {
          throw new Error("--limit must be an integer from 1 to 20.");
        }
        payload.limit = Number(flags.limit);
      }
      output(await makeClient(flags).previewSchedule(payload), asJson);
      return;
    }

    if (sub === "create") {
      if (!flags.url || !flags.type || !flags.expression) {
        throw new Error("--url, --type (cron|one_time), and --expression are required for 'schedules create'");
      }
      const payload = {
        schedule_type: flags.type,
        expression: flags.expression,
        url: flags.url,
      };
      if (flags.timezone) payload.timezone = flags.timezone;
      if (flags["overlap-policy"] !== undefined) {
        if (!["allow", "skip", "queue"].includes(flags["overlap-policy"])) {
          throw new Error("--overlap-policy must be allow, skip, or queue");
        }
        payload.overlap_policy = flags["overlap-policy"];
      }
      if (flags.method) payload.method = String(flags.method).toUpperCase();
      if (flags.status) payload.status = flags.status;
      const headers = parseHeaders(flags.header);
      if (headers) payload.headers = headers;
      const body = parseJSONFlag(flags.body, "body");
      if (body !== undefined) payload.body = body;
      if (flags["dry-run"]) {
        output({ dry_run: true, endpoint: "/v1/schedules", payload }, asJson);
        return;
      }
      const client = makeClient(flags);
      const res = await client.createSchedule(payload);
      output(res, asJson, (r) => `Created schedule ${r.id} (${r.expression} -> ${r.target_url}, status: ${r.status})`);
      return;
    }
    const client = makeClient(flags);
    if (sub === "list") {
      const res = await client.listSchedules();
      output(res, asJson, (r) => {
        const items = r.schedules ?? [];
        if (items.length === 0) return "No schedules found.";
        return items.map((s) => `${s.id}\t${s.status}\t${s.expression}\t${s.target_url}`).join("\n");
      });
      return;
    }
    if (sub === "get") {
      if (!arg) throw new Error("Schedule ID is required: sendmq schedules get <id>");
      output(await client.getSchedule(arg), asJson);
      return;
    }
    if (sub === "delete") {
      if (!arg) throw new Error("Schedule ID is required: sendmq schedules delete <id>");
      output(await client.deleteSchedule(arg), asJson);
      return;
    }
    if (sub === "run-once") {
      if (!arg) throw new Error("Schedule ID is required: sendmq schedules run-once <id>");
      output(await client.runScheduleOnce(arg), asJson);
      return;
    }
    throw new Error(`Unknown schedules subcommand: ${sub ?? "(none)"}`);
  }

  if (cmd === "webhooks") {
    if (sub === "preview-ingress") {
      if (!arg || typeof flags.payload !== "string" || !flags.payload.trim()) {
        throw new Error("Provide a source ID and --payload for 'webhooks preview-ingress'.");
      }
      console.log(await makeClient(flags).previewIngress(arg, flags.payload));
      return;
    }
    if (sub === "deliver") {
      if (!flags["event-type"] || flags.payload === undefined) {
        throw new Error("--event-type and --payload are required for 'webhooks deliver'");
      }
      const payload = {
        event_type: flags["event-type"],
        payload: parseJSONFlag(flags.payload, "payload"),
      };
      if (flags["endpoint-ids"]) {
        payload.endpoint_ids = String(flags["endpoint-ids"])
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
      const idempotencyKey = flags["idempotency-key"] || undefined;
      if (flags["dry-run"]) {
        output({ dry_run: true, endpoint: "/v1/webhooks/deliver", idempotency_key: idempotencyKey, payload }, asJson);
        return;
      }
      const client = makeClient(flags);
      const res = await client.deliverWebhook(payload, idempotencyKey);
      output(res, asJson, (r) => `Published event ${r.event_id} (${r.event_type}) to ${r.deliveries?.length ?? 0} endpoint(s)`);
      return;
    }
    if (sub === "endpoints") {
      const epAction = positionals[2];
      const epId = positionals[3];
      const client = makeClient(flags);
      if (epAction === "retry-preset") {
        const preset = flags.preset;
        if (!epId || !["default", "single_attempt", "extended"].includes(preset)) {
          throw new Error("Provide an endpoint ID and --preset (default|single_attempt|extended).");
        }
        output(await client.updateWebhookEndpoint(epId, { retry_preset: preset === "default" ? "" : preset }), asJson);
        return;
      }
      if (epAction === "list") {
        const res = await client.listWebhookEndpoints();
        output(res, asJson, (r) => {
          const items = r.endpoints ?? [];
          if (items.length === 0) return "No webhook endpoints found.";
          return items.map((e) => `${e.id}\t${e.enabled ? "enabled" : "disabled"}\t${e.url}`).join("\n");
        });
        return;
      }
      if (epAction === "create") {
        if (!flags.url) throw new Error("--url is required for 'webhooks endpoints create'");
        const payload = { url: flags.url };
        if (flags["event-types"]) {
          payload.event_types = String(flags["event-types"])
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
        if (flags.enabled !== undefined) payload.enabled = flags.enabled !== "false" && flags.enabled !== false;
        if (flags["test-only"]) payload.test_only = true;
        output(await client.createWebhookEndpoint(payload), asJson);
        return;
      }
      if (epAction === "delete") {
        if (!epId) throw new Error("Endpoint ID is required: sendmq webhooks endpoints delete <id>");
        await client.deleteWebhookEndpoint(epId);
        output({ deleted: epId }, asJson, () => `Deleted webhook endpoint ${epId}`);
        return;
      }
      if (epAction === "test") {
        if (!epId) throw new Error("Endpoint ID is required: sendmq webhooks endpoints test <id>");
        const res = await client.testWebhookEndpoint(epId, {
          eventType: flags["event-type"],
          idempotencyKey: flags["idempotency-key"] || `cli-test-${randomUUID()}`,
        });
        output(res, asJson);
        return;
      }
      throw new Error(`Unknown webhooks endpoints subcommand: ${epAction ?? "(none)"}`);
    }
    throw new Error(`Unknown webhooks subcommand: ${sub ?? "(none)"}`);
  }

  throw new Error(`Unknown command: ${cmd}. Run 'sendmq --help' for usage.`);
}

main().catch((err) => {
  const asJson = process.argv.includes("--json");
  if (asJson) {
    console.error(
      JSON.stringify(
        {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.status ? { status: err.status } : {}),
          ...(err.details ? { details: err.details } : {}),
        },
        null,
        2,
      ),
    );
  } else {
    console.error(`Error: ${err.message}`);
  }
  process.exit(1);
});
