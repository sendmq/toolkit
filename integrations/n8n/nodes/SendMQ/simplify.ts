import type { IDataObject } from 'n8n-workflow';

const jobFields = [
	'id',
	'status',
	'target_url',
	'http_method',
	'attempt_count',
	'max_attempts',
	'last_error',
	'next_attempt_at',
	'created_at',
	'completed_at',
];

const scheduleFields = [
	'id',
	'status',
	'schedule_type',
	'expression',
	'timezone',
	'target_url',
	'http_method',
	'sync_status',
	'sync_error',
	'created_at',
];

function pick(source: IDataObject, fields: string[]): IDataObject {
	return Object.fromEntries(
		fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]),
	);
}

export function simplifyResponse(
	resource: string,
	operation: string,
	response: IDataObject,
): IDataObject {
	if (resource === 'schedule') return pick(response, scheduleFields);
	if (operation === 'delivery') {
		return {
			...pick((response.delivery ?? {}) as IDataObject, jobFields.slice(0, 9)),
			attempts: response.attempts,
		};
	}
	return pick(response, jobFields);
}
