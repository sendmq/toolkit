function arraysEqual(a = [], b = []) {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

function explicitBindings(desired, remote, resource) {
  const bindings = new Map();
  for (const { id } of desired) {
    if (!id) continue;
    if (bindings.has(id)) {
      throw new Error(`Could not bind ${resource} ${id}: ID appears more than once in the configuration.`);
    }
    const match = remote.find((item) => item.id === id);
    if (!match) {
      throw new Error(`Could not bind ${resource} ${id}: ID is missing from the workspace resource list. Check the workspace and configuration.`);
    }
    bindings.set(id, match);
  }
  return bindings;
}

function toScheduleCreatePayload(desired) {
  const payload = {
    schedule_type: desired.schedule_type,
    expression: desired.expression,
    url: desired.url,
  };
  if (desired.timezone !== undefined) payload.timezone = desired.timezone;
  if (desired.method !== undefined) payload.method = desired.method;
  if (desired.status !== undefined) payload.status = desired.status;
  if (desired.headers !== undefined) payload.headers = desired.headers;
  if (desired.body !== undefined) payload.body = desired.body;
  if (desired.retry !== undefined) payload.retry = desired.retry;
  if (desired.max_lateness_seconds !== undefined) payload.max_lateness_seconds = desired.max_lateness_seconds;
  return payload;
}

function diffSchedule(desired, remote) {
  if (remote.schedule_type && desired.schedule_type !== remote.schedule_type) {
    throw new Error(`Schedule ${remote.id}: schedule_type cannot be changed in place. Use a new schedule for the desired type.`);
  }
  if (remote.http_method && desired.method !== undefined && desired.method !== remote.http_method) {
    throw new Error(`Schedule ${remote.id}: method cannot be changed in place. Use a new schedule for the desired method.`);
  }
  const patch = {};
  const changes = [];
  if (desired.expression !== remote.expression) {
    patch.expression = desired.expression;
    changes.push(`expression: ${remote.expression} -> ${desired.expression}`);
  }
  const desiredTz = desired.timezone ?? "UTC";
  if (desired.timezone !== undefined && desiredTz !== (remote.timezone ?? "UTC")) {
    patch.timezone = desired.timezone;
    changes.push(`timezone: ${remote.timezone} -> ${desired.timezone}`);
  }
  if (desired.url !== remote.target_url) {
    patch.url = desired.url;
    changes.push(`url: ${remote.target_url} -> ${desired.url}`);
  }
  if (desired.status !== undefined && desired.status !== remote.status) {
    patch.status = desired.status;
    changes.push(`status: ${remote.status} -> ${desired.status}`);
  }
  if (desired.max_lateness_seconds !== undefined && desired.max_lateness_seconds !== remote.max_lateness_seconds) {
    patch.max_lateness_seconds = desired.max_lateness_seconds;
    changes.push(`max_lateness_seconds: ${remote.max_lateness_seconds ?? "unset"} -> ${desired.max_lateness_seconds}`);
  }
  if (desired.headers !== undefined) {
    patch.headers = desired.headers;
    changes.push("headers: replace configured values");
  }
  if (desired.body !== undefined) {
    patch.body = desired.body;
    changes.push("body: replace configured value");
  }
  // The API omits headers and payload, so explicit values must be reapplied.
  if (changes.length === 0) return null;
  return { patch, changes };
}

function toEndpointPayload(desired) {
  const payload = { url: desired.url };
  if (desired.enabled !== undefined) payload.enabled = desired.enabled;
  if (desired.test_only !== undefined) payload.test_only = desired.test_only;
  if (desired.event_types !== undefined) payload.event_types = desired.event_types;
  return payload;
}

function diffEndpoint(desired, remote) {
  const patch = {};
  const changes = [];
  if (desired.url !== remote.url) {
    patch.url = desired.url;
    changes.push(`url: ${remote.url} -> ${desired.url}`);
  }
  if (desired.enabled !== undefined && desired.enabled !== Boolean(remote.enabled)) {
    patch.enabled = desired.enabled;
    changes.push(`enabled: ${remote.enabled} -> ${desired.enabled}`);
  }
  if (desired.test_only !== undefined && desired.test_only !== Boolean(remote.test_only)) {
    patch.test_only = desired.test_only;
    changes.push(`test_only: ${remote.test_only} -> ${desired.test_only}`);
  }
  if (desired.event_types !== undefined && !arraysEqual(desired.event_types, remote.event_types ?? [])) {
    patch.event_types = desired.event_types;
    changes.push(`event_types: [${(remote.event_types ?? []).join(", ")}] -> [${desired.event_types.join(", ")}]`);
  }
  if (changes.length === 0) return null;
  return { patch, changes };
}

export async function planSync(config, client, { prune = false } = {}) {
  const actions = [];

  // 1. Schedules
  const desiredSchedules = config.schedules ?? [];
  if (desiredSchedules.length > 0 || prune) {
    const res = await client.listSchedules();
    const remoteSchedules = (res?.schedules ?? []).filter((s) => s.status !== "canceled");
    const bindings = explicitBindings(desiredSchedules, remoteSchedules, "schedule");
    const matchedRemoteIds = new Set();
    const unbound = (item) => !bindings.has(item.id) && !matchedRemoteIds.has(item.id);

    for (const desired of desiredSchedules) {
      const label = desired.name || `${desired.expression} -> ${desired.url}`;
      let remote = null;
      if (desired.id) {
        remote = bindings.get(desired.id);
      } else {
        remote =
          remoteSchedules.find(
            (r) => unbound(r) && r.target_url === desired.url && r.expression === desired.expression,
          ) ?? remoteSchedules.find((r) => unbound(r) && r.target_url === desired.url);
      }

      if (!remote) {
        actions.push({
          resource: "schedule",
          action: "create",
          label,
          payload: toScheduleCreatePayload(desired),
        });
      } else {
        matchedRemoteIds.add(remote.id);
        const diff = diffSchedule(desired, remote);
        if (diff) {
          actions.push({
            resource: "schedule",
            action: "update",
            id: remote.id,
            label,
            changes: diff.changes,
            payload: diff.patch,
          });
        } else {
          actions.push({
            resource: "schedule",
            action: "unchanged",
            id: remote.id,
            label,
          });
        }
      }
    }

    for (const remote of remoteSchedules) {
      if (!matchedRemoteIds.has(remote.id)) {
        actions.push({
          resource: "schedule",
          action: prune ? "delete" : "remote_only",
          id: remote.id,
          label: `${remote.expression} -> ${remote.target_url}`,
        });
      }
    }
  }

  // 2. Webhook endpoints
  const desiredEndpoints = config.webhook_endpoints ?? [];
  if (desiredEndpoints.length > 0 || prune) {
    const res = await client.listWebhookEndpoints();
    const remoteEndpoints = res?.endpoints ?? [];
    const bindings = explicitBindings(desiredEndpoints, remoteEndpoints, "webhook endpoint");
    const matchedRemoteIds = new Set();

    for (const desired of desiredEndpoints) {
      const label = desired.name || desired.url;
      const remote = desired.id
        ? bindings.get(desired.id)
        : remoteEndpoints.find((r) => !bindings.has(r.id) && !matchedRemoteIds.has(r.id) && r.url === desired.url);

      if (!remote) {
        actions.push({
          resource: "webhook_endpoint",
          action: "create",
          label,
          payload: toEndpointPayload(desired),
        });
      } else {
        matchedRemoteIds.add(remote.id);
        const diff = diffEndpoint(desired, remote);
        if (diff) {
          actions.push({
            resource: "webhook_endpoint",
            action: "update",
            id: remote.id,
            label,
            changes: diff.changes,
            payload: diff.patch,
          });
        } else {
          actions.push({
            resource: "webhook_endpoint",
            action: "unchanged",
            id: remote.id,
            label,
          });
        }
      }
    }

    for (const remote of remoteEndpoints) {
      if (!matchedRemoteIds.has(remote.id)) {
        actions.push({
          resource: "webhook_endpoint",
          action: prune ? "delete" : "remote_only",
          id: remote.id,
          label: remote.url,
        });
      }
    }
  }

  const summary = {
    create: actions.filter((a) => a.action === "create").length,
    update: actions.filter((a) => a.action === "update").length,
    delete: actions.filter((a) => a.action === "delete").length,
    unchanged: actions.filter((a) => a.action === "unchanged").length,
    remote_only: actions.filter((a) => a.action === "remote_only").length,
  };

  return { actions, summary };
}

export async function applySync(plan, client, { dryRun = false } = {}) {
  const results = [];
  for (const item of plan.actions) {
    if (item.action === "unchanged" || item.action === "remote_only") {
      results.push({ ...item, applied: false });
      continue;
    }
    if (dryRun) {
      results.push({ ...item, applied: false, dry_run: true });
      continue;
    }

    if (item.resource === "schedule") {
      if (item.action === "create") {
        const created = await client.createSchedule(item.payload);
        results.push({ ...item, applied: true, id: created?.id, result: created });
      } else if (item.action === "update") {
        const updated = await client.updateSchedule(item.id, item.payload);
        results.push({ ...item, applied: true, result: updated });
      } else if (item.action === "delete") {
        const deleted = await client.deleteSchedule(item.id);
        results.push({ ...item, applied: true, result: deleted });
      }
    } else if (item.resource === "webhook_endpoint") {
      if (item.action === "create") {
        const created = await client.createWebhookEndpoint(item.payload);
        results.push({ ...item, applied: true, id: created?.id, result: created });
      } else if (item.action === "update") {
        const updated = await client.updateWebhookEndpoint(item.id, item.payload);
        results.push({ ...item, applied: true, result: updated });
      } else if (item.action === "delete") {
        await client.deleteWebhookEndpoint(item.id);
        results.push({ ...item, applied: true });
      }
    }
  }
  return { results, summary: plan.summary, dry_run: dryRun };
}

export function formatPlanMarkdown(plan, { applied = false, dryRun = false, includeDetails = true } = {}) {
  const s = plan.summary;
  const mode = applied ? (dryRun ? "Dry-run" : "Applied") : "Planned";
  const lines = [
    `### SendMQ Sync (${mode})`,
    "",
    `- **Create:** ${s.create}`,
    `- **Update:** ${s.update}`,
    `- **Delete:** ${s.delete}`,
    `- **Unchanged:** ${s.unchanged}`,
    ...(s.remote_only > 0 ? [`- **Remote only (not pruned):** ${s.remote_only}`] : []),
    "",
  ];
  if (!includeDetails) return lines.join("\n");
  for (const a of plan.actions) {
    const icon =
      a.action === "create"
        ? "+"
        : a.action === "update"
          ? "~"
          : a.action === "delete"
            ? "-"
            : a.action === "remote_only"
              ? "?"
              : "=";
    const idPart = a.id ? ` (\`${a.id}\`)` : "";
    const changePart = a.changes?.length ? ` — ${a.changes.join("; ")}` : "";
    lines.push(`- \`${icon}\` **${a.resource}** ${a.label}${idPart}${changePart}`);
  }
  return lines.join("\n");
}
