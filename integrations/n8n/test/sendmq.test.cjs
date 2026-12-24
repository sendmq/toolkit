const assert = require("node:assert/strict");
const test = require("node:test");
const { SendMq } = require("../dist/nodes/SendMQ/SendMq.node.js");
const { NodeApiError, NodeOperationError } = require("n8n-workflow");
const { SendMqApi } = require("../dist/credentials/SendMqApi.credentials.js");

test("queues an HTTP job through the credential helper and retains input pairing", async () => {
	const seen = [];
	const parameters = {
		operation: "enqueue", targetUrl: "https://receiver.example/hooks", method: "POST",
		body: '{"invoice":123}', queue: "invoices", priority: "high", idempotencyKey: "invoice:123",
	};
	const context = {
		getInputData: () => [{ json: {} }, { json: {} }],
		getNodeParameter: (key, index, fallback) => key === "idempotencyKey" ? parameters[key] + ":" + index : parameters[key] ?? fallback,
		helpers: { httpRequestWithAuthentication: async (credential, request) => {
			assert.equal(credential, "sendMqApi");
			seen.push(request);
			return { id: "job_" + seen.length };
		} },
	};
	const [items] = await new SendMq().execute.call(context);
	assert.deepEqual(items, [
		{ json: { id: "job_1" }, pairedItem: { item: 0 } },
		{ json: { id: "job_2" }, pairedItem: { item: 1 } },
	]);
	assert.deepEqual(seen[0], {
		method: "POST", url: "https://sendmq.com/v1/jobs", json: true, disableFollowRedirect: true,
		headers: { "Idempotency-Key": "invoice:123:0" },
		body: { url: parameters.targetUrl, method: "POST", body: { invoice: 123 }, queue: "invoices", priority: "high" },
	});
});

test("fetches a job and protects the authorization credential", async () => {
	const credential = new SendMqApi();
	assert.equal(credential.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiKey}}');
	const [items] = await new SendMq().execute.call({
		getInputData: () => [{ json: {} }],
		getNodeParameter: (key, _, fallback) => key === "operation" ? "get" : key === "jobId" ? "job_1234567890abcdef12345678" : fallback,
		helpers: { httpRequestWithAuthentication: async (_, options) => {
			assert.equal(options.url, "https://sendmq.com/v1/jobs/job_1234567890abcdef12345678");
			assert.equal(options.method, "GET");
			return { status: "succeeded" };
		} },
	});
	assert.equal(items[0].json.status, "succeeded");
});

test("gets attempt history by job ID and preserves the response and item pairing", async () => {
	const node = new SendMq();
	const properties = node.description.properties;
	assert.ok(properties.find(({ name }) => name === "operation").options.some(({ value }) => value === "getAttempts"));
	assert.ok(properties.find(({ name }) => name === "jobId").displayOptions.show.operation.includes("getAttempts"));
	const id = "job_1234567890abcdef12345678";
	const history = { attempts: [{ attempt_number: 1, http_status: 503 }, { attempt_number: 2, http_status: 204 }] };
	const context = {
		getInputData: () => [{ json: {} }, { json: {} }],
		getNodeParameter: (key, _, fallback) => key === "operation" ? "getAttempts" : key === "jobId" ? id : fallback,
		helpers: { httpRequestWithAuthentication: async (credential, options) => {
			assert.equal(credential, "sendMqApi");
			assert.deepEqual(options, {
				url: `https://sendmq.com/v1/jobs/${id}/attempts`,
				method: "GET", json: true, disableFollowRedirect: true,
			});
			return history;
		} },
	};
	assert.deepEqual(await node.execute.call(context), [[
		{ json: history, pairedItem: { item: 0 } },
		{ json: history, pairedItem: { item: 1 } },
	]]);
	context.getNode = () => node;
	context.continueOnFail = () => false;
	context.getNodeParameter = (key, _, fallback) => key === "operation" ? "getAttempts" : key === "jobId" ? "../bad" : fallback;
	await assert.rejects(node.execute.call(context), /valid SendMQ job ID/);
});

const jobId = "job_1234567890abcdef12345678";
const connectionId = "int_1234567890abcdef12345678";

function run(parameters, { respond = () => ({ id: jobId }), items = 1, continueOnFail = false } = {}) {
	const requests = [];
	const context = {
		getInputData: () => Array.from({ length: items }, () => ({ json: {} })),
		getNode: () => ({ name: "SendMQ", type: "@sendmq/n8n-nodes-sendmq.sendMq", typeVersion: 1, parameters: {} }),
		continueOnFail: () => continueOnFail,
		getNodeParameter: (key, index, fallback) => {
			const value = parameters[key];
			return (typeof value === "function" ? value(index) : value) ?? fallback;
		},
		helpers: { httpRequestWithAuthentication: async (_, request) => {
			requests.push(request);
			return respond(request);
		} },
	};
	return new SendMq().execute.call(context).then(([output]) => ({ output, requests }));
}

test("calls the documented endpoint and body for every added operation", async () => {
	const common = { method: "POST", body: '{"event_id":"demo"}', idempotencyKey: "demo" };
	const cases = [
		[{ resource: "job", operation: "cancel", jobId }, "POST", `/jobs/${jobId}/cancel`],
		[{ ...common, resource: "job", operation: "enqueue", target: "connection", integrationID: connectionId, priority: "normal", queue: "", delaySeconds: 60 },
			"POST", "/jobs", { integration_id: connectionId, method: "POST", body: { event_id: "demo" }, delay_seconds: 60 }],
		[{ ...common, resource: "schedule", operation: "schedule", targetUrl: "https://receiver.example/run", scheduleType: "cron", expression: "rate(1 hour)", timezone: "UTC" },
			"POST", "/schedules", { url: "https://receiver.example/run", method: "POST", body: { event_id: "demo" }, schedule_type: "cron", expression: "rate(1 hour)", timezone: "UTC" }],
		[{ ...common, resource: "webhook", operation: "publish", eventType: "order.created" },
			"POST", "/webhooks/deliver", { event_type: "order.created", payload: { event_id: "demo" } }],
		[{ resource: "webhook", operation: "publish", eventType: "ping", body: "", idempotencyKey: "" },
			"POST", "/webhooks/deliver", { event_type: "ping", payload: {} }],
		[{ resource: "webhook", operation: "delivery", deliveryID: jobId }, "GET", `/webhook-deliveries/${jobId}`],
		[{ resource: "webhook", operation: "replay", deliveryID: jobId }, "POST", `/webhook-deliveries/${jobId}/replay`],
	];
	for (const [parameters, method, path, body] of cases) {
		const { requests: [request] } = await run(parameters);
		assert.equal(request.method, method);
		assert.equal(request.url, "https://sendmq.com/v1" + path);
		assert.deepEqual(request.body, body);
		assert.equal(request.disableFollowRedirect, true);
		const sendsKey = ["enqueue", "publish"].includes(parameters.operation) && parameters.idempotencyKey;
		assert.deepEqual(request.headers, sendsKey ? { "Idempotency-Key": "demo" } : undefined);
	}
});

test("keeps the operations, parameters and defaults published in 0.2.0", () => {
	const { properties, version, name } = new SendMq().description;
	assert.equal(name, "sendMq");
	assert.equal(version, 1);
	const property = (key) => properties.find((entry) => entry.name === key);
	assert.equal(property("resource").default, "job");
	const jobOperations = properties.find((entry) => entry.name === "operation" && entry.displayOptions.show.resource.includes("job"));
	assert.equal(jobOperations.default, "enqueue");
	for (const value of ["enqueue", "get", "getAttempts"]) assert.ok(jobOperations.options.some((option) => option.value === value));
	const defaults = { jobId: "", targetUrl: "", method: "POST", body: "", queue: "", priority: "normal", idempotencyKey: "" };
	for (const [key, value] of Object.entries(defaults)) assert.equal(property(key).default, value, key);
	assert.equal(property("target").default, "url");
	assert.equal(property("simplify").default, false);
	assert.deepEqual(property("method").options.map(({ value }) => value), ["DELETE", "GET", "HEAD", "PATCH", "POST", "PUT"]);
});

test("exposes an operation for every endpoint with an action label", () => {
	const { properties } = new SendMq().description;
	const values = properties.filter(({ name }) => name === "operation").flatMap(({ options }) => options);
	assert.deepEqual(values.map(({ value }) => value).sort(), ["cancel", "delivery", "enqueue", "get", "getAttempts", "publish", "replay", "schedule"]);
	assert.ok(values.every(({ action, description }) => action && description));
});

test("rejects invalid input before sending a request", async () => {
	const enqueue = { operation: "enqueue", method: "POST", body: "", targetUrl: "https://receiver.example" };
	const cases = [
		[{ ...enqueue, body: "{oops" }, /'Body' field does not contain valid JSON/],
		[{ ...enqueue, targetUrl: "" }, /'Target URL'/],
		[{ ...enqueue, target: "connection", integrationID: "../int" }, /'Connection ID'/],
		[{ resource: "webhook", operation: "replay", deliveryID: "del_1" }, /'Delivery Job ID'/],
		[{ resource: "job", operation: "constructor" }, /not available/],
		[{ resource: "job", operation: "drop" }, /not available/],
	];
	for (const [parameters, message] of cases) {
		let sent = 0;
		await assert.rejects(run(parameters, { respond: () => { sent++; return {}; } }), (error) => {
			assert.ok(error instanceof NodeOperationError, String(error));
			assert.match(error.message, message);
			assert.equal(error.context.itemIndex, 0);
			return true;
		});
		assert.equal(sent, 0);
	}
});

test("reports API errors with the item index and continues when configured", async () => {
	const unauthorized = () => { throw Object.assign(new Error("Request failed with status code 401"), { httpCode: "401" }); };
	const parameters = { operation: "get", jobId: (index) => index === 1 ? jobId : "job_" + "a".repeat(24) };
	const respond = ({ url }) => url.endsWith(jobId) ? unauthorized() : { id: "ok" };
	await assert.rejects(run(parameters, { items: 2, respond }), (error) => {
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, "401");
		assert.equal(error.context.itemIndex, 1);
		return true;
	});
	const { output } = await run(parameters, { items: 3, respond, continueOnFail: true });
	assert.deepEqual(output.map(({ pairedItem }) => pairedItem.item), [0, 1, 2]);
	assert.deepEqual(output[0].json, { id: "ok" });
	assert.equal(typeof output[1].json.error, "string");
	assert.deepEqual(output[2].json, { id: "ok" });
});

test("simplifies responses to at most ten fields and returns raw data by default", async () => {
	const job = Object.fromEntries(["id", "status", "target_url", "http_method", "attempt_count", "max_attempts", "last_error", "next_attempt_at", "created_at", "completed_at", "tenant_id", "queue", "metadata"].map((key) => [key, key]));
	const get = { operation: "get", jobId };
	assert.deepEqual((await run(get, { respond: () => job })).output[0].json, job);
	const simple = (await run({ ...get, simplify: true }, { respond: () => job })).output[0].json;
	assert.equal(Object.keys(simple).length, 10);
	assert.equal(simple.tenant_id, undefined);
	const delivery = (await run({ resource: "webhook", operation: "delivery", deliveryID: jobId, simplify: true }, { respond: () => ({ delivery: job, attempts: [{ http_status: 204 }] }) })).output[0].json;
	assert.equal(Object.keys(delivery).length, 10);
	assert.deepEqual(delivery.attempts, [{ http_status: 204 }]);
});

test("tests the credential against the workspace endpoint", () => {
	const { test: check } = new SendMqApi();
	assert.equal(check.request.baseURL + check.request.url, "https://sendmq.com/v1/me");
});
