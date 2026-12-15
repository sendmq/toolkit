import assert from "node:assert/strict";
import { test } from "node:test";
import { checkConfig } from "./declarative-sync/check.mjs";

test("CI validation stops on invalid input and requests only diff after validation", async () => {
  const calls = [];
  const run = async (args) => calls.push(args);
  await checkConfig("sendmq.yaml", { run, preview: true });
  assert.deepEqual(calls, [["validate", "--file", "sendmq.yaml", "--json"], ["diff", "--file", "sendmq.yaml", "--json"]]);
  calls.length = 0;
  await checkConfig("sendmq.yaml", { run });
  assert.equal(calls.length, 1);
  await assert.rejects(checkConfig("broken.yaml", { preview: true, run: async ([command]) => {
    assert.equal(command, "validate");
    throw new Error("invalid config");
  } }), /invalid config/);
});
