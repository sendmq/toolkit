import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

export class SendMQAPIError extends Error {
  constructor(status, response, method, path) {
    const errObj = response && typeof response === "object" ? response.error : null;
    const code = errObj && typeof errObj.code === "string" ? errObj.code : undefined;
    const msg = errObj && typeof errObj.message === "string" ? errObj.message : `HTTP ${status}`;
    super(`SendMQ ${method} ${path} failed (${status}${code ? ` ${code}` : ""}): ${msg}`);
    this.name = "SendMQAPIError";
    this.status = status;
    this.code = code;
    this.response = response;
    this.details = errObj && Array.isArray(errObj.details) ? errObj.details : undefined;
  }
}

export class SendMQCLIClient {
  constructor({ apiKey, baseURL = "https://sendmq.com", maxRetries = 2 } = {}) {
    if (!apiKey) {
      throw new Error("SENDMQ_API_KEY is required (set SENDMQ_API_KEY env var or pass --api-key).");
    }
    this.apiKey = apiKey;
    this.baseURL = baseURL.replace(/\/+$/, "");
    this.maxRetries = maxRetries;
  }

  async request(path, { method = "GET", body, rawJSON, rawResponse = false, idempotencyKey, idempotent = false } = {}) {
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
      "User-Agent": `@sendmq/cli/${version}`,
    };
    if (body !== undefined || rawJSON !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (idempotencyKey) {
      headers["Idempotency-Key"] = idempotencyKey;
    }

    const canRetry = method === "GET" || method === "HEAD" || method === "DELETE" || idempotent;
    let attempt = 0;

    while (true) {
      let res;
      try {
        res = await fetch(`${this.baseURL}${path}`, {
          method,
          headers,
          body: rawJSON ?? (body !== undefined ? JSON.stringify(body) : undefined),
          redirect: "manual",
          signal: AbortSignal.timeout(35_000),
        });
      } catch (err) {
        if (canRetry && attempt < this.maxRetries) {
          attempt++;
          await new Promise((r) => setTimeout(r, 200 * 2 ** (attempt - 1)));
          continue;
        }
        throw err;
      }

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel();
        throw new SendMQAPIError(res.status, null, method, path);
      }
      if (res.status === 204) return null;

      const text = await res.text();
      if (res.ok && rawResponse) return text;
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { raw: text };
        }
      }

      if (res.ok) return data;

      if (canRetry && (res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
        attempt++;
        const retryAfter = Number.parseInt(res.headers.get("retry-after") ?? "", 10);
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 200 * 2 ** (attempt - 1);
        await new Promise((r) => setTimeout(r, Math.min(delayMs, 5000)));
        continue;
      }

      throw new SendMQAPIError(res.status, data, method, path);
    }
  }

  // Jobs
  createJob(body, idempotencyKey) {
    return this.request("/v1/jobs", { method: "POST", body, idempotencyKey, idempotent: Boolean(idempotencyKey) });
  }
  listJobs(filters = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    return this.request(qs.size ? `/v1/jobs?${qs}` : "/v1/jobs");
  }
  getJob(id) {
    return this.request(`/v1/jobs/${encodeURIComponent(id)}`);
  }
  getJobAttempts(id) {
    return this.request(`/v1/jobs/${encodeURIComponent(id)}/attempts`);
  }
  retryJob(id) {
    return this.request(`/v1/jobs/${encodeURIComponent(id)}/retry`, { method: "POST" });
  }
  cancelJob(id) {
    return this.request(`/v1/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  }

  // Schedules
  listSchedules() {
    return this.request("/v1/schedules");
  }
  getSchedule(id) {
    return this.request(`/v1/schedules/${encodeURIComponent(id)}`);
  }
  createSchedule(body) {
    return this.request("/v1/schedules", { method: "POST", body });
  }
  previewSchedule(body) {
    return this.request("/v1/schedules/preview", { method: "POST", body });
  }
  previewBackfill(id, body) {
    return this.request(`/v1/schedules/${encodeURIComponent(id)}/backfill/preview`, { method: "POST", body });
  }
  updateSchedule(id, body) {
    return this.request(`/v1/schedules/${encodeURIComponent(id)}`, { method: "PATCH", body });
  }
  deleteSchedule(id) {
    return this.request(`/v1/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  runScheduleOnce(id) {
    return this.request(`/v1/schedules/${encodeURIComponent(id)}/run-once`, { method: "POST" });
  }

  // Webhooks
  listWebhookEvents({ limit, before } = {}) {
    const query = new URLSearchParams();
    if (limit) query.set("limit", String(limit));
    if (before) query.set("before", before);
    return this.request(query.size ? `/v1/webhook-events?${query}` : "/v1/webhook-events");
  }
  /** Returns the payload exactly as published, so a local signature covers the same bytes. */
  getWebhookEventPayload(id) {
    return this.request(`/v1/webhook-events/${encodeURIComponent(id)}/payload`, { rawResponse: true });
  }
  previewIngress(source, rawJSON) {
    return this.request(`/v1/webhook-ingress/${encodeURIComponent(source)}/preview`, { method: "POST", rawJSON, rawResponse: true });
  }
  deliverWebhook(body, idempotencyKey) {
    return this.request("/v1/webhooks/deliver", { method: "POST", body, idempotencyKey, idempotent: Boolean(idempotencyKey) });
  }
  listWebhookEndpoints() {
    return this.request("/v1/webhook-endpoints");
  }
  createWebhookEndpoint(body) {
    return this.request("/v1/webhook-endpoints", { method: "POST", body });
  }
  updateWebhookEndpoint(id, body) {
    return this.request(`/v1/webhook-endpoints/${encodeURIComponent(id)}`, { method: "PATCH", body });
  }
  deleteWebhookEndpoint(id) {
    return this.request(`/v1/webhook-endpoints/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  testWebhookEndpoint(id, { eventType, idempotencyKey }) {
    return this.request(`/v1/webhook-endpoints/${encodeURIComponent(id)}/test`, {
      method: "POST",
      body: eventType ? { event_type: eventType } : undefined,
      idempotencyKey,
      idempotent: true,
    });
  }
}
