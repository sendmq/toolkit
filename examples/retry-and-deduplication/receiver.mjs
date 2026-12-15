import { createServer } from "node:http";

const port = Number(process.argv.slice(2).find((arg) => arg !== "--docker") ?? 8787);
const host = process.argv.includes("--docker") ? "0.0.0.0" : "127.0.0.1";
const counts = new Map();

const server = createServer(async (req, res) => {
  if (req.url !== "/delivery") {
    res.writeHead(404).end();
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { Allow: "POST" }).end();
    return;
  }

  const chunks = [];
  let bytes = 0;
  let runID;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > 1024) {
        res.writeHead(413).end();
        req.resume();
        return;
      }
      chunks.push(chunk);
    }
    runID = JSON.parse(Buffer.concat(chunks).toString())?.run_id;
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (typeof runID !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(runID)) {
    res.writeHead(400).end();
    return;
  }

  const attempt = (counts.get(runID) ?? 0) + 1;
  if (counts.size >= 1000 && attempt === 1) {
    res.writeHead(429).end();
    return;
  }
  counts.set(runID, attempt);
  const status = attempt === 1 ? 503 : 204;
  console.log(JSON.stringify({ run_id: runID, attempt, status }));
  res.writeHead(status).end();
});

server.listen(port, host, () => {
  const receiverHost = host === "0.0.0.0" ? "sendmq-retry-receiver" : host;
  console.log(JSON.stringify({ url: `http://${receiverHost}:${server.address().port}/delivery` }));
});
