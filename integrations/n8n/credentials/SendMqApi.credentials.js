class SendMqApi {
	name = "sendMqApi";
	displayName = "SendMQ API";
	documentationUrl = "https://sendmq.com/docs";
	properties = [{
		displayName: "API Key",
		name: "apiKey",
		type: "string",
		typeOptions: { password: true },
		default: "",
		required: true,
	}];
	authenticate = {
		type: "generic",
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};
}

module.exports = { SendMqApi };
