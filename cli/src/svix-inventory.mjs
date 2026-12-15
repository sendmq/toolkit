const identifier = /^[A-Za-z0-9_-]{1,128}$/;

function parseURL(value) {
  return typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
}

export async function readSvixInventory(app, { serverURL, token }) {
  if (!identifier.test(app ?? "")) throw new Error("A valid Svix application ID or UID is required.");
  if (!token || !/^[!-~]+$/.test(token)) throw new Error("Set SVIX_AUTH_TOKEN to a Svix API token.");
  const base = parseURL(serverURL);
  const loopback = base && ["127.0.0.1", "[::1]", "localhost"].includes(base.hostname);
  if (!base || (base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) ||
      base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
    throw new Error("Set SVIX_SERVER_URL to the Svix API origin for your environment.");
  }

  const url = new URL(`/api/v1/app/${app}/endpoint`, base);
  const endpoints = new Map();
  const cursors = new Set();
  for (let page = 0; page < 100; page++) {
    let response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error("Could not read Svix endpoint inventory.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Svix inventory request failed with HTTP ${response.status}.`);
    }
    const result = await response.json().catch(() => null);
    if (!Array.isArray(result?.data) || typeof result.done !== "boolean") {
      throw new Error("Invalid Svix endpoint inventory response.");
    }
    for (const endpoint of result.data) {
      const target = parseURL(endpoint?.url);
      if (!identifier.test(endpoint?.id ?? "") || typeof endpoint.disabled !== "boolean" ||
          !target || !["http:", "https:"].includes(target.protocol) || endpoints.has(endpoint.id)) {
        throw new Error("Invalid or duplicate Svix endpoint in inventory.");
      }
      endpoints.set(endpoint.id, {
        id: endpoint.id, origin: target.origin, disabled: endpoint.disabled,
        filter_count: Array.isArray(endpoint.filterTypes) ? endpoint.filterTypes.length : 0,
      });
    }
    if (result.done) return { endpoints: [...endpoints.values()] };
    const cursor = result.iterator;
    if (typeof cursor !== "string" || !cursor || cursors.has(cursor)) break;
    cursors.add(cursor);
    url.searchParams.set("iterator", cursor);
  }
  throw new Error("Svix inventory pagination did not complete.");
}
