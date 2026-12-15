const ID = /^[A-Za-z0-9_-]{1,128}$/;
const filters = (value) => {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || !entry)) {
    throw new Error("Invalid event filter");
  }
  return value.includes("*") ? [] : [...new Set(value)].sort();
};

function endpointURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Invalid endpoint URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("Invalid endpoint URL");
  return url.href;
}

function buildPlan(source, target, mapping) {
  if (!Array.isArray(source) || !Array.isArray(target) || !mapping || Array.isArray(mapping) ||
      typeof mapping !== "object" || source.length === 0 || source.length > 100) {
    throw new Error("Use a complete source inventory of 1–100 endpoints and an explicit ID mapping");
  }
  const destination = new Map(target.map((entry) => [entry.id, entry]));
  const sourceIDs = new Set();
  const targetIDs = new Set();
  const plan = [];
  for (const row of source) {
    if (!row || !ID.test(row.id) || typeof row.disabled !== "boolean" || sourceIDs.has(row.id)) {
      throw new Error("Invalid or duplicate source endpoint ID");
    }
    sourceIDs.add(row.id);
    if (row.channels?.length) throw new Error("Cannot migrate Svix channels automatically");
    if (row.transformation || row.transformationEnabled) throw new Error("Cannot migrate a transformation automatically");
    if (row.rateLimit != null) throw new Error("Configure the equivalent rate limit before migrating");
    const id = Object.hasOwn(mapping, row.id) ? mapping[row.id] : "";
    if (typeof id !== "string" || !ID.test(id) || targetIDs.has(id)) throw new Error("Missing or duplicate endpoint mapping");
    const match = destination.get(id);
    if (!match || match.test_only === true || typeof match.enabled !== "boolean") throw new Error("Mapped endpoint is unavailable");
    targetIDs.add(id);
    if (endpointURL(row.url) !== endpointURL(match.url)) throw new Error("Receiver URL differs from the source");
    if (JSON.stringify(filters(row.filterTypes)) !== JSON.stringify(filters(match.event_types))) {
      throw new Error("Event filters differ from the source");
    }
    plan.push({ sourceID: row.id, targetID: id, enabled: !row.disabled });
  }
  if (Object.keys(mapping).length !== sourceIDs.size || destination.size !== targetIDs.size) {
    throw new Error("The migration requires a dedicated application with exactly the mapped endpoints");
  }
  return plan;
}

export function buildSvixPreview(source, target, mapping) {
  const current = new Map(Array.isArray(target) ? target.map((row) => [row.id, row.enabled]) : []);
  return buildPlan(source, target, mapping).map(({ sourceID, targetID, enabled }) => ({
    sourceID,
    targetID,
    action: current.get(targetID) === enabled ? "keep" : enabled ? "enable" : "disable",
  }));
}

