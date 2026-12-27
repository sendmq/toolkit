export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };

type RetryOptions = { max_attempts?: number; initial_backoff_ms?: number; max_backoff_ms?: number };
type RequestTarget = {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  headers?: Record<string, string>;
  body?: JSONValue;
  retry?: RetryOptions;
  secret_references?: { headers?: Record<string, string>; body?: Record<string, string> };
};
type AgentAction = { agent_run_id: string; ticket_id: string };

export type JobStatus = "pending" | "processing" | "retrying" | "succeeded" | "failed" | "canceled" | "expired";
export type JobType = "http_job" | "webhook_delivery" | "eventbridge_delivery" | "workflow_start";

export type CreateJobInput = RequestTarget & { queue?: string; priority?: "normal" | "high"; tags?: string[]; metadata?: Record<string, string>; delay_seconds?: number; parent_job_id?: string } & (
  | { agent_action?: never; run_at?: never; ordering_key?: string }
  | { agent_action: AgentAction; run_at: string; ordering_key?: never }
);

export type CreateJobResult = {
  id: string;
  queue: string;
  status: JobStatus;
  scheduled_at: string;
  status_url: string;
  delivery_id: string;
  action_id?: string;
};

export type Job = {
  metadata?: Record<string, string>;
  tags?: string[];
  id: string;
  tenant_id: string;
  type: JobType;
  status: JobStatus;
  queue?: string;
  priority?: "normal" | "high";
  target_url: string;
  http_method: string;
  scheduled_at: string;
  next_attempt_at: string;
  attempt_count: number;
  max_attempts: number;
  delivery_id: string;
  last_error?: string;
  waiting_reason?: "destination_paused" | "destination_rate_limit" | "destination_parallelism_limit" | "destination_circuit_open" | "queue_paused" | "ordering_key" | "parent_job";
  ordering_key?: string;
  parent_job_id?: string;
  agent_action?: AgentAction & {
    outcome?: "sent" | "skipped";
    reason?: "customer_replied" | "ticket_closed" | "no_longer_needed";
  };
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
};

export type JobListFilters = {
  tag?: string;
  status?: JobStatus;
  type?: JobType;
  queue?: string;
  parent_job_id?: string;
  agent_actions?: boolean;
  agent_run_id?: string;
  ticket_id?: string;
  q?: string;
  before?: string;
  limit?: number;
};

export type JobAttempt = {
  id: string;
  job_id: string;
  attempt_number: number;
  started_at: string;
  finished_at: string;
  http_status: number;
  duration_ms: number;
  error_code?: string;
  error_message?: string;
  retry_decision?: "backoff" | "retry_after" | "attempt_limit" | "non_retryable" | "delivery_deadline";
  endpoint_request_id?: string;
  response_excerpt?: string;
};

export type OverlapPolicy = "allow" | "skip" | "queue";

export type CreateScheduleInput = RequestTarget & {
  schedule_type: "one_time" | "cron";
  expression: string;
  timezone?: string;
  status?: "active" | "paused";
  overlap_policy?: OverlapPolicy;
  max_lateness_seconds?: number;
};

export type Schedule = {
  id: string;
  tenant_id: string;
  schedule_type: CreateScheduleInput["schedule_type"];
  expression: string;
  timezone: string;
  target_url: string;
  http_method: string;
  status: "active" | "paused" | "canceled";
  sync_status: "pending_sync" | "synced" | "pending_delete" | "deleted" | "sync_error";
  sync_error?: string;
  overlap_policy?: OverlapPolicy;
  max_lateness_seconds?: number;
  created_at: string;
  updated_at: string;
};

export type WebhookEventInput = { event_type: string; payload: JSONValue; endpoint_ids?: string[]; retry?: RetryOptions };
export type WebhookRetryPreset = "" | "single_attempt" | "extended";
export type IngressPreview = { matched: boolean; event_type?: string; endpoint_id?: string; payload?: JSONValue };
export type BackfillPreview = { scheduled_at: string; eligible: boolean; reason?: string; delivery_deadline?: string };
export type PublishedWebhookEvent = {
  event_id: string;
  event_type: string;
  deliveries: { id: string; delivery_id: string; endpoint_id: string; status: string; status_url: string }[];
};

export type WebhookApplication = {
  id: string;
  external_id: string;
  name: string;
  created_at: string;
};

export type WebhookRecoveryWindow = { from: string; to: string };
export type WebhookRecovery = WebhookRecoveryWindow & {
  id: string;
  endpoint_id: string;
  pending: boolean;
  created_at: string;
  completed_at?: string;
  items: {
    job_id: string;
    event_id: string;
    failed_at: string;
    outcome: "pending" | "queued" | "skipped" | "endpoint_unavailable";
    delivery_status?: string;
  }[];
};

type StepBase = {
  id: string;
  depends_on?: string[];
  when?: { step: string; field?: string; equals: JSONValue };
};

export type WorkflowStep = StepBase & (
  | { type: "http"; url: string; max_attempts?: number }
  | { type: "aws_lambda"; function_arn: string; max_attempts?: number }
  | { type: "sleep"; sleep_seconds: number }
  | { type: "wait_for_event" | "approval"; wait_timeout_seconds?: number }
);

export type WorkflowDefinition = {
  id: string;
  version: number;
  steps: WorkflowStep[];
};

export type StepStatus = "pending" | "running" | "waiting" | "retrying" | "succeeded" | "failed" | "canceled" | "skipped";

export type WorkflowStepState = {
  id: string;
  status: StepStatus;
  attempts: number;
  fence: number;
  output?: JSONValue;
  error?: string;
  http_status?: number;
  started_at?: string;
  finished_at?: string;
  due_at?: string;
  deadline_at?: string;
  lease_until?: string;
};

export type WorkflowExecutionSummary = {
  id: string;
  workflow_id: string;
  workflow_version: number;
  status: Exclude<StepStatus, "retrying" | "skipped">;
  created_at: string;
  completed_at?: string;
};

export type WorkflowExecution = WorkflowExecutionSummary & {
  input: JSONValue;
  steps: WorkflowStepState[];
  updated_at: string;
};

export type AIOptions = {
  model: string;
  billing_mode?: "byok" | "managed";
  json_schema?: { [key: string]: JSONValue };
  max_output_tokens?: number;
  max_attempts?: number;
  max_cost_microusd?: number;
  run_at?: string;
  callback_url?: string;
};

export type AIJobInput = AIOptions & { prompt: string };

export type AIBatchInput = AIOptions & { max_batch_cost_microusd?: number } & (
  | { items: { id: string; prompt: string }[] }
  | { format: "csv" | "jsonl"; data: string }
);

export type AIUsage = {
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  cache_write_tokens: number;
  estimated_cost_microusd?: number;
  incomplete: boolean;
  unpriced_responses: number;
};

export type AIJobBilling = {
  mode: "byok" | "managed";
  price_version: string;
  estimated_max_microusd: number;
  reserved_microusd: number;
  execution_microusd: number;
  model_microusd: number;
};

export type AIWallet = {
  enabled: boolean;
  managed_enabled: boolean;
  checkout_enabled: boolean;
  available_microusd: number;
  reserved_microusd: number;
  spent_microusd: number;
  execution_spent_microusd: number;
  model_spent_microusd: number;
  execution_microusd: number;
  top_up_usd_cents: number;
  price_version: string;
  managed_markup_bps: number;
  managed_models?: ({ model: string } & AIProviderRates[string])[];
};

type AICallback = { status: "waiting" | "queued" | "failed"; job_id?: string; error?: string };

export type AIJob = {
  id: string;
  batch_id?: string;
  item_id?: string;
  model: string;
  status: "pending" | "running" | "retrying" | "waiting_for_credits" | "succeeded" | "failed";
  attempts: number;
  error?: string;
  output?: JSONValue;
  usage: AIUsage;
  billing?: AIJobBilling;
  callback?: AICallback;
  created_at: string;
  completed_at?: string;
};

export type AIBatch = {
  id: string;
  model: string;
  status: "pending" | "running" | "waiting_for_credits" | "completed";
  billing_mode?: "byok" | "managed";
  estimated_max_microusd?: number;
  max_batch_cost_microusd?: number;
  charged_microusd?: number;
  total: number;
  pending: number;
  running: number;
  succeeded: number;
  failed: number;
  callback?: AICallback;
  created_at: string;
  run_at: string;
};

type AIProviderRates = Record<string, {
  input_microusd_per_1k: number;
  output_microusd_per_1k: number;
  cached_input_microusd_per_1k?: number;
  cache_write_microusd_per_1k?: number;
}>;

export type AIProviderID = "openai" | "deepseek" | "anthropic" | "gemini" | "openrouter";

export type AIProvider = {
  id: AIProviderID | string;
  configured: boolean;
  requests_per_minute?: number;
  rates?: AIProviderRates;
};

export type SendMQErrorDetail = {
  field?: string;
  code: string;
  message: string;
};

export class SendMQError extends Error {
  readonly code?: string;
  readonly requestId?: string;
  readonly details?: SendMQErrorDetail[];

  constructor(
    readonly status: number,
    readonly response: unknown,
    resource = "workflow",
  ) {
    super(`SendMQ ${resource} request failed with HTTP ${status}`);
    this.name = "SendMQError";
    if (response && typeof response === "object" && "error" in response) {
      const errObj = (response as { error?: Record<string, unknown> }).error;
      if (errObj && typeof errObj === "object") {
        if (typeof errObj.code === "string") this.code = errObj.code;
        if (typeof errObj.request_id === "string") this.requestId = errObj.request_id;
        if (Array.isArray(errObj.details)) this.details = errObj.details as SendMQErrorDetail[];
      }
    }
  }
}

export type SendMQOptions = {
  apiKey: string;
  baseURL?: string;
  maxRetries?: number;
  initialRetryDelayMs?: number;
};

export class SendMQ {
  private readonly apiKey: string;
  private readonly baseURL: string;
  private readonly maxRetries: number;
  private readonly initialRetryDelayMs: number;

  readonly jobs = {
    create: (body: CreateJobInput, options: { idempotencyKey?: string } = {}) =>
      this.request<CreateJobResult>("/v1/jobs", { method: "POST", body, idempotencyKey: options.idempotencyKey, idempotent: true }),
    list: (filters: JobListFilters = {}) => {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined) query.set(key, String(value));
      }
      return this.request<{ jobs: Job[]; next_cursor: string; next_page_cursor: string }>(
        query.size ? `/v1/jobs?${query}` : "/v1/jobs",
      );
    },
    get: (id: string) => this.request<Job>(`/v1/jobs/${encodeURIComponent(id)}`),
    attempts: (id: string) =>
      this.request<{ job_id: string; attempts: JobAttempt[] }>(`/v1/jobs/${encodeURIComponent(id)}/attempts`),
  };

  readonly schedules = {
    previewBackfill: (id: string, body: { scheduled_at: string; expected_target_url?: string }) =>
      this.request<BackfillPreview>(`/v1/schedules/${encodeURIComponent(id)}/backfill/preview`, { method: "POST", body }),
    create: (body: CreateScheduleInput) => this.request<Schedule>("/v1/schedules", { method: "POST", body }),
    list: () => this.request<{ schedules: Schedule[] }>("/v1/schedules"),
    get: (id: string) => this.request<Schedule>(`/v1/schedules/${encodeURIComponent(id)}`),
  };

  readonly webhooks = {
    previewIngress: (source: string, body: Record<string, JSONValue>) =>
      this.request<IngressPreview>(`/v1/webhook-ingress/${encodeURIComponent(source)}/preview`, { method: "POST", body }),
    setEndpointRetryPreset: (id: string, retry_preset: WebhookRetryPreset, applicationID?: string) => {
      const base = applicationID === undefined ? "/v1/webhook-endpoints" : `/v1/webhook-applications/${encodeURIComponent(applicationID)}/endpoints`;
      return this.request<{ id: string; retry_preset?: WebhookRetryPreset }>(`${base}/${encodeURIComponent(id)}`, { method: "PATCH", body: { retry_preset } });
    },
    publishEvent: (body: WebhookEventInput, options: { idempotencyKey?: string } = {}) =>
      this.request<PublishedWebhookEvent>("/v1/webhooks/deliver", {
        method: "POST", body, idempotencyKey: options.idempotencyKey, idempotent: true,
      }),
    createApplication: (body: { name: string; external_id: string }) =>
      this.request<WebhookApplication>("/v1/webhook-applications", { method: "POST", body }),
    listApplications: (before?: string) =>
      this.request<{ applications: WebhookApplication[]; next_before: string }>(
        "/v1/webhook-applications" + (before ? `?before=${encodeURIComponent(before)}` : ""),
      ),
    publish: (
      appID: string,
      body: { event_type: string; payload: JSONValue; endpoint_ids?: string[] },
      options: { idempotencyKey?: string } = {},
    ) => this.request<PublishedWebhookEvent>(`/v1/webhook-applications/${encodeURIComponent(appID)}/deliver`, { method: "POST", body, idempotent: true, ...options }),
    issuePortalLink: (appID: string, canManage = false) =>
      this.request<{ token: string; expires_at: string; can_manage: boolean }>(
        `/v1/webhook-applications/${encodeURIComponent(appID)}/portal-links`,
        { method: "POST", body: { can_manage: canManage } },
      ),
    revokePortalAccess: (appID: string) =>
      this.request<void>(`/v1/webhook-applications/${encodeURIComponent(appID)}/portal-links`, { method: "DELETE" }),
    recovery: {
      preview: (endpointID: string, body: WebhookRecoveryWindow) =>
        this.request<{ count: number; max_items: number }>(
          `/v1/webhook-endpoints/${encodeURIComponent(endpointID)}/recoveries/preview`, { method: "POST", body },
        ),
      start: (endpointID: string, body: WebhookRecoveryWindow, idempotencyKey: string) =>
        this.request<WebhookRecovery>(`/v1/webhook-endpoints/${encodeURIComponent(endpointID)}/recoveries`,
          { method: "POST", body, idempotencyKey, idempotent: true }),
      get: (endpointID: string, recoveryID: string) =>
        this.request<WebhookRecovery>(
          `/v1/webhook-endpoints/${encodeURIComponent(endpointID)}/recoveries/${encodeURIComponent(recoveryID)}`,
        ),
    },
  };

  readonly ai = {
    jobs: {
      create: (body: AIJobInput, options: { idempotencyKey?: string } = {}) =>
        this.request<AIJob>("/v1/ai/jobs", { method: "POST", body, idempotencyKey: options.idempotencyKey, idempotent: true }),
      get: (id: string) => this.request<AIJob>(`/v1/ai/jobs/${encodeURIComponent(id)}`),
    },
    batches: {
      create: (body: AIBatchInput, options: { idempotencyKey?: string } = {}) =>
        this.request<AIBatch>("/v1/ai/batches", { method: "POST", body, idempotencyKey: options.idempotencyKey, idempotent: true }),
      get: (id: string) => this.request<AIBatch>(`/v1/ai/batches/${encodeURIComponent(id)}`),
      results: (id: string, cursor?: string) => {
        const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
        return this.request<{ items: AIJob[]; next_cursor: string }>(
          `/v1/ai/batches/${encodeURIComponent(id)}/results${query}`,
        );
      },
    },
    providers: {
      list: () => this.request<{ providers: AIProvider[] }>("/v1/ai/providers"),
      configure: (id: AIProviderID, body: { api_key?: string; requests_per_minute?: number; rates?: AIProviderRates }) =>
        this.request<AIProvider>(`/v1/ai/providers/${encodeURIComponent(id)}`, { method: "PUT", body }),
      remove: (id: AIProviderID) => this.request<void>(`/v1/ai/providers/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },
    usage: () => this.request<AIUsage>("/v1/ai/usage"),
    balance: {
      get: () => this.request<AIWallet>("/v1/ai/balance"),
      checkout: () => this.request<{ checkout_id: string; url: string }>("/v1/ai/balance/checkout", { method: "POST" }),
    },
  };

  constructor(options: SendMQOptions) {
    this.apiKey = options.apiKey;
    this.baseURL = (options.baseURL ?? "https://sendmq.com").replace(/\/+$/, "");
    this.maxRetries =
      typeof options.maxRetries === "number" && Number.isFinite(options.maxRetries)
        ? Math.min(Math.max(0, Math.trunc(options.maxRetries)), 10)
        : 2;
    this.initialRetryDelayMs =
      typeof options.initialRetryDelayMs === "number" && Number.isFinite(options.initialRetryDelayMs)
        ? Math.min(Math.max(0, options.initialRetryDelayMs), 30_000)
        : 200;
  }

  workflow(definition: WorkflowDefinition) {
    const path = `/v1/workflows/${encodeURIComponent(definition.id)}`;
    return {
      register: () => this.request<WorkflowDefinition & { created_at: string }>(
        definition.version === 1 ? "/v1/workflows" : `${path}/versions`,
        { method: "POST", body: definition },
      ),
      run: (input: JSONValue, options: { idempotencyKey?: string } = {}) =>
        this.request<WorkflowExecution>(`${path}/run`, {
          method: "POST",
          body: { input, version: definition.version },
          idempotencyKey: options.idempotencyKey,
          idempotent: true,
        }),
    };
  }

  listWorkflows(cursor?: string) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return this.request<{ workflows: (WorkflowDefinition & { created_at: string })[]; next_cursor: string }>(
      `/v1/workflows${query}`,
    );
  }

  getWorkflow(id: string, version?: number) {
    const query = version === undefined ? "" : `?version=${encodeURIComponent(version)}`;
    return this.request<WorkflowDefinition & { created_at: string }>(
      `/v1/workflows/${encodeURIComponent(id)}${query}`,
    );
  }

  getExecution(id: string) {
    return this.request<WorkflowExecution>(this.executionPath(id));
  }

  listExecutions(options: { workflowId?: string; status?: WorkflowExecutionSummary["status"]; cursor?: string; limit?: number } = {}) {
    const query = new URLSearchParams();
    if (options.workflowId !== undefined) query.set("workflow_id", options.workflowId);
    if (options.status !== undefined) query.set("status", options.status);
    if (options.cursor !== undefined) query.set("cursor", options.cursor);
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    const suffix = query.size ? `?${query}` : "";
    return this.request<{ executions: WorkflowExecutionSummary[]; next_cursor: string }>(`/v1/executions${suffix}`);
  }

  getExecutionSteps(id: string) {
    return this.request<{ steps: WorkflowStepState[] }>(`${this.executionPath(id)}/steps`);
  }

  cancelExecution(id: string) {
    return this.request<WorkflowExecution>(`${this.executionPath(id)}/cancel`, { method: "POST" });
  }

  retryExecution(id: string) {
    return this.request<WorkflowExecution>(`${this.executionPath(id)}/retry`, { method: "POST" });
  }

  signalExecution(id: string, stepId: string, payload: JSONValue) {
    return this.request<WorkflowExecution>(`${this.executionPath(id)}/signals`, {
      method: "POST",
      body: { step_id: stepId, payload },
    });
  }

  private executionPath(id: string) {
    return `/v1/executions/${encodeURIComponent(id)}`;
  }

  private async request<T>(path: string, options: {
    method?: "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    idempotencyKey?: string;
    idempotent?: boolean;
  } = {}): Promise<T> {
    const method = options.method;
    // Only endpoints that actually consume Idempotency-Key are safe to retry. A POST
    // without one may already have committed on an ambiguous 5xx, so retrying it would
    // duplicate the resource (a schedule, workflow version, portal link, checkout, ...).
    const idempotent = options.idempotent === true;
    const retrySafe = idempotent || method === undefined || method === "PUT" || method === "DELETE";
    const rawKey = options.idempotencyKey;
    const idempotencyKey =
      rawKey !== undefined && rawKey !== "" ? rawKey : idempotent && method === "POST" ? globalThis.crypto.randomUUID() : undefined;

    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const headers = new Headers({ Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" });
      if (payload !== undefined) headers.set("Content-Type", "application/json");
      if (idempotencyKey !== undefined) headers.set("Idempotency-Key", idempotencyKey);

      let response: Response;
      try {
        response = await fetch(this.baseURL + path, {
          method,
          headers,
          body: payload,
          redirect: "error",
          signal: AbortSignal.timeout(35_000),
        });
      } catch (err) {
        lastError = err;
        if (attempt < this.maxRetries && retrySafe && isRetryableFetchError(err)) {
          await sleep(this.backoffMs(attempt));
          continue;
        }
        throw err;
      }

      if (response.ok) {
        if (response.status === 204) {
          await response.body?.cancel().catch(() => {});
          return undefined as T;
        }
        return await response.json() as T;
      }

      // 429 is rejected by rate-limiting middleware before execution, so it is always
      // safe to retry; ambiguous 5xx responses are only retried for idempotent operations.
      const retryable =
        response.status === 429 || (retrySafe && response.status >= 500 && response.status <= 599);
      if (retryable && attempt < this.maxRetries) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get("Retry-After"));
        await response.body?.cancel().catch(() => {});
        await sleep(retryAfterMs ?? this.backoffMs(attempt));
        continue;
      }

      const errorBody: unknown = await response.json().catch(() => null);
      const resource = path.split(/[/?]/, 4)[2];
      const label: Record<string, string> = {
        ai: "AI",
        jobs: "job",
        schedules: "schedule",
        webhooks: "webhook",
        "webhook-applications": "webhook",
        "webhook-endpoints": "webhook",
      };
      throw new SendMQError(response.status, errorBody, label[resource] ?? "workflow");
    }
    throw lastError;
  }

  private backoffMs(attempt: number): number {
    const base = Math.min(this.initialRetryDelayMs * Math.pow(2, attempt), 30_000);
    if (base <= 0) return 0;
    return Math.max(1, Math.floor(base * (0.5 + Math.random() * 0.5)));
  }
}

function isRetryableFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError") return false;
  // A per-attempt deadline is the most common transient failure and is safe to retry for
  // idempotent requests (guarded by the caller's retrySafe check).
  if (err.name === "TimeoutError") return true;
  if (/redirect/i.test(err.message)) return false;
  const cause = (err as { cause?: unknown }).cause;
  if (cause instanceof Error && /redirect/i.test(cause.message)) return false;
  return true;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(Number(trimmed) * 1000, 30_000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 30_000);
  }
  return null;
}

export type VerifyWebhookSignatureOptions = {
  secret: string;
  payload: string | Uint8Array;
  headers: Headers | Record<string, string | undefined>;
  toleranceSeconds?: number;
  now?: Date;
};

function getHeaderCaseInsensitive(headers: Headers | Record<string, string | undefined>, name: string): string {
  if (headers instanceof Headers) return headers.get(name) ?? "";
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === "string") return v;
  }
  return "";
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function decodeStrictBase64(input: string): Uint8Array | null {
  if (!input || input.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) {
    return null;
  }
  try {
    const bin = atob(input);
    if (bin.length === 0) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function parseStrictUnixSeconds(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const ts = Number(trimmed);
  return Number.isSafeInteger(ts) ? ts : null;
}

async function hmacSha256(keyBytes: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength) as ArrayBuffer,
  );
  return new Uint8Array(sig);
}

export async function verifyWebhookSignature(options: VerifyWebhookSignatureOptions): Promise<boolean> {
  const { secret, headers } = options;
  if (!secret) return false;
  const tolerance = options.toleranceSeconds ?? 300;
  const nowSec = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const encoder = new TextEncoder();
  const payloadBytes = typeof options.payload === "string" ? encoder.encode(options.payload) : options.payload;

  // 1. Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)
  const stdId = getHeaderCaseInsensitive(headers, "webhook-id");
  const stdTs = getHeaderCaseInsensitive(headers, "webhook-timestamp");
  const stdSig = getHeaderCaseInsensitive(headers, "webhook-signature");
  if (stdId && stdTs && stdSig) {
    const ts = parseStrictUnixSeconds(stdTs);
    if (ts === null || (tolerance > 0 && Math.abs(nowSec - ts) > tolerance)) return false;
    const rawSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
    if (!rawSecret) return false;
    const keyBytes = decodeStrictBase64(rawSecret) ?? encoder.encode(rawSecret);
    if (keyBytes.length === 0) return false;
    const prefix = encoder.encode(`${stdId}.${ts}.`);
    const signed = new Uint8Array(prefix.length + payloadBytes.length);
    signed.set(prefix, 0);
    signed.set(payloadBytes, prefix.length);
    const expectedBytes = await hmacSha256(keyBytes, signed);
    for (const part of stdSig.trim().split(/\s+/)) {
      if (!part.startsWith("v1,")) continue;
      const provided = decodeStrictBase64(part.slice(3));
      if (provided && timingSafeEqualBytes(expectedBytes, provided)) return true;
    }
    return false;
  }

  // 2. Legacy SendMQ headers (X-SendMQ-Signature / X-SendMQ-Signature-Next)
  const legacyHeaders = [
    getHeaderCaseInsensitive(headers, "x-sendmq-signature"),
    getHeaderCaseInsensitive(headers, "x-sendmq-signature-next"),
  ].filter(Boolean);
  for (const header of legacyHeaders) {
    let tsStr = "";
    let v1Hex = "";
    for (const part of header.split(",")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k === "t") tsStr = v;
      if (k === "v1") v1Hex = v;
    }
    if (!tsStr || !v1Hex || v1Hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(v1Hex)) continue;
    const ts = parseStrictUnixSeconds(tsStr);
    if (ts === null || (tolerance > 0 && Math.abs(nowSec - ts) > tolerance)) continue;
    const prefix = encoder.encode(`${ts}.`);
    const signed = new Uint8Array(prefix.length + payloadBytes.length);
    signed.set(prefix, 0);
    signed.set(payloadBytes, prefix.length);
    const expectedBytes = await hmacSha256(encoder.encode(secret), signed);
    const provided = new Uint8Array(v1Hex.length / 2);
    for (let i = 0; i < provided.length; i++) {
      provided[i] = Number.parseInt(v1Hex.slice(i * 2, i * 2 + 2), 16);
    }
    if (timingSafeEqualBytes(expectedBytes, provided)) return true;
  }
  return false;
}
