import type {
	FieldType,
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeListSearchResult,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
	ResourceMapperField,
	ResourceMapperFields,
	ResourceMapperValue,
} from 'n8n-workflow';
import { jsonParse, NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	credits,
	getCatalog,
	getContract,
	type JsonSchema,
	lobstrApiRequest,
	rankOperations,
	recordPaths,
	type RunAnswer,
	type RunRequest,
	splitOperationId,
	STORE_URL,
} from './transport';

// lobstr.io runs operations, each `source/resource/verb` (google_maps/reviews/list), one page per call; the node
// runs any of them, so its options come from the operation's own contract in the public catalog. Programmatic
// style: a run follows `next` from page to page and waits when the plan's simultaneous calls are all busy.

const runOnly = { show: { resource: ['operation'], operation: ['run'] } };

export class LobstrIo implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'lobstr.io',
		name: 'lobstrIo',
		icon: { light: 'file:lobstrIo.svg', dark: 'file:lobstrIo.dark.svg' },
		group: ['input'],
		version: 1,
		// The editor hands a resource locator to the subtitle as its bare value: keep that last fallback.
		subtitle:
			'={{$parameter["operation"] === "run" ? ($parameter["operationId"].cachedResultName || $parameter["operationId"].value || $parameter["operationId"]) : $parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Get structured data from websites (places and reviews, homes, hotels, listings, news, posts and more), one call per page',
		defaults: { name: 'lobstr.io' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'lobstrIoApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Account', value: 'account' },
					{ name: 'Feedback', value: 'feedback' },
					{ name: 'Operation', value: 'operation' },
				],
				default: 'operation',
			},

			// ----- Operation -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['operation'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: "Retrieve an operation's options, record fields and price",
						action: 'Get operation',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'Search the catalog for the operations that return the data you need',
						action: 'Get many operations',
					},
					{
						name: 'Run',
						value: 'run',
						description: 'Run an operation and get its records, one page or every page',
						action: 'Run operation',
					},
				],
				default: 'run',
			},
			{
				displayName: 'Operation ID',
				name: 'operationId',
				type: 'resourceLocator',
				default: { mode: 'list', value: '' },
				required: true,
				description: "The operation, from lobstr.io's catalog",
				displayOptions: { show: { resource: ['operation'], operation: ['run', 'get'] } },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select an operation...',
						typeOptions: { searchListMethod: 'searchOperations', searchable: true },
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. google_maps/reviews/list',
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^[a-z0-9_]+/[a-z0-9_]+/[a-z0-9_]+$',
									errorMessage: 'Write the operation as source/resource/verb, e.g. google_maps/reviews/list',
								},
							},
						],
					},
				],
			},
			{
				displayName: 'Define Options',
				name: 'optionsMode',
				type: 'options',
				noDataExpression: true,
				displayOptions: runOnly,
				options: [
					{ name: 'Using Fields Below', value: 'fields' },
					{ name: 'Using JSON', value: 'json' },
				],
				default: 'fields',
				description: "How to give the operation's options",
			},
			{
				displayName: 'Operation Options',
				name: 'operationOptions',
				type: 'resourceMapper',
				noDataExpression: true,
				required: true,
				default: { mappingMode: 'defineBelow', value: null },
				displayOptions: { show: { ...runOnly.show, optionsMode: ['fields'] } },
				typeOptions: {
					loadOptionsDependsOn: ['operationId.value'],
					resourceMapper: {
						resourceMapperMethod: 'getOperationOptions',
						mode: 'add',
						fieldWords: { singular: 'option', plural: 'options' },
						addAllFields: false,
						supportAutoMap: false,
						hideNoDataError: true,
					},
				},
			},
			{
				displayName: 'Operation Options (JSON)',
				name: 'optionsJson',
				type: 'json',
				required: true,
				default: '{\n  "query": "restaurants in Austin"\n}',
				displayOptions: { show: { ...runOnly.show, optionsMode: ['json'] } },
				description:
					"The operation's options as one JSON object, as its page in lobstr.io's catalog lists them",
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				displayOptions: runOnly,
				description: 'Whether to return all results or only up to a given limit',
				hint: "Each page is one call and costs the operation's credits",
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				displayOptions: { show: { ...runOnly.show, returnAll: [false] } },
				description: 'Max number of results to return',
				hint: 'Pages are read until there are enough: 20 Google Maps reviews are one call, 50 are three',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: runOnly,
				options: [
					{
						displayName: 'Max Pages',
						name: 'maxPages',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 100,
						description:
							"With 'Return All', stop after this many pages. Each page is one call and costs the operation's credits.",
					},
					{
						displayName: 'Output',
						name: 'output',
						type: 'options',
						options: [
							{
								name: 'One Item per Record',
								value: 'records',
								description: 'Each record (a place, a review, a listing...) as its own item',
							},
							{
								name: 'One Item per Page',
								value: 'pages',
								description:
									"Each answer as it is: its records in 'results', with 'count', 'cost', 'has_more' and 'next'",
							},
						],
						default: 'records',
					},
					{
						displayName: 'Record Field Names or IDs',
						name: 'fields',
						type: 'multiOptions',
						typeOptions: {
							loadOptionsMethod: 'getRecordFields',
							loadOptionsDependsOn: ['operationId.value'],
						},
						default: [],
						description:
							'Only these fields of each record (object, ID and position always come). Empty: every field. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Wait at Concurrency Limit',
						name: 'waitAtLimit',
						type: 'boolean',
						default: true,
						description:
							'Whether to wait and call again when all the calls your plan allows at once are busy, for as long as lobstr.io says (60 seconds at most)',
					},
				],
			},

			// ----- Account -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{
						name: 'Get Balance',
						value: 'getBalance',
						description: 'Retrieve the credits your account can spend, and its plan',
						action: 'Get balance',
					},
				],
				default: 'getBalance',
			},

			// ----- Feedback -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['feedback'] } },
				options: [
					{
						name: 'Send',
						value: 'send',
						description:
							"Tell lobstr.io's team what went wrong or what you need: a failed call, a missing field or operation",
						action: 'Send feedback',
					},
				],
				default: 'send',
			},
			{
				displayName: 'Message',
				name: 'message',
				type: 'string',
				typeOptions: { rows: 4 },
				required: true,
				default: '',
				displayOptions: { show: { resource: ['feedback'], operation: ['send'] } },
				description: 'What happened and what you expected (2,000 characters at most)',
			},
			{
				displayName: 'Kind',
				name: 'kind',
				type: 'options',
				displayOptions: { show: { resource: ['feedback'], operation: ['send'] } },
				options: [
					{ name: 'Bug', value: 'bug' },
					{ name: 'Idea', value: 'idea' },
					{ name: 'Missing Data', value: 'missing_data' },
					{ name: 'Other', value: 'other' },
				],
				default: 'other',
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['feedback'], operation: ['send'] } },
				options: [
					{
						displayName: 'Operation ID',
						name: 'operation',
						type: 'string',
						default: '',
						placeholder: 'e.g. google_maps/reviews/list',
						description: 'The operation concerned',
					},
					{
						displayName: 'Run ID',
						name: 'run',
						type: 'string',
						default: '',
						placeholder: 'e.g. run_...',
						description: 'The call concerned: the ID of its answer',
					},
				],
			},

			// ----- Operation: Get Many -----
			{
				displayName: 'Search',
				name: 'query',
				type: 'string',
				default: '',
				placeholder: 'e.g. reviews of a restaurant on google maps',
				displayOptions: { show: { resource: ['operation'], operation: ['getAll'] } },
				description: 'What you need, in words. Empty: every operation.',
			},
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				displayOptions: { show: { resource: ['operation'], operation: ['getAll'] } },
				description: 'Whether to return all results or only up to a given limit',
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				displayOptions: { show: { resource: ['operation'], operation: ['getAll'], returnAll: [false] } },
				description: 'Max number of results to return',
			},
		],
	};

	methods = {
		listSearch: {
			async searchOperations(this: ILoadOptionsFunctions, filter?: string): Promise<INodeListSearchResult> {
				const catalog = await getCatalog.call(this);
				return {
					results: rankOperations(catalog, filter ?? '').map((op) => ({
						name: `${op.site?.title ?? op.source}: ${op.title ?? op.operation}${credits(op) ? ` (${credits(op)})` : ''}`,
						value: op.id,
						url: `${STORE_URL}/${op.id}`,
					})),
				};
			},
		},

		loadOptions: {
			async getRecordFields(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const id = this.getNodeParameter('operationId', '', { extractValue: true }) as string;
				if (!splitOperationId(id)) return [];
				const contract = await getContract.call(this, id);
				return recordPaths(contract.record)
					.filter(([path]) => !['object', 'id', 'position'].includes(path))
					.map(([path, description]) => ({ name: path, value: path, description }));
			},
		},

		resourceMapping: {
			async getOperationOptions(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
				const id = this.getNodeParameter('operationId', '', { extractValue: true }) as string;
				if (!splitOperationId(id)) {
					return { fields: [], emptyFieldsNotice: 'Choose an operation first' };
				}
				const contract = await getContract.call(this, id);
				const required = new Set(contract.input?.required ?? []);
				const fields: ResourceMapperField[] = Object.entries(contract.input?.properties ?? {})
					// The node follows `next` itself: the cursor is never typed in.
					.filter(([name]) => name !== 'cursor')
					.map(([name, schema]) => optionField(name, schema, required.has(name)));
				return { fields, emptyFieldsNotice: 'This operation takes no options' };
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'operation' && operation === 'run') {
					returnData.push(...(await runOperation.call(this, i)));
				} else if (resource === 'operation' && operation === 'get') {
					const id = operationIdParameter.call(this, i);
					const contract = await getContract.call(this, id);
					returnData.push({ json: describe(id, contract), pairedItem: { item: i } });
				} else if (resource === 'operation' && operation === 'getAll') {
					const query = this.getNodeParameter('query', i, '') as string;
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					let found = rankOperations(await getCatalog.call(this), query);
					if (!returnAll) found = found.slice(0, this.getNodeParameter('limit', i) as number);
					for (const op of found) returnData.push({ json: op as unknown as IDataObject, pairedItem: { item: i } });
				} else if (resource === 'account' && operation === 'getBalance') {
					const balance = await lobstrApiRequest.call(this, 'GET', '/v2/balance', undefined, { itemIndex: i });
					returnData.push({ json: balance, pairedItem: { item: i } });
				} else if (resource === 'feedback' && operation === 'send') {
					const additional = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const body: IDataObject = {
						message: this.getNodeParameter('message', i) as string,
						kind: this.getNodeParameter('kind', i) as string,
					};
					if (additional.operation) body.operation = additional.operation;
					if (additional.run) body.run = additional.run;
					const answer = await lobstrApiRequest.call(this, 'POST', '/v2/feedback', body, { itemIndex: i });
					returnData.push({ json: answer, pairedItem: { item: i } });
				} else {
					throw new NodeOperationError(this.getNode(), `The operation '${operation}' is not supported`, {
						itemIndex: i,
					});
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// Both constructors give back an error of their own kind as it is: lobstr.io's message stays.
				if (error instanceof NodeApiError) {
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

/** A resource mapper field from one option of the operation's input schema. */
function optionField(name: string, schema: JsonSchema, required: boolean): ResourceMapperField {
	const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
	let fieldType: FieldType = 'string';
	if (schema.enum) fieldType = 'options';
	else if (type === 'integer' || type === 'number') fieldType = 'number';
	else if (type === 'boolean') fieldType = 'boolean';
	else if (type === 'object') fieldType = 'object';
	else if (type === 'array') fieldType = 'array';
	const field: ResourceMapperField = {
		id: name,
		displayName: name,
		required,
		defaultMatch: false,
		display: true,
		type: fieldType,
		// Optional options stay out of the way until added from the list.
		removed: !required,
	};
	if (schema.enum) field.options = schema.enum.map((value) => ({ name: String(value), value }));
	if (['string', 'number', 'boolean'].includes(typeof schema.default)) {
		field.defaultValue = schema.default as string | number | boolean;
	}
	return field;
}

/** What an agent or a workflow needs to call an operation: its options, its record fields, its price. */
function describe(id: string, contract: Awaited<ReturnType<typeof getContract>>): IDataObject {
	return {
		id,
		title: contract.title,
		summary: contract.summary,
		use_when: contract.use_when,
		version: contract.version,
		price: contract.price,
		pagination: contract.pagination,
		input: contract.input as IDataObject,
		record_fields: recordPaths(contract.record).map(([path]) => path),
		url: `${STORE_URL}/${id}`,
	};
}

function operationIdParameter(this: IExecuteFunctions, i: number): string {
	const id = (this.getNodeParameter('operationId', i, '', { extractValue: true }) as string).trim();
	if (!splitOperationId(id)) {
		throw new NodeOperationError(this.getNode(), `The operation ID '${id}' is not one lobstr.io knows`, {
			itemIndex: i,
			description: "Pick the operation from the list, or write its ID as source/resource/verb, e.g. google_maps/reviews/list",
		});
	}
	return id;
}

/** The operation's options from the fields or the JSON, without the values left empty. */
function runOptions(this: IExecuteFunctions, i: number): IDataObject {
	const mode = this.getNodeParameter('optionsMode', i) as string;
	if (mode === 'json') {
		const raw = this.getNodeParameter('optionsJson', i) as unknown;
		const parsed = typeof raw === 'string' ? jsonParse<unknown>(raw, { errorMessage: 'not JSON' }) : raw;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new NodeOperationError(this.getNode(), "'Operation Options (JSON)' must be one JSON object", {
				itemIndex: i,
				description: 'Write the options between braces, e.g. {"query": "restaurants in Austin"}',
			});
		}
		return parsed as IDataObject;
	}
	const mapped = this.getNodeParameter('operationOptions', i) as ResourceMapperValue;
	const types = new Map((mapped.schema ?? []).map((field) => [field.id, field.type]));
	const options: IDataObject = {};
	for (const [name, value] of Object.entries(mapped.value ?? {})) {
		if (value === null || value === undefined || value === '') continue;
		const type = types.get(name);
		if ((type === 'object' || type === 'array') && typeof value === 'string') {
			options[name] = jsonParse(value, { errorMessage: `The option '${name}' is not valid JSON` });
		} else {
			options[name] = value;
		}
	}
	return options;
}

async function runOperation(this: IExecuteFunctions, i: number): Promise<INodeExecutionData[]> {
	const id = operationIdParameter.call(this, i);
	const { source, operation } = splitOperationId(id)!;
	const returnAll = this.getNodeParameter('returnAll', i) as boolean;
	const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
	const settings = this.getNodeParameter('options', i, {}) as {
		maxPages?: number;
		output?: string;
		fields?: string[];
		waitAtLimit?: boolean;
	};
	const maxPages = returnAll ? (settings.maxPages ?? 100) : Infinity;
	const perPage = settings.output === 'pages';

	let call: RunRequest | null = { source, operation, options: runOptions.call(this, i) };
	if (settings.fields?.length) call.fields = settings.fields;

	const out: INodeExecutionData[] = [];
	let records = 0;
	let pages = 0;
	while (call && records < limit && pages < maxPages) {
		const answer = (await lobstrApiRequest.call(this, 'POST', '/v2/run', call, {
			itemIndex: i,
			waitAtLimit: settings.waitAtLimit,
		})) as unknown as RunAnswer;
		pages++;
		const results = (answer.results ?? []).slice(0, limit - records);
		records += results.length;
		if (perPage) out.push({ json: { ...answer, results }, pairedItem: { item: i } });
		else for (const record of results) out.push({ json: record, pairedItem: { item: i } });
		call = answer.next;
	}
	return out;
}
