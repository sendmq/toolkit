import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseYAML, interpolateEnv, loadConfig, validateConfig, SendMQCLIClient, planSync, applySync } from "../src/index.mjs";

const execFileAsync = promisify(execFile);

const CLI_BIN = resolve(import.meta.dirname, "../bin/sendmq.mjs");

test("schedule preview sends only occurrence fields to the read-only preview operation", async (t) => {
  const requests = [];
  const occurrences = ["2026-11-01T05:30:00Z", "2026-11-02T06:30:00Z"];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push([req.method, req.url, JSON.parse(body)]);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ occurrences }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const env = { ...process.env, SENDMQ_API_KEY: "smq_test", SENDMQ_API_URL: `http://127.0.0.1:${server.address().port}` };
  const { stdout } = await execFileAsync(process.execPath, [CLI_BIN, "schedules", "preview", "--type", "cron",
    "--expression", "cron(30 1 * * ? *)", "--timezone", "America/New_York", "--after", "2026-11-01T00:00:00Z",
    "--limit", "2", "--json"], { env });
  assert.deepEqual(JSON.parse(stdout), { occurrences });
  assert.deepEqual(requests, [["POST", "/v1/schedules/preview", {
    schedule_type: "cron", expression: "cron(30 1 * * ? *)", timezone: "America/New_York",
    after: "2026-11-01T00:00:00Z", limit: 2,
  }]]);
});

test("CLI reports the version in its package manifest", async () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const { stdout } = await execFileAsync(process.execPath, [CLI_BIN, "--version"]);
  assert.equal(stdout.trim(), manifest.version);
});

test("candidate CLI previews preserve ingress bytes and send no backfill mutations", async (t) => {
  const requests = [];
  const raw = '{"id":9007199254740993}';
  const ingressPath = "/v1/webhook-ingress/src_fixture/preview";
  const projection = '{"matched":true,"payload":' + raw + '}';
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push([req.method, req.url, body]);
    res.writeHead(200, { "Content-Type": "application/json" }).end(req.url === ingressPath ? projection : "{}");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const env = { ...process.env, SENDMQ_API_KEY: "smq_test", SENDMQ_API_URL: `http://127.0.0.1:${server.address().port}` };
  const cli = (...args) => execFileAsync(process.execPath, [CLI_BIN, ...args, "--json"], { env });
  const { stdout } = await cli("webhooks", "preview-ingress", "src_fixture", "--payload", raw);
  assert.equal(stdout.trim(), projection);
  await cli("schedules", "preview-backfill", "sch_fixture", "--scheduled-at", "2026-11-01T05:30:00Z");
  await cli("webhooks", "endpoints", "retry-preset", "whk_fixture", "--preset", "default");
  assert.deepEqual(requests, [
    ["POST", "/v1/webhook-ingress/src_fixture/preview", raw],
    ["POST", "/v1/schedules/sch_fixture/backfill/preview", '{"scheduled_at":"2026-11-01T05:30:00Z"}'],
    ["PATCH", "/v1/webhook-endpoints/whk_fixture", '{"retry_preset":""}'],
  ]);
});

test("CLI submits job labels and filters jobs by tag", async (t) => {
  const mock = await startMockServer();
  t.after(() => mock.close());
  const env = { ...process.env, SENDMQ_API_KEY: "smq_test", SENDMQ_API_URL: mock.baseURL };
  await execFileAsync(process.execPath, [
    CLI_BIN, "jobs", "create", "--url", "https://receiver.example/jobs",
    "--tag", "payments", "--tag=reconciliation", "--metadata", '{"invoice_id":"inv-42"}', "--json",
  ], { env });
  assert.deepEqual(mock.state.requests.at(-1).body, {
    url: "https://receiver.example/jobs",
    tags: ["payments", "reconciliation"],
    metadata: { invoice_id: "inv-42" },
  });
  await execFileAsync(process.execPath, [CLI_BIN, "jobs", "list", "--tag", "payments", "--json"], { env });
  assert.equal(mock.state.requests.at(-1).path, "/v1/jobs?tag=payments");
});

test("CLI rejects missing tags and invalid metadata even on dry runs", async () => {
  const args = [CLI_BIN, "jobs", "create", "--url", "https://receiver.example/jobs", "--dry-run"];
  await assert.rejects(execFileAsync(process.execPath, [...args, "--tag"]), /--tag requires/);
  for (const metadata of ["true", "[]", '{"invoice_id":42}', "null"]) {
    await assert.rejects(execFileAsync(process.execPath, [...args, "--metadata", metadata]), /--metadata must be a JSON object with string values/);
  }
});

test("configuration keys remain own data during YAML parsing and interpolation", () => {
  const raw = interpolateEnv(parseYAML("version: 1\n__proto__:\n  api_url: https://other.example\n"));
  assert.equal(Object.getPrototypeOf(raw), Object.prototype);
  assert.equal(raw.api_url, undefined);
  assert.ok(validateConfig(raw).some((message) => message.includes('Unknown root key "__proto__"')));
  assert.throws(() => parseYAML("version: 1\nversion: 2\n"), /line 2: duplicate key/);
  const payload = interpolateEnv(JSON.parse('{"__proto__":{"item":"${ITEM}"}}'), { ITEM: "value" });
  assert.equal(Object.getPrototypeOf(payload), Object.prototype);
  assert.equal(JSON.stringify(payload), '{"__proto__":{"item":"value"}}');
});

test("CLI rejects redirects with a bounded request deadline", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal instanceof AbortSignal);
    return new Response(null, { status: 307, headers: { location: "https://redirect.example" } });
  });
  const client = new SendMQCLIClient({ apiKey: "test-key" });
  await assert.rejects(client.createJob({ url: "https://destination.example" }, "test-idem"), { status: 307 });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("sync applies explicit headers and body without leaking their values in the plan", async () => {
  const target = "https://destination.example";
  const expression = "rate(1 hour)";
  const desired = { schedule_type: "cron", url: target, expression, headers: { "X-Token": "fixture" }, body: false };
  const plan = await planSync({ schedules: [desired] }, {
    listSchedules: async () => ({ schedules: [{ id: "sch_1", target_url: target, expression, status: "active" }] }),
  });
  assert.equal(plan.summary.update, 1);
  assert.ok(!plan.actions[0].changes.join().includes("fixture"));
  const patches = [];
  await applySync(plan, { updateSchedule: async (id, patch) => patches.push({ id, patch }) });
  assert.deepEqual(patches, [{ id: "sch_1", patch: { headers: desired.headers, body: false } }]);
});

test("sync reports immutable schedule fields that differ from the declaration", async () => {
  const remote = {
    id: "sch_fixture", schedule_type: "cron", http_method: "POST",
    target_url: "https://receiver.example/jobs", expression: "rate(1 hour)", status: "active",
  };
  const declared = { id: remote.id, schedule_type: "cron", url: remote.target_url, expression: remote.expression };
  const client = { listSchedules: async () => ({ schedules: [remote] }) };
  assert.equal((await planSync({ schedules: [declared] }, client)).summary.unchanged, 1);
  await assert.rejects(planSync({ schedules: [{ ...declared, method: "GET" }] }, client), /sch_fixture.*method/);
  await assert.rejects(planSync({ schedules: [{ ...declared, schedule_type: "one_time" }] }, client), /sch_fixture.*schedule_type/);
});

test("apply stops before writes when an explicit resource ID is missing or repeated", async (t) => {
  const mock = await startMockServer();
  t.after(() => mock.close());
  const directory = mkdtempSync(join(tmpdir(), "sendmq-bindings-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "sendmq.json");
  const schedule = {
    id: "sch_missing", schedule_type: "cron", expression: "rate(1 hour)",
    url: "https://receiver.example/jobs",
  };
  const endpoint = { id: "wep_missing", url: "https://receiver.example/webhooks" };
  const existing = { ...endpoint, id: mock.state.endpoints[0].id };
  for (const [config, id] of [
    [{ schedules: [schedule] }, schedule.id],
    [{ schedules: [{ ...schedule, id: undefined }], webhook_endpoints: [endpoint] }, endpoint.id],
    [{ webhook_endpoints: [existing, existing] }, existing.id],
  ]) {
    writeFileSync(file, JSON.stringify({ version: 1, ...config }));
    await assert.rejects(execFileAsync(process.execPath, [CLI_BIN, "apply", "-f", file, "--prune"], {
      env: { ...process.env, SENDMQ_API_KEY: "smq_test", SENDMQ_API_URL: mock.baseURL },
    }), new RegExp(`Could not bind.*${id}`));
  }
  assert.ok(mock.state.requests.length > 0);
  assert.ok(mock.state.requests.every(({ method }) => method === "GET"));
});

test("implicit matching leaves explicitly bound resources available regardless of declaration order", async () => {
  const url = "https://receiver.example/jobs";
  const expression = "rate(1 hour)";
  const schedule = { schedule_type: "cron", url, expression };
  const plan = await planSync({
    schedules: [schedule, { ...schedule, id: "sch_bound" }],
    webhook_endpoints: [{ url }, { url, id: "wep_bound" }],
  }, {
    listSchedules: async () => ({ schedules: [
      { id: "sch_bound", target_url: url, expression },
      { id: "sch_other", target_url: url, expression },
    ] }),
    listWebhookEndpoints: async () => ({ endpoints: [{ id: "wep_bound", url }, { id: "wep_other", url }] }),
  });
  assert.deepEqual(plan.actions.map(({ id }) => id), ["sch_other", "sch_bound", "wep_other", "wep_bound"]);
  assert.equal(plan.summary.unchanged, 4);
});

function startMockServer() {
  const state = {
    jobs: [],
    schedules: [
      {
        id: "sch_existing",
        schedule_type: "cron",
        expression: "cron(0 2 * * ? *)",
        timezone: "UTC",
        target_url: "https://app.example.com/api/jobs/reconcile",
        http_method: "POST",
        status: "paused",
      },
      {
        id: "sch_orphan",
        schedule_type: "cron",
        expression: "rate(1 hour)",
        timezone: "UTC",
        target_url: "https://app.example.com/api/jobs/old",
        http_method: "POST",
        status: "active",
      },
    ],
    endpoints: [
      {
        id: "ep_existing",
        url: "https://app.example.com/api/webhooks/sendmq",
        enabled: true,
        test_only: false,
        event_types: ["order.created"],
      },
    ],
    requests: [],
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : null;
    const url = new URL(req.url, "http://127.0.0.1");

    state.requests.push({
      method: req.method,
      path: url.pathname + url.search,
      headers: req.headers,
      body,
    });

    const json = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (req.method === "POST" && url.pathname === "/v1/jobs") {
      const created = {
        id: `job_${state.jobs.length + 1}`,
        queue: body.queue ?? "default",
        status: "pending",
        status_url: `/v1/jobs/job_${state.jobs.length + 1}`,
        delivery_id: `del_${state.jobs.length + 1}`,
      };
      state.jobs.push({ ...created, target_url: body.url, http_method: body.method ?? "POST" });
      return json(202, created);
    }

    if (req.method === "GET" && url.pathname === "/v1/jobs") {
      return json(200, { jobs: state.jobs, next_cursor: "" });
    }

    if (req.method === "GET" && url.pathname === "/v1/schedules") {
      return json(200, { schedules: state.schedules });
    }

    if (req.method === "POST" && url.pathname === "/v1/schedules") {
      assert.equal(body.target_url, undefined, "POST /v1/schedules must use url, not target_url");
      assert.equal(body.name, undefined, "POST /v1/schedules must strip local name");
      const created = {
        id: `sch_${state.schedules.length + 1}`,
        schedule_type: body.schedule_type,
        expression: body.expression,
        timezone: body.timezone ?? "UTC",
        target_url: body.url,
        http_method: body.method ?? "POST",
        status: body.status ?? "active",
      };
      state.schedules.push(created);
      return json(201, created);
    }

    if (req.method === "PATCH" && url.pathname.startsWith("/v1/schedules/")) {
      const id = url.pathname.split("/").pop();
      const s = state.schedules.find((item) => item.id === id);
      if (!s) return json(404, { error: { code: "NOT_FOUND", message: "Not found" } });
      if (body.status) s.status = body.status;
      if (body.timezone) s.timezone = body.timezone;
      if (body.expression) s.expression = body.expression;
      if (body.url) s.target_url = body.url;
      return json(200, s);
    }

    if (req.method === "DELETE" && url.pathname.startsWith("/v1/schedules/")) {
      const id = url.pathname.split("/").pop();
      const s = state.schedules.find((item) => item.id === id);
      if (!s) return json(404, { error: { code: "NOT_FOUND", message: "Not found" } });
      s.status = "canceled";
      return json(200, s);
    }

    if (req.method === "GET" && url.pathname === "/v1/webhook-endpoints") {
      return json(200, { endpoints: state.endpoints });
    }

    if (req.method === "POST" && url.pathname === "/v1/webhook-endpoints") {
      const created = {
        id: `ep_${state.endpoints.length + 1}`,
        url: body.url,
        enabled: body.enabled ?? true,
        test_only: body.test_only ?? false,
        event_types: body.event_types ?? ["*"],
        signing_secret: "whsec_mock_once",
      };
      state.endpoints.push(created);
      return json(201, created);
    }

    if (req.method === "PATCH" && url.pathname.startsWith("/v1/webhook-endpoints/")) {
      const id = url.pathname.split("/").pop();
      const ep = state.endpoints.find((item) => item.id === id);
      if (!ep) return json(404, { error: { code: "NOT_FOUND", message: "Not found" } });
      Object.assign(ep, body);
      return json(200, ep);
    }

    if (req.method === "POST" && url.pathname === "/v1/webhooks/deliver") {
      return json(202, {
        event_id: "evt_1",
        event_type: body.event_type,
        deliveries: [{ id: "job_w1", delivery_id: "del_w1", endpoint_id: "ep_existing", status: "pending" }],
      });
    }

    return json(404, { error: { code: "NOT_FOUND", message: `Unhandled ${req.method} ${url.pathname}` } });
  });

  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolveServer({
        baseURL: `http://127.0.0.1:${port}`,
        state,
        close: () =>
          new Promise((r) => {
            server.closeAllConnections?.();
            server.close(r);
          }),
      });
    });
  });
}

test("parseYAML parses nested sendmq.yaml accurately", () => {
  const yaml = `
# schema comment
version: 1
schedules:
  - name: reconcile
    schedule_type: cron
    expression: "cron(0 2 * * ? *)"
    timezone: Asia/Jakarta
    url: "\${APP_URL}/reconcile"
    method: POST
    status: active
    headers:
      X-Token: "abc:123"
    retry:
      max_attempts: 5
webhook_endpoints:
  - url: "\${APP_URL}/webhooks"
    enabled: true
    event_types:
    - "order.created"
    - "order.paid"
`;
  const parsed = parseYAML(yaml);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.schedules.length, 1);
  assert.equal(parsed.schedules[0].headers["X-Token"], "abc:123");
  assert.equal(parsed.schedules[0].retry.max_attempts, 5);
  assert.deepEqual(parsed.webhook_endpoints[0].event_types, ["order.created", "order.paid"]);
});

test("loadConfig interpolates env vars and rejects unknown fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "sendmq-cli-"));
  try {
    const file = join(dir, "sendmq.yaml");
    writeFileSync(
      file,
      `version: 1
schedules:
  - name: nightly
    schedule_type: cron
    expression: "cron(0 2 * * ? *)"
    url: "\${APP_URL}/jobs/nightly"
`,
    );
    const loaded = loadConfig(file, { env: { APP_URL: "https://api.example.com" } });
    assert.equal(loaded.config.schedules[0].url, "https://api.example.com/jobs/nightly");

    assert.throws(() => loadConfig(file, { env: {} }), /Missing required environment variable.*APP_URL/);

    const badFile = join(dir, "bad.yaml");
    writeFileSync(badFile, `version: 1\nunknown_field: true\n`);
    assert.throws(() => loadConfig(badFile, { env: {} }), /Unknown root key "unknown_field"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("planSync & applySync handle create, update, dry-run, and prune", async () => {
  const mock = await startMockServer();
  try {
    const client = new SendMQCLIClient({ apiKey: "smq_test", baseURL: mock.baseURL });
    const config = {
      version: 1,
      schedules: [
        {
          name: "reconcile",
          schedule_type: "cron",
          expression: "cron(0 2 * * ? *)",
          timezone: "Asia/Jakarta",
          url: "https://app.example.com/api/jobs/reconcile",
          status: "active",
        },
        {
          name: "digest",
          schedule_type: "cron",
          expression: "cron(0 9 * * ? *)",
          url: "https://app.example.com/api/jobs/digest",
          method: "POST",
        },
      ],
      webhook_endpoints: [
        {
          url: "https://app.example.com/api/webhooks/sendmq",
          enabled: true,
          event_types: ["order.created", "order.paid"],
        },
      ],
    };

    const plan = await planSync(config, client, { prune: true });
    assert.deepEqual(plan.summary, {
      create: 1,
      update: 2,
      delete: 1,
      unchanged: 0,
      remote_only: 0,
    });

    // Dry-run does not mutate
    const dryRes = await applySync(plan, client, { dryRun: true });
    assert.equal(dryRes.dry_run, true);
    assert.equal(mock.state.requests.filter((r) => r.method !== "GET").length, 0);

    // Real apply mutates cleanly
    await applySync(plan, client, { dryRun: false });
    const secondPlan = await planSync(config, client, { prune: true });
    assert.deepEqual(secondPlan.summary, {
      create: 0,
      update: 0,
      delete: 0,
      unchanged: 3,
      remote_only: 0,
    });
  } finally {
    await mock.close();
  }
});

test("CLI binary supports init, validate, jobs create, and apply --json", async () => {
  const mock = await startMockServer();
  const dir = mkdtempSync(join(tmpdir(), "sendmq-bin-"));
  try {
    const { stdout: initOut } = await execFileAsync(process.execPath, [CLI_BIN, "init", "--json"], { cwd: dir });
    assert.equal(JSON.parse(initOut).format, "yaml");

    const { stdout: initJsonOut } = await execFileAsync(
      process.execPath,
      [CLI_BIN, "init", "--format", "json", "--json"],
      { cwd: dir },
    );
    assert.equal(JSON.parse(initJsonOut).format, "json");

    const { stdout: valJsonOut } = await execFileAsync(
      process.execPath,
      [CLI_BIN, "validate", "-f", "sendmq.json", "--json"],
      {
        cwd: dir,
        env: { ...process.env, APP_BASE_URL: "https://app.example.com" },
      },
    );
    assert.equal(JSON.parse(valJsonOut).valid, true);

    await assert.rejects(
      execFileAsync(process.execPath, [CLI_BIN, "jobs", "create", "--url", "https://app.example.com/h", "--delay", "abc"], {
        cwd: dir,
      }),
      /Invalid integer for --delay/,
    );

    const { stdout: valOut } = await execFileAsync(process.execPath, [CLI_BIN, "validate", "--json"], {
      cwd: dir,
      env: { ...process.env, APP_BASE_URL: "https://app.example.com" },
    });
    assert.equal(JSON.parse(valOut).valid, true);

    const { stdout: jobOut } = await execFileAsync(
      process.execPath,
      [
        CLI_BIN,
        "jobs",
        "create",
        "--url",
        "https://app.example.com/hook",
        "--body",
        '{"ok":true}',
        "--idempotency-key",
        "cli-test-1",
        "--json",
      ],
      {
        cwd: dir,
        env: { ...process.env, SENDMQ_API_KEY: "smq_test", SENDMQ_API_URL: mock.baseURL },
      },
    );
    const job = JSON.parse(jobOut);
    assert.equal(job.id, "job_1");
    assert.equal(mock.state.requests.at(-1).headers["idempotency-key"], "cli-test-1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await mock.close();
  }
});
