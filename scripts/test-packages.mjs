import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const consumer = mkdtempSync(join(tmpdir(), "sendmq-packages-"));
const npm = process.env.npm_execpath;
const packages = ["sdk/typescript", "cli", "mcp", "integrations/n8n"];

function run(args, cwd, options = {}) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 120_000, ...options });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

try {
  const archives = packages.map((directory) => {
    const [archive] = JSON.parse(run([npm, "pack", "--json", "--pack-destination", consumer], join(root, directory)));
    assert.ok(archive.files.some(({ path }) => path === "LICENSE"), `${archive.name} must include its license`);
    return join(consumer, archive.filename);
  });
  writeFileSync(join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run([npm, "install", "--ignore-scripts", "--no-audit", "--no-fund", ...archives], consumer);

  run(["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { SendMQ } from "@sendmq/sdk";
    const client = new SendMQ({ apiKey: "test-key" });
    assert.equal(typeof client.jobs.create, "function");
    assert.equal(typeof client.webhooks.previewIngress, "function");
    assert.equal(typeof client.schedules.previewBackfill, "function");
    assert.equal(typeof client.webhooks.setEndpointRetryPreset, "function");
  `], consumer);

  writeFileSync(join(consumer, "consumer.ts"), `
    import { SendMQ } from "@sendmq/sdk";
    const client = new SendMQ({ apiKey: "test-key" });
    void client.jobs.create({ url: "https://receiver.example/test" });
  `);
  run([join(root, "sdk/typescript/node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--module", "NodeNext", "consumer.ts"], consumer);

  const installedManifest = (name) => JSON.parse(readFileSync(join(consumer, "node_modules", name, "package.json"), "utf8"));
  const cli = installedManifest("@sendmq/cli");
  assert.equal(run([join("node_modules", cli.name, cli.bin.sendmq), "--version"], consumer).trim(), cli.version);
  const cliHelp = run([join("node_modules", cli.name, cli.bin.sendmq), "--help"], consumer);
  assert.match(cliHelp, /jobs diagnose <id>/);
  assert.match(cliHelp, /migrate svix-inventory <app>/);
  assert.match(cliHelp, /migrate svix-preview/);
  assert.match(cliHelp, /schedules preview/);
  assert.match(cliHelp, /schedules preview-backfill/);
  assert.match(cliHelp, /webhooks preview-ingress/);
  assert.match(cliHelp, /webhooks endpoints retry-preset/);

  const mcp = installedManifest("@sendmq/mcp");
  const mcpResult = spawnSync(process.execPath, [join("node_modules", mcp.name, mcp.bin["sendmq-mcp"])], {
    cwd: consumer,
    env: { ...process.env, SENDMQ_API_KEY: "" },
    encoding: "utf8",
    timeout: 10_000,
  });
  if (mcpResult.error) throw mcpResult.error;
  assert.equal(mcpResult.status, 1, mcpResult.stderr);
  assert.equal(mcpResult.stdout, "");
  assert.match(mcpResult.stderr, /Set SENDMQ_API_KEY/);

  run(["--eval", `
    const assert = require("node:assert/strict");
    const manifest = require("@sendmq/n8n-nodes-sendmq/package.json");
    for (const entry of [...manifest.n8n.nodes, ...manifest.n8n.credentials]) {
      const exports = require("@sendmq/n8n-nodes-sendmq/" + entry);
      assert.ok(Object.values(exports).some((value) => typeof value === "function"), entry);
    }
    const { SendMq } = require("@sendmq/n8n-nodes-sendmq/" + manifest.n8n.nodes[0]);
    const operation = new SendMq().description.properties.filter(({ name }) => name === "operation");
    assert.ok(operation.flatMap(({ options }) => options).some(({ value }) => value === "getAttempts"));
  `], consumer);

  console.log("Installed and checked all four Toolkit tarballs.");
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
