import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/sendmq.mjs", import.meta.url));
const run = promisify(execFile);

test("Svix inventory reads every page and redacts credentials, URL secrets, and provider errors", async (t) => {
  const requests = [];
  let mode = "ok";
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://fixture");
    const cursor = url.searchParams.get("iterator");
    requests.push([req.method, url.pathname, cursor, req.headers.authorization]);
    res.setHeader("content-type", "application/json");
    if (mode === "denied") {
      res.writeHead(403).end(JSON.stringify({ error: "fixture-secret" }));
      return;
    }
    res.end(JSON.stringify({
      data: [{ id: cursor ? "ep_second" : "ep_first", disabled: Boolean(cursor),
        url: "https://receiver.example/fixture-secret?token=fixture-secret", secret: "fixture-secret",
        filterTypes: ["invoice.paid"] }],
      done: Boolean(cursor) && mode !== "stuck", iterator: "next+page",
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = { ...process.env, SVIX_AUTH_TOKEN: "fixture-secret",
    SVIX_SERVER_URL: `http://127.0.0.1:${server.address().port}` };
  const inventory = () => run(process.execPath, [cli, "migrate", "svix-inventory", "app_fixture", "--json"], { env });

  const { stdout } = await inventory();
  assert.deepEqual(JSON.parse(stdout).endpoints.map(({ id, origin, disabled }) => [id, origin, disabled]), [
    ["ep_first", "https://receiver.example", false], ["ep_second", "https://receiver.example", true],
  ]);
  assert.doesNotMatch(stdout, /fixture-secret/);
  assert.deepEqual(requests, [
    ["GET", "/api/v1/app/app_fixture/endpoint", null, "Bearer fixture-secret"],
    ["GET", "/api/v1/app/app_fixture/endpoint", "next+page", "Bearer fixture-secret"],
  ]);

  mode = "stuck";
  await assert.rejects(inventory(), ({ stdout, stderr }) => !stdout && /pagination/i.test(stderr));
  mode = "denied";
  await assert.rejects(inventory(), ({ stdout, stderr }) => !stdout && /403/.test(stderr) && !/fixture-secret/.test(stderr));
});
