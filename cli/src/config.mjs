import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { parseYAML } from "./yaml.mjs";

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const ALLOWED_SCHEDULE_TYPES = new Set(["cron", "one_time"]);
const ALLOWED_SCHEDULE_STATUSES = new Set(["active", "paused"]);
const ROOT_KEYS = new Set(["$schema", "version", "api_url", "schedules", "webhook_endpoints"]);
const SCHEDULE_KEYS = new Set([
  "id",
  "name",
  "schedule_type",
  "expression",
  "timezone",
  "url",
  "method",
  "status",
  "headers",
  "body",
  "retry",
  "max_lateness_seconds",
]);
const ENDPOINT_KEYS = new Set(["id", "name", "url", "enabled", "test_only", "event_types"]);

const DEFAULT_CONFIG_CANDIDATES = ["sendmq.yaml", "sendmq.yml", "sendmq.json"];

export function findConfigPath(explicitPath, cwd = process.cwd()) {
  if (explicitPath) {
    const full = resolve(cwd, explicitPath);
    if (!existsSync(full)) {
      throw new Error(`Config file not found: ${explicitPath}`);
    }
    return full;
  }
  for (const name of DEFAULT_CONFIG_CANDIDATES) {
    const candidate = resolve(cwd, name);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `No SendMQ config file found (looked for ${DEFAULT_CONFIG_CANDIDATES.join(", ")}). Run 'sendmq init' to create one.`,
  );
}

export function interpolateEnv(value, env = process.env, missing = []) {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_match, name, fallback) => {
      if (Object.hasOwn(env, name) && env[name] !== undefined && env[name] !== "") {
        return env[name];
      }
      if (fallback !== undefined) {
        return fallback;
      }
      missing.push(name);
      return "";
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateEnv(item, env, missing));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, interpolateEnv(item, env, missing)]));
  }
  return value;
}

export function validateConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return ["Config root must be an object"];
  }
  for (const key of Object.keys(raw)) {
    if (!ROOT_KEYS.has(key)) {
      errors.push(`Unknown root key "${key}"`);
    }
  }
  if (raw.version !== 1) {
    errors.push(`"version" must be 1 (got ${JSON.stringify(raw.version)})`);
  }
  if (raw.api_url !== undefined && (typeof raw.api_url !== "string" || !raw.api_url.trim())) {
    errors.push(`"api_url" must be a non-empty string`);
  }

  if (raw.schedules !== undefined) {
    if (!Array.isArray(raw.schedules)) {
      errors.push(`"schedules" must be an array`);
    } else {
      raw.schedules.forEach((s, idx) => {
        const prefix = `schedules[${idx}]`;
        if (!s || typeof s !== "object" || Array.isArray(s)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        for (const key of Object.keys(s)) {
          if (!SCHEDULE_KEYS.has(key)) {
            errors.push(`${prefix}: unknown field "${key}"`);
          }
        }
        if (!ALLOWED_SCHEDULE_TYPES.has(s.schedule_type)) {
          errors.push(`${prefix}.schedule_type must be "cron" or "one_time"`);
        }
        if (typeof s.expression !== "string" || !s.expression.trim()) {
          errors.push(`${prefix}.expression must be a non-empty string`);
        }
        if (typeof s.url !== "string" || !s.url.trim()) {
          errors.push(`${prefix}.url must be a non-empty string`);
        }
        if (s.method !== undefined && !ALLOWED_METHODS.has(s.method)) {
          errors.push(`${prefix}.method must be one of ${[...ALLOWED_METHODS].join(", ")}`);
        }
        if (s.status !== undefined && !ALLOWED_SCHEDULE_STATUSES.has(s.status)) {
          errors.push(`${prefix}.status must be "active" or "paused"`);
        }
        if (s.headers !== undefined && (typeof s.headers !== "object" || s.headers === null || Array.isArray(s.headers))) {
          errors.push(`${prefix}.headers must be a key-value string map`);
        }
      });
    }
  }

  if (raw.webhook_endpoints !== undefined) {
    if (!Array.isArray(raw.webhook_endpoints)) {
      errors.push(`"webhook_endpoints" must be an array`);
    } else {
      raw.webhook_endpoints.forEach((ep, idx) => {
        const prefix = `webhook_endpoints[${idx}]`;
        if (!ep || typeof ep !== "object" || Array.isArray(ep)) {
          errors.push(`${prefix} must be an object`);
          return;
        }
        for (const key of Object.keys(ep)) {
          if (!ENDPOINT_KEYS.has(key)) {
            errors.push(`${prefix}: unknown field "${key}"`);
          }
        }
        if (typeof ep.url !== "string" || !ep.url.trim()) {
          errors.push(`${prefix}.url must be a non-empty string`);
        }
        if (ep.enabled !== undefined && typeof ep.enabled !== "boolean") {
          errors.push(`${prefix}.enabled must be a boolean`);
        }
        if (ep.test_only !== undefined && typeof ep.test_only !== "boolean") {
          errors.push(`${prefix}.test_only must be a boolean`);
        }
        if (ep.event_types !== undefined && (!Array.isArray(ep.event_types) || ep.event_types.some((e) => typeof e !== "string"))) {
          errors.push(`${prefix}.event_types must be an array of strings`);
        }
      });
    }
  }

  return errors;
}

export function loadConfig(explicitPath, { cwd = process.cwd(), env = process.env, allowMissingEnv = false } = {}) {
  const filePath = findConfigPath(explicitPath, cwd);
  const rawText = readFileSync(filePath, "utf8");
  const ext = extname(filePath).toLowerCase();
  const parsed = ext === ".json" ? JSON.parse(rawText) : parseYAML(rawText);

  const missingEnv = [];
  const resolved = interpolateEnv(parsed, env, missingEnv);
  if (missingEnv.length > 0 && !allowMissingEnv) {
    const unique = [...new Set(missingEnv)];
    throw new Error(`Missing required environment variable(s) referenced in ${filePath}: ${unique.join(", ")}`);
  }

  const errors = validateConfig(resolved);
  if (errors.length > 0) {
    throw new Error(`Invalid SendMQ config (${filePath}):\n- ${errors.join("\n- ")}`);
  }

  return {
    filePath,
    config: {
      version: 1,
      api_url: resolved.api_url,
      schedules: resolved.schedules ?? [],
      webhook_endpoints: resolved.webhook_endpoints ?? [],
    },
  };
}
