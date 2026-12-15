const assert = require("node:assert/strict");
const test = require("node:test");
const { SendMq } = require("../nodes/SendMQ/SendMq.node.js");
const { SendMqApi } = require("../credentials/SendMqApi.credentials.js");

test("queues an HTTP job through the credential helper and retains input pairing", async () => {
	const seen = [];
	const parameters = {
		operation: "enqueue", targetUrl: "https://receiver.example/hooks", method: "POST",
		body: '{"invoice":123}', queue: "invoices", priority: "high", idempotencyKey: "invoice:123",
	};
	const context = {
		getInputData: () => [{ json: {} }, { json: {} }],
		getNodeParameter: (key, index) => key === "idempotencyKey" ? parameters[key] + ":" + index : parameters[key],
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
		getNodeParameter: (key) => key === "operation" ? "get" : "job_1234567890abcdef12345678",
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
		getNodeParameter: (key) => key === "operation" ? "getAttempts" : id,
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
	context.getNodeParameter = (key) => key === "operation" ? "getAttempts" : "../bad";
	await assert.rejects(node.execute.call(context), /valid SendMQ job ID/);
});
