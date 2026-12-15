import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../bin/sendmq.mjs", import.meta.url));
const run = promisify(execFile);

test("jobs diagnose reports retry, recovery and uncertain delivery using only safe fields", async (t) => {
  const id = "job_fixture";
  const retryAt = "2026-12-15T04:00:00.000Z";
  const job = { id, type: "http_job", status: "retrying", attempt_count: 1, next_attempt_at: retryAt, body: "hidden" };
  const attempts = [{ attempt_number: 1, http_status: 503, retry_decision: "backoff", response_excerpt: "hidden" }];
  let attemptsStatus = 200;
  const requests = [];
  const server = createServer((req, res) => {
    requests.push([req.method, req.url]);
    const isHistory = req.url.endsWith("/attempts");
    res.writeHead(isHistory ? attemptsStatus : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(isHistory ? { attempts, error: "hidden" } : job));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = { ...process.env, SENDMQ_API_KEY: "test", SENDMQ_API_URL: `http://127.0.0.1:${server.address().port}` };
  const diagnose = (...args) => run(process.execPath, [cli, "jobs", "diagnose", id, ...args], { env });
  const read = async () => JSON.parse((await diagnose("--json")).stdout);

  const retrying = await read();
  assert.equal(retrying.status, "retrying");
  assert.equal(retrying.attempt_count, 1);
  assert.equal(retrying.latest_attempt.http_status, 503);
  assert.equal(retrying.next_retry_at, retryAt);
  assert.match((await diagnose()).stdout, /HTTP 503.*Retry scheduled/s);
  assert.doesNotMatch(JSON.stringify(retrying), /hidden/);

  Object.assign(attempts[0], { http_status: 429, retry_decision: "retry_after" });
  const throttled = await read();
  assert.equal(throttled.latest_attempt.retry_decision, "retry_after");
  assert.match(throttled.check, /rate limit/i);

  Object.assign(attempts[0], { http_status: 0, error_code: "TIMEOUT" });
  const timedOut = await read();
  assert.match(timedOut.summary, /timed out/i);
  assert.match(timedOut.check, /receiver logs/i);

  Object.assign(job, { status: "succeeded", attempt_count: 2 });
  attempts.unshift({ attempt_number: 2, http_status: 204 });
  const succeeded = await read();
  assert.equal(succeeded.latest_attempt.http_status, 204);
  assert.equal(succeeded.next_retry_at, undefined);

  Object.assign(job, { status: "expired", attempt_count: 3, last_error: "DISPATCH_OUTCOME_UNKNOWN" });
  const unknown = await read();
  assert.equal(unknown.latest_attempt, undefined);
  assert.match(unknown.summary, /outcome is unknown/i);
  assert.match(unknown.check, /already processed/i);

  Object.assign(job, { status: "retrying", attempt_count: 1, last_error: "", waiting_reason: "destination_paused" });
  const paused = await read();
  assert.match(paused.summary, /paused/i);
  assert.equal(paused.next_retry_at, undefined);
  assert.ok(requests.every(([method, url]) => method === "GET" &&
    [`/v1/jobs/${id}`, `/v1/jobs/${id}/attempts`].includes(url)));

  attemptsStatus = 403;
  await assert.rejects(diagnose("--json"), ({ stderr, stdout }) =>
    stdout === "" && /403/.test(stderr) && !/hidden/.test(stderr));
});
