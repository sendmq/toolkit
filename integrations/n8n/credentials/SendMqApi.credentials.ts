import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class SendMqApi implements ICredentialType {
	name = 'sendMqApi';

	displayName = 'SendMQ API';

	icon: Icon = { light: 'file:../icons/sendmq.svg', dark: 'file:../icons/sendmq.dark.svg' };

	documentationUrl = 'https://github.com/sendmq/toolkit/tree/main/integrations/n8n#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Create a key in the SendMQ Console with the scopes for the operations you use, such as jobs:write and jobs:read',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://sendmq.com/v1',
			url: '/me',
		},
	};
}
