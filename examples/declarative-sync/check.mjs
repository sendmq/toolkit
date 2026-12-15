import { execFile } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

export async function checkConfig(file, { run, preview = false }) {
  const options = ["--file", file, "--json"];
  await run(["validate", ...options]);
  if (preview) await run(["diff", ...options]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file = "sendmq.yaml", option] = process.argv.slice(2);
  const cli = fileURLToPath(new URL("../../cli/bin/sendmq.mjs", import.meta.url));
  const execute = promisify(execFile);
  try {
    if (option && option !== "--preview") throw new Error("Use check.mjs [config file] [--preview].");
    await checkConfig(file, { preview: option === "--preview", run: async (args) => {
      const { stdout } = await execute(process.execPath, [cli, ...args]);
      process.stdout.write(stdout);
    } });
  } catch {
    console.error("SendMQ configuration check failed. Run CLI validate locally to inspect configuration errors.");
    process.exitCode = 1;
  }
}
