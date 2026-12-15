import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { buildSvixPreview } from "../src/svix-preview.mjs";

test("migration preview compares destinations without exposing credentials or writing changes", () => {
  const url = "https://receiver.example/webhook?key=fixture-secret";
  const source = [{ id: "ep_source", url, disabled: false, filterTypes: ["invoice.paid"] }];
  const target = [{ id: "whk_target", url, enabled: false, event_types: ["invoice.paid"] }];
  const mapping = { ep_source: "whk_target" };

  assert.deepEqual(buildSvixPreview(source, target, mapping), [
    { sourceID: "ep_source", targetID: "whk_target", action: "enable" },
  ]);
  assert.equal(target[0].enabled, false);
  const input = JSON.stringify({ source, target, mapping });
  const cli = spawnSync(process.execPath, ["bin/sendmq.mjs", "migrate", "svix-preview", "--json"], {
    cwd: new URL("../", import.meta.url), input, encoding: "utf8",
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), { steps: buildSvixPreview(source, target, mapping) });
  assert.doesNotMatch(cli.stdout, /fixture-secret/);
  assert.throws(() => buildSvixPreview(source, [{ ...target[0], url: "https://other.example" }], mapping),
    (error) => /receiver URL differs/i.test(error.message) && !error.message.includes("fixture-secret"));
});
