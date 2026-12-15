import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../../cli/bin/sendmq.mjs", import.meta.url));
const exec = promisify(execFile);

async function runCLI(args, timeout = 20_000) {
  const { stdout } = await exec(process.execPath, [cli, "jobs", ...args, "--json"], { timeout });
  return JSON.parse(stdout);
}

async function run() {
  const target = new URL(process.argv[2]);
  const loopback = ["127.0.0.1", "localhost", "[::1]"];
  const localAPI = process.env.SENDMQ_API_URL && loopback.includes(new URL(process.env.SENDMQ_API_URL).hostname);
  const localReceiver = loopback.includes(target.hostname) || target.hostname === "sendmq-retry-receiver";
  if ((target.protocol !== "https:" && !(target.protocol === "http:" && localAPI && localReceiver)) ||
      target.username || target.password) {
    throw new Error("Supply an HTTPS test receiver, or set a loopback SENDMQ_API_URL and use a loopback or sendmq-retry-receiver HTTP target.");
  }
  if (!process.env.SENDMQ_API_KEY) throw new Error("Set SENDMQ_API_KEY with jobs:read and jobs:write.");

  const runID = randomUUID();
  const submit = [
    "create", "--url", target.href, "--method", "POST", "--max-attempts", "2",
    "--body", JSON.stringify({ run_id: runID }), "--idempotency-key", `toolkit-retry:${runID}`,
  ];
  const accepted = await runCLI(submit);
  const id = accepted.id;
  assert.match(id, /^job_[A-Za-z0-9_-]+$/);
  console.error(`Watching ${id} (run ${runID}).`);

  const deadline = Date.now() + 120_000;
  let diagnosis;
  while (Date.now() < deadline) {
    diagnosis = await runCLI(["diagnose", id], Math.min(20_000, Math.max(1, deadline - Date.now())));
    if (!["pending", "processing", "retrying"].includes(diagnosis.status)) break;
    await setTimeout(Math.min(1_000, Math.max(0, deadline - Date.now())));
  }
  assert.equal(diagnosis?.status, "succeeded", `Expected ${id} to succeed within two minutes. Inspect it with jobs diagnose.`);

  const history = await runCLI(["attempts", id]);
  const statuses = history.attempts.toSorted((a, b) => a.attempt_number - b.attempt_number).map((attempt) => attempt.http_status);
  assert.deepEqual(statuses, [503, 204], `Expected HTTP 503 then 204 for ${id}.`);
  const duplicate = await runCLI(submit);
  assert.equal(duplicate.id, id, "The duplicate submission returned a different job ID.");
  console.log(JSON.stringify({ run_id: runID, job_id: id, status: diagnosis.status, attempt_statuses: statuses, duplicate_job_id: duplicate.id }, null, 2));
}

run().catch((error) => {
  if (error.cmd) {
    console.error("The SendMQ CLI command failed. Check the API origin, key scopes and receiver URL.");
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});
