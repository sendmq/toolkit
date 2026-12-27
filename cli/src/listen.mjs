import { createHmac, randomBytes } from "node:crypto";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Accepts a port, a path-less host, or a URL, and keeps payloads on this computer. */
export function resolveForwardTarget(value) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error("--forward-to is required, for example --forward-to localhost:3000/webhooks");
  const raw = /^\d+$/.test(text) ? `http://localhost:${text}` : /^https?:\/\//i.test(text) ? text : `http://${text}`;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid --forward-to "${text}"`);
  }
  if (!LOCAL_HOSTS.has(url.hostname) && !url.hostname.endsWith(".localhost")) {
    throw new Error("--forward-to must be a local address (localhost, 127.0.0.1, or [::1])");
  }
  if (url.username || url.password) throw new Error("--forward-to must not contain credentials");
  return url.href;
}

export function newListenSecret() {
  return `whsec_${randomBytes(24).toString("base64")}`;
}

function standardKey(secret) {
  const raw = secret.replace(/^whsec_/, "");
  const decoded = Buffer.from(raw, "base64");
  return decoded.length > 0 && decoded.toString("base64") === raw ? decoded : Buffer.from(raw);
}

/** Builds the headers a real SendMQ delivery carries, signed with the listener's secret. */
export function deliveryHeaders(event, body, secret, now = Date.now()) {
  const timestamp = String(Math.floor(now / 1000));
  const id = `local_${event.id}`;
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const standard = createHmac("sha256", standardKey(secret)).update(`${id}.${timestamp}.${body}`).digest("base64");
  return {
    "Content-Type": "application/json",
    "X-SendMQ-Webhook-Id": id,
    "X-SendMQ-Event-Id": event.id,
    "X-SendMQ-Event-Type": event.event_type,
    "X-SendMQ-Timestamp": timestamp,
    "X-SendMQ-Signature": `t=${timestamp},v1=${signature}`,
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${standard}`,
  };
}

const sleep = (ms, signal) =>
  new Promise((done) => {
    if (signal?.aborted) return done();
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      done();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });

/** Returns events after the checkpoint from oldest to newest. The API lists newest first. */
async function eventsSince(client, checkpoint, seen) {
  const fresh = [];
  let before;
  for (let page = 0; page < 20; page++) {
    const result = await client.listWebhookEvents({ limit: 100, before });
    const events = result.events ?? [];
    for (const event of events) {
      if (Date.parse(event.created_at) >= checkpoint && !seen.has(event.id)) fresh.push(event);
    }
    before = result.next_before;
    if (!before || events.length === 0 || Date.parse(events.at(-1).created_at) < checkpoint) return fresh.reverse();
  }
  throw new Error("More than 2,000 new events arrived between polls. Restart with --event-type to narrow the stream.");
}

/**
 * Polls workspace events and forwards each one to a local URL once. Forwarding never changes the
 * original deliveries and does not count as usage.
 */
export async function listen(client, { target, secret, eventTypes = [], intervalMs = 2000, signal, onEvent = () => {}, onError = () => {} }) {
  // Events are written before they are listed, so re-reading a short overlap catches late commits.
  const overlapMs = 10_000;
  const seen = new Map();
  const latest = await client.listWebhookEvents({ limit: 100 });
  let newest = 0;
  for (const event of latest.events ?? []) {
    const at = Date.parse(event.created_at);
    seen.set(event.id, at);
    newest = Math.max(newest, at);
  }
  while (!signal?.aborted) {
    try {
      for (const event of await eventsSince(client, newest - overlapMs, seen)) {
        if (signal?.aborted) return;
        const at = Date.parse(event.created_at);
        if (eventTypes.length === 0 || eventTypes.includes(event.event_type)) {
          const body = await client.getWebhookEventPayload(event.id);
          const started = Date.now();
          let status;
          let error;
          try {
            const response = await fetch(target, {
              method: "POST",
              headers: deliveryHeaders(event, body, secret),
              body,
              redirect: "manual",
              signal: AbortSignal.timeout(30_000),
            });
            await response.body?.cancel();
            status = response.status;
          } catch (err) {
            error = err.cause?.code ?? err.message;
          }
          onEvent({ id: event.id, event_type: event.event_type, status, error, duration_ms: Date.now() - started });
        }
        seen.set(event.id, at);
        newest = Math.max(newest, at);
      }
      for (const [id, at] of seen) if (at < newest - 2 * overlapMs) seen.delete(id);
    } catch (err) {
      // Bad credentials or a missing scope will not fix themselves.
      if (err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 404) throw err;
      onError(err);
    }
    await sleep(intervalMs, signal);
  }
}
