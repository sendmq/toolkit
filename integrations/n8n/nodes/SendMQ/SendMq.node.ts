import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { simplifyResponse } from './simplify';

const API_URL = 'https://sendmq.com/v1';
const JOB_ID = /^job_[a-f0-9]{24}$/;
const CONNECTION_ID = /^int_[a-f0-9]{24}$/;

type Endpoint = {
	method: IHttpRequestMethods;
	path: string;
	idParameter?: string;
	suffix?: string;
};

const endpoints: Record<string, Record<string, Endpoint>> = {
	job: {
		enqueue: { method: 'POST', path: '/jobs' },
		get: { method: 'GET', path: '/jobs', idParameter: 'jobId' },
		getAttempts: { method: 'GET', path: '/jobs', idParameter: 'jobId', suffix: '/attempts' },
		cancel: { method: 'POST', path: '/jobs', idParameter: 'jobId', suffix: '/cancel' },
	},
	schedule: {
		schedule: { method: 'POST', path: '/schedules' },
	},
	webhook: {
		publish: { method: 'POST', path: '/webhooks/deliver' },
		delivery: { method: 'GET', path: '/webhook-deliveries', idParameter: 'deliveryID' },
		replay: {
			method: 'POST',
			path: '/webhook-deliveries',
			idParameter: 'deliveryID',
			suffix: '/replay',
		},
	},
};

function readId(this: IExecuteFunctions, parameter: string, itemIndex: number): string {
	const id = this.getNodeParameter(parameter, itemIndex) as string;
	if (JOB_ID.test(id)) return id;
	const isDelivery = parameter === 'deliveryID';
	throw new NodeOperationError(
		this.getNode(),
		`Enter a valid SendMQ job ID in '${isDelivery ? 'Delivery Job ID' : 'Job ID'}'`,
		{
			itemIndex,
			description: isDelivery
				? "Use the 'id' of an entry in the 'deliveries' output of Publish. It starts with 'job_'."
				: "Use the 'id' output of Enqueue. It starts with 'job_'.",
		},
	);
}

/** Returns undefined for an empty field, so callers can leave the body out. */
function readBody(this: IExecuteFunctions, itemIndex: number): unknown {
	const body = this.getNodeParameter('body', itemIndex, '');
	if (body === '' || body === undefined) return undefined;
	if (typeof body !== 'string') return body;
	try {
		return JSON.parse(body) as unknown;
	} catch (error) {
		throw new NodeOperationError(this.getNode(), "The 'Body' field does not contain valid JSON", {
			itemIndex,
			description: `Check quotes, commas and brackets. ${(error as Error).message}`,
		});
	}
}

function readTarget(this: IExecuteFunctions, itemIndex: number): IDataObject {
	const request: IDataObject = {};
	if (this.getNodeParameter('target', itemIndex, 'url') === 'connection') {
		const connectionId = this.getNodeParameter('integrationID', itemIndex) as string;
		if (!CONNECTION_ID.test(connectionId)) {
			throw new NodeOperationError(
				this.getNode(),
				"Enter a valid SendMQ connection ID in 'Connection ID'",
				{ itemIndex, description: "Copy the ID from the SendMQ Console. It starts with 'int_'." },
			);
		}
		request.integration_id = connectionId;
	} else {
		const url = this.getNodeParameter('targetUrl', itemIndex) as string;
		if (!url) {
			throw new NodeOperationError(this.getNode(), "Enter the URL to call in 'Target URL'", {
				itemIndex,
			});
		}
		request.url = url;
	}
	request.method = this.getNodeParameter('method', itemIndex) as string;
	const body = readBody.call(this, itemIndex);
	if (body !== undefined) request.body = body as IDataObject;
	return request;
}

function buildRequest(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	itemIndex: number,
): IHttpRequestOptions {
	const operations = endpoints[resource] ?? {};
	const endpoint = operations[operation];
	if (!Object.keys(operations).includes(operation)) {
		throw new NodeOperationError(
			this.getNode(),
			`The operation '${operation}' is not available for the resource '${resource}'`,
			{ itemIndex, description: "Select an entry from the 'Operation' list." },
		);
	}

	const options: IHttpRequestOptions = {
		method: endpoint.method,
		url: API_URL + endpoint.path,
		json: true,
		disableFollowRedirect: true,
	};
	if (endpoint.idParameter) {
		const id = readId.call(this, endpoint.idParameter, itemIndex);
		options.url += `/${id}${endpoint.suffix ?? ''}`;
	}

	if (operation === 'enqueue') {
		const body = readTarget.call(this, itemIndex);
		const queue = this.getNodeParameter('queue', itemIndex) as string;
		const delay = this.getNodeParameter('delaySeconds', itemIndex, 0) as number;
		if (queue) body.queue = queue;
		if (this.getNodeParameter('priority', itemIndex) === 'high') body.priority = 'high';
		if (delay) body.delay_seconds = delay;
		options.body = body;
	} else if (operation === 'schedule') {
		options.body = {
			...readTarget.call(this, itemIndex),
			schedule_type: this.getNodeParameter('scheduleType', itemIndex) as string,
			expression: this.getNodeParameter('expression', itemIndex) as string,
			timezone: this.getNodeParameter('timezone', itemIndex) as string,
		};
	} else if (operation === 'publish') {
		options.body = {
			event_type: this.getNodeParameter('eventType', itemIndex) as string,
			payload: (readBody.call(this, itemIndex) ?? {}) as IDataObject,
		};
	}

	if (operation === 'enqueue' || operation === 'publish') {
		const key = this.getNodeParameter('idempotencyKey', itemIndex) as string;
		if (key) options.headers = { 'Idempotency-Key': key };
	}
	return options;
}

export class SendMq implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'SendMQ',
		name: 'sendMq',
		icon: { light: 'file:../../icons/sendmq.svg', dark: 'file:../../icons/sendmq.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
		description: 'Queue HTTP jobs with retries, create schedules and publish signed webhooks',
		defaults: { name: 'SendMQ' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'sendMqApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Job', value: 'job' },
					{ name: 'Schedule', value: 'schedule' },
					{ name: 'Webhook', value: 'webhook' },
				],
				default: 'job',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['job'] } },
				options: [
					{
						name: 'Cancel',
						value: 'cancel',
						action: 'Cancel a job',
						description: 'Stop a pending or retrying job',
					},
					{
						name: 'Enqueue',
						value: 'enqueue',
						action: 'Enqueue a job',
						description: 'Queue an HTTP request for delivery with automatic retries',
					},
					{
						name: 'Get',
						value: 'get',
						action: 'Get a job',
						description: 'Retrieve the status and details of a job',
					},
					{
						name: 'Get Attempts',
						value: 'getAttempts',
						action: 'Get attempts for a job',
						description: 'Retrieve the HTTP status and timing of each delivery attempt',
					},
				],
				default: 'enqueue',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['schedule'] } },
				options: [
					{
						name: 'Create',
						value: 'schedule',
						action: 'Create a schedule',
						description: 'Call a URL once at a set time or on a recurring schedule',
					},
				],
				default: 'schedule',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['webhook'] } },
				options: [
					{
						name: 'Get Delivery',
						value: 'delivery',
						action: 'Get a webhook delivery',
						description: 'Retrieve the status and attempts of a webhook delivery',
					},
					{
						name: 'Publish',
						value: 'publish',
						action: 'Publish a webhook event',
						description: 'Send a signed event to every matching webhook endpoint',
					},
					{
						name: 'Replay Delivery',
						value: 'replay',
						action: 'Replay a webhook delivery',
						description: 'Send a webhook delivery again',
					},
				],
				default: 'publish',
			},
			{
				displayName: 'Job ID',
				name: 'jobId',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. job_1234567890abcdef12345678',
				description: 'The ID returned by Enqueue',
				displayOptions: {
					show: { resource: ['job'], operation: ['cancel', 'get', 'getAttempts'] },
				},
			},
			{
				displayName: 'Delivery Job ID',
				name: 'deliveryID',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. job_1234567890abcdef12345678',
				description: "The ID of an entry in the 'deliveries' returned by Publish",
				displayOptions: { show: { resource: ['webhook'], operation: ['delivery', 'replay'] } },
			},
			{
				displayName: 'Target',
				name: 'target',
				type: 'options',
				required: true,
				options: [
					{
						name: 'URL',
						value: 'url',
						description: 'Call a public URL',
					},
					{
						name: 'Saved Connection',
						value: 'connection',
						description: 'Call a connection saved in your SendMQ workspace',
					},
				],
				default: 'url',
				description: 'Where SendMQ sends the request',
				displayOptions: {
					show: { resource: ['job', 'schedule'], operation: ['enqueue', 'schedule'] },
				},
			},
			{
				displayName: 'Target URL',
				name: 'targetUrl',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. https://example.com/webhook',
				description: 'The public URL that SendMQ calls',
				displayOptions: {
					show: {
						resource: ['job', 'schedule'],
						operation: ['enqueue', 'schedule'],
						target: ['url'],
					},
				},
			},
			{
				displayName: 'Connection ID',
				name: 'integrationID',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. int_1234567890abcdef12345678',
				description: 'The ID of a connection saved in your SendMQ workspace',
				displayOptions: {
					show: {
						resource: ['job', 'schedule'],
						operation: ['enqueue', 'schedule'],
						target: ['connection'],
					},
				},
			},
			{
				displayName: 'Method',
				name: 'method',
				type: 'options',
				required: true,
				options: [
					{ name: 'DELETE', value: 'DELETE' },
					{ name: 'GET', value: 'GET' },
					{ name: 'HEAD', value: 'HEAD' },
					{ name: 'PATCH', value: 'PATCH' },
					{ name: 'POST', value: 'POST' },
					{ name: 'PUT', value: 'PUT' },
				],
				default: 'POST',
				description: 'The HTTP method SendMQ uses to call the target',
				displayOptions: {
					show: { resource: ['job', 'schedule'], operation: ['enqueue', 'schedule'] },
				},
			},
			{
				displayName: 'Schedule Type',
				name: 'scheduleType',
				type: 'options',
				required: true,
				options: [
					{ name: 'One Time', value: 'one_time' },
					{ name: 'Recurring', value: 'cron' },
				],
				default: 'cron',
				description: 'Whether the schedule runs once or repeats',
				displayOptions: { show: { resource: ['schedule'], operation: ['schedule'] } },
			},
			{
				displayName: 'Expression',
				name: 'expression',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. rate(1 hour)',
				description:
					"Use 'rate(1 hour)' or 'cron(0 12 * * ? *)' for a recurring schedule, or an RFC 3339 time such as '2027-01-31T09:00:00Z' for a one-time schedule",
				displayOptions: { show: { resource: ['schedule'], operation: ['schedule'] } },
			},
			{
				displayName: 'Timezone',
				name: 'timezone',
				type: 'string',
				default: 'UTC',
				required: true,
				placeholder: 'e.g. Europe/Berlin',
				description: 'The IANA timezone for the expression',
				displayOptions: { show: { resource: ['schedule'], operation: ['schedule'] } },
			},
			{
				displayName: 'Event Type',
				name: 'eventType',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'e.g. order.created',
				description: 'SendMQ delivers the event to enabled endpoints that match this type',
				displayOptions: { show: { resource: ['webhook'], operation: ['publish'] } },
			},
			{
				displayName: 'Body',
				name: 'body',
				type: 'json',
				default: '',
				description: 'The JSON to send. Leave empty to send no data.',
				displayOptions: {
					show: {
						resource: ['job', 'schedule', 'webhook'],
						operation: ['enqueue', 'schedule', 'publish'],
					},
				},
			},
			{
				displayName: 'Idempotency Key',
				name: 'idempotencyKey',
				type: 'string',
				default: '',
				placeholder: 'e.g. order-123',
				description:
					'A stable ID from your input event. SendMQ uses it to recognize a repeated submission, so running the workflow again does not queue the same work twice.',
				displayOptions: {
					show: { resource: ['job', 'webhook'], operation: ['enqueue', 'publish'] },
				},
			},
			{
				displayName: 'Queue',
				name: 'queue',
				type: 'string',
				default: '',
				placeholder: 'e.g. invoices',
				description: 'The logical queue for the job. Leave empty to use the default queue.',
				displayOptions: { show: { resource: ['job'], operation: ['enqueue'] } },
			},
			{
				displayName: 'Priority',
				name: 'priority',
				type: 'options',
				required: true,
				options: [
					{ name: 'High', value: 'high' },
					{ name: 'Normal', value: 'normal' },
				],
				default: 'normal',
				description: 'High priority jobs are preferred when several jobs are due',
				displayOptions: { show: { resource: ['job'], operation: ['enqueue'] } },
			},
			{
				displayName: 'Delay (Seconds)',
				name: 'delaySeconds',
				type: 'number',
				typeOptions: { minValue: 0, maxValue: 2592000 },
				default: 0,
				description: 'How long to wait before the first delivery attempt, up to 30 days',
				displayOptions: { show: { resource: ['job'], operation: ['enqueue'] } },
			},
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: false,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
				displayOptions: {
					show: {
						resource: ['job', 'schedule', 'webhook'],
						operation: ['cancel', 'get', 'schedule', 'delivery', 'replay'],
					},
				},
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				// The default keeps workflows saved before this selector existed working.
				const resource = this.getNodeParameter('resource', i, 'job') as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const options = buildRequest.call(this, resource, operation, i);
				const response = (await this.helpers.httpRequestWithAuthentication.call(
					this,
					'sendMqApi',
					options,
				)) as IDataObject;
				const simplify = this.getNodeParameter('simplify', i, false) as boolean;
				returnData.push({
					json: simplify ? simplifyResponse(resource, operation, response) : response,
					pairedItem: { item: i },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error, { itemIndex: i });
				}
				const apiError = new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				// The request helper can return an already wrapped error without the item index.
				apiError.context.itemIndex ??= i;
				throw apiError;
			}
		}

		return [returnData];
	}
}
