import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

for (const [name, executable, file, enabled] of [
  ["Python", process.env.SENDMQ_PYTHON, "python.py", process.env.SENDMQ_PYTHON],
  ["Laravel", process.env.SENDMQ_PHP || "php", "laravel.php", process.env.SENDMQ_PHP_AUTOLOAD],
]) {
  test(`${name} quickstart enqueues a job and reads its status using the installed package`, { skip: !enabled }, async (t) => {
    const requests = [];
    const fixture = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      requests.push([req.method, req.url, req.headers.authorization, body && JSON.parse(body)]);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "job_fixture", status: "pending" }));
    });
    fixture.listen(0, "127.0.0.1");
    await once(fixture, "listening");
    t.after(() => fixture.close());
    const target = "https://receiver.example/sdk-quickstart";
    const { stdout } = await run(executable, [fileURLToPath(new URL(`./sdk-quickstarts/${file}`, import.meta.url))], {
      env: { ...process.env, SENDMQ_API_URL: `http://127.0.0.1:${fixture.address().port}`,
        SENDMQ_API_KEY: "smq_fixture", SENDMQ_TARGET_URL: target },
    });
    assert.deepEqual(JSON.parse(stdout), { job_id: "job_fixture", status: "pending" });
    assert.deepEqual(requests, [
      ["POST", "/v1/jobs", "Bearer smq_fixture", { url: target }],
      ["GET", "/v1/jobs/job_fixture", "Bearer smq_fixture", ""],
    ]);
  });
}
