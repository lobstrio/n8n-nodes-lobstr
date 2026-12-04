import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class LobstrIoApi implements ICredentialType {
	name = 'lobstrIoApi';

	displayName = 'lobstr.io API';

	icon: Icon = { light: 'file:lobstrIo.svg', dark: 'file:lobstrIo.dark.svg' };

	documentationUrl = 'https://docs.lobstr.io/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Your lobstr.io API key, from the API page of your lobstr.io account (https://app.lobstr.io/dashboard/api)',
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

	// The balance answers any valid key and costs nothing.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.lobstr.io',
			url: '/v2/balance',
			method: 'GET',
		},
	};
}
