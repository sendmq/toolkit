const api = "https://sendmq.com/v1/jobs";
const enqueueOnly = { show: { operation: ["enqueue"] } };

class SendMq {
	description = {
		displayName: "SendMQ",
		name: "sendMq",
		group: ["transform"],
		version: 1,
		description: "Enqueue and inspect HTTP jobs in SendMQ",
		defaults: { name: "SendMQ" },
		inputs: ["main"],
		outputs: ["main"],
		credentials: [{ name: "sendMqApi", required: true }],
		properties: [
			{
				displayName: "Operation", name: "operation", type: "options", default: "enqueue",
				noDataExpression: true,
				options: [
					{ name: "Enqueue Job", value: "enqueue", action: "Enqueue an HTTP job" },
					{ name: "Get Job", value: "get", action: "Get an HTTP job" },
					{ name: "Get Job Attempts", value: "getAttempts", action: "Get attempts for an HTTP job" },
				],
			},
			{ displayName: "Job ID", name: "jobId", type: "string", default: "", required: true, displayOptions: { show: { operation: ["get", "getAttempts"] } } },
			{ displayName: "Target URL", name: "targetUrl", type: "string", default: "", required: true, displayOptions: enqueueOnly },
			{
				displayName: "Method", name: "method", type: "options", default: "POST", displayOptions: enqueueOnly,
				options: ["DELETE", "GET", "HEAD", "PATCH", "POST", "PUT"].map((value) => ({ name: value, value })),
			},
			{ displayName: "Body", name: "body", type: "json", default: "", displayOptions: enqueueOnly },
			{ displayName: "Queue", name: "queue", type: "string", default: "", displayOptions: enqueueOnly },
			{
				displayName: "Priority", name: "priority", type: "options", default: "normal", displayOptions: enqueueOnly,
				options: [{ name: "Normal", value: "normal" }, { name: "High", value: "high" }],
			},
			{ displayName: "Idempotency Key", name: "idempotencyKey", type: "string", default: "", displayOptions: enqueueOnly },
		],
	};

	async execute() {
		const items = this.getInputData();
		const results = [];
		for (let item = 0; item < items.length; item++) {
			const operation = this.getNodeParameter("operation", item);
			const options = { method: "GET", url: api, json: true, disableFollowRedirect: true };
			if (operation === "get" || operation === "getAttempts") {
				const id = this.getNodeParameter("jobId", item);
				if (!/^job_[a-f0-9]{24}$/.test(id)) {
					throw new Error("Enter a valid SendMQ job ID.");
				}
				options.url += "/" + id;
				if (operation === "getAttempts") options.url += "/attempts";
			} else if (operation === "enqueue") {
				options.method = "POST";
				options.body = {
					url: this.getNodeParameter("targetUrl", item),
					method: this.getNodeParameter("method", item),
				};
				const body = this.getNodeParameter("body", item);
				const queue = this.getNodeParameter("queue", item);
				const priority = this.getNodeParameter("priority", item);
				const key = this.getNodeParameter("idempotencyKey", item);
				if (body !== "") options.body.body = typeof body === "string" ? JSON.parse(body) : body;
				if (queue) options.body.queue = queue;
				if (priority === "high") options.body.priority = priority;
				if (key) options.headers = { "Idempotency-Key": key };
			} else {
				throw new Error("Unsupported SendMQ operation.");
			}
			const result = await this.helpers.httpRequestWithAuthentication.call(this, "sendMqApi", options);
			results.push({ json: result, pairedItem: { item } });
		}
		return [results];
	}
}

module.exports = { SendMq };
