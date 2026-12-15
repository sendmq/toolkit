import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const examplePath = (file) => fileURLToPath(new URL(file, import.meta.url));

test("the runnable receiver fails once independently for each run and logs receipt", { timeout: 10000 }, async (t) => {
  const entry = fileURLToPath(new URL("./receiver.mjs", import.meta.url));
  const child = spawn(process.execPath, [entry, "0"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ready = await lines.next();
  assert.equal(ready.done, false);
  const { url } = JSON.parse(ready.value);

  const post = (run_id) => fetch(url, { method: "POST", body: JSON.stringify({ run_id }) });
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await post("bad input")).status, 400);
  assert.equal((await post("x".repeat(1024))).status, 413);
  for (const [run_id, attempt, status] of [
    ["test-a", 1, 503], ["test-b", 1, 503], ["test-a", 2, 204], ["test-b", 2, 204],
  ]) {
    const response = await post(run_id);
    assert.equal(response.status, status);
    await response.text();
    assert.deepEqual(JSON.parse((await lines.next()).value), { run_id, attempt, status });
  }
});

test("the recipe sees 503 then 204 and reuses the same job for a duplicate submission", { timeout: 15000 }, async (t) => {
  const receiver = spawn(process.execPath, [examplePath("./receiver.mjs"), "0"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => receiver.kill());
  const logs = createInterface({ input: receiver.stdout })[Symbol.asyncIterator]();
  const { url } = JSON.parse((await logs.next()).value);
  const workerURL = url.replace("127.0.0.1", "sendmq-retry-receiver");
  const requests = [];
  const attempts = [];
  const id = "job_fixture";
  let status = "pending";
  const api = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST" && req.url === "/v1/jobs") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const payload = JSON.parse(raw);
      requests.push({ payload, key: req.headers["idempotency-key"] });
      if (requests.length === 1) {
        assert.equal(payload.url, workerURL);
        assert.equal(payload.retry.max_attempts, 2);
        for (let number = 1; number <= 2; number++) {
          const result = await fetch(url, { method: "POST", body: JSON.stringify(payload.body) });
          attempts.push({ attempt_number: number, http_status: result.status });
          await result.text();
        }
        status = "succeeded";
      }
      res.writeHead(202).end(JSON.stringify({ id, status }));
      return;
    }
    if (req.url === `/v1/jobs/${id}/attempts`) {
      res.end(JSON.stringify({ attempts }));
      return;
    }
    if (req.url === `/v1/jobs/${id}`) {
      res.end(JSON.stringify({ id, status, attempt_count: attempts.length }));
      return;
    }
    res.writeHead(404).end("{}");
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api.close());
  const { stdout } = await promisify(execFile)(process.execPath, [examplePath("./run.mjs"), workerURL], {
    env: { ...process.env, SENDMQ_API_KEY: "test", SENDMQ_API_URL: `http://127.0.0.1:${api.address().port}` },
  });
  const result = JSON.parse(stdout);
  assert.equal(result.job_id, id);
  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.attempt_statuses, [503, 204]);
  assert.equal(result.duplicate_job_id, id);
  assert.equal(requests.length, 2);
  assert.ok(requests[0].key);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(JSON.parse((await logs.next()).value), { run_id: result.run_id, attempt: 1, status: 503 });
  assert.deepEqual(JSON.parse((await logs.next()).value), { run_id: result.run_id, attempt: 2, status: 204 });
});

test("Docker receiver announces its network hostname, while hosted API rejects private HTTP targets", { timeout: 10000 }, async (t) => {
  const child = spawn(process.execPath, [examplePath("./receiver.mjs"), "0", "--docker"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill());
  const logs = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const { url } = JSON.parse((await logs.next()).value);
  assert.equal(new URL(url).hostname, "sendmq-retry-receiver");
  const localURL = url.replace("sendmq-retry-receiver", "127.0.0.1");
  assert.equal((await fetch(localURL)).status, 405);
  await assert.rejects(promisify(execFile)(process.execPath, [examplePath("./run.mjs"), url], {
    env: { ...process.env, SENDMQ_API_KEY: "", SENDMQ_API_URL: "https://sendmq.example" },
  }), /set a loopback SENDMQ_API_URL/);
});
