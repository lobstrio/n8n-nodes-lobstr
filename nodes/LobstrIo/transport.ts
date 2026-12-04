/**
 * How the node talks to lobstr.io's API v2: one call per page (POST /v2/run), the public catalog (GET /v2/catalog,
 * no key needed), and the API's errors turned into messages n8n shows as they are written.
 */
import { randomUUID } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';

export const API_URL = 'https://api.lobstr.io';
export const STORE_URL = 'https://www.lobstr.io/store';

// Lets lobstr.io tell calls made from n8n apart, as its SDKs do.
const USER_AGENT = 'n8n-nodes-lobstr';

/** Never wait longer than this on a `retry_after` (a daily quota says hours): stop and say so instead. */
const MAX_WAIT_S = 60;
const MAX_ATTEMPTS = 6;

type Context = IExecuteFunctions | ILoadOptionsFunctions;

export interface CatalogOperation {
	id: string;
	source: string;
	operation: string;
	site?: { title?: string; domain?: string };
	title?: string;
	summary?: string;
	use_when?: string;
	categories?: string[];
	version?: string;
	status?: string;
	price?: { credits_per_call?: number; description?: string };
}

export interface JsonSchema {
	type?: string | string[];
	description?: string;
	properties?: Record<string, JsonSchema>;
	required?: string[];
	items?: JsonSchema;
	enum?: Array<string | number | boolean>;
	default?: unknown;
	examples?: unknown[];
	const?: unknown;
}

export interface OperationContract extends Omit<CatalogOperation, 'id'> {
	input?: JsonSchema;
	record?: JsonSchema;
	pagination?: { style?: string; page_size?: number };
}

export interface RunRequest extends IDataObject {
	source: string;
	operation: string;
	options: IDataObject;
}

export interface RunAnswer extends IDataObject {
	count: number;
	has_more: boolean;
	next: RunRequest | null;
	cost: { credits: number };
	results: IDataObject[];
}

interface ApiError {
	type?: string;
	code?: string;
	message?: string;
	param?: string | null;
	doc_url?: string | null;
	request_id?: string;
	retryable?: boolean;
	retry_after?: number;
}

/** An operation id is `source/resource/verb`: google_maps/reviews/list. */
export function splitOperationId(id: string): { source: string; operation: string } | null {
	const match = /^([a-z0-9_]+)\/([a-z0-9_]+\/[a-z0-9_]+)$/.exec(id.trim());
	return match ? { source: match[1], operation: match[2] } : null;
}

function apiError(ctx: Context, status: number, body: unknown, itemIndex?: number): NodeApiError {
	const error: ApiError =
		body && typeof body === 'object' && 'error' in body ? ((body as { error: ApiError }).error ?? {}) : {};
	const message = error.message ?? `lobstr.io answered with HTTP status ${status}`;
	const description = [
		error.param ? `Option: ${error.param}.` : '',
		error.doc_url ? `More in ${error.doc_url}` : '',
		error.request_id ? `(request ${error.request_id})` : '',
	]
		.filter(Boolean)
		.join(' ');
	return new NodeApiError(ctx.getNode(), (body ?? {}) as JsonObject, {
		message,
		description: description || undefined,
		httpCode: String(status),
		itemIndex,
	});
}

/**
 * One authenticated call. Waits and calls again, with the same Idempotency-Key so nothing runs or bills twice, when
 * lobstr.io says to: all the calls the plan allows at once are busy (429 with `retry_after`), the same call is still
 * running (409), or the error is marked `retryable`.
 */
export async function lobstrApiRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	opts: { itemIndex?: number; waitAtLimit?: boolean } = {},
): Promise<IDataObject> {
	const idempotencyKey = method === 'POST' ? randomUUID() : undefined;
	for (let attempt = 1; ; attempt++) {
		const request: IHttpRequestOptions = {
			method,
			url: `${API_URL}${path}`,
			headers: {
				'User-Agent': USER_AGENT,
				...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
			},
			body,
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		};
		const response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'lobstrIoApi',
			request,
		)) as { statusCode: number; body: unknown };
		const status = response.statusCode;
		if (status < 400) return response.body as IDataObject;

		const error =
			response.body && typeof response.body === 'object' && 'error' in response.body
				? ((response.body as { error: ApiError }).error ?? {})
				: {};
		const inFlight = status === 409 && error.code === 'idempotency_in_flight';
		const atLimit = status === 429 && error.retry_after != null;
		const retry = inFlight || (atLimit && opts.waitAtLimit !== false) || error.retryable === true || status >= 500;
		const waitS = error.retry_after ?? (inFlight ? 2 : Math.min(8, 2 ** attempt / 2));
		if (!retry || attempt >= MAX_ATTEMPTS || waitS > MAX_WAIT_S) {
			throw apiError(this, status, response.body, opts.itemIndex);
		}
		await sleep(waitS * 1000);
	}
}

/** A public catalog read: no key needed. */
async function catalogRequest(this: Context, path: string): Promise<IDataObject> {
	const response = (await this.helpers.httpRequest({
		method: 'GET',
		url: `${API_URL}${path}`,
		headers: { 'User-Agent': USER_AGENT },
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	})) as { statusCode: number; body: unknown };
	if (response.statusCode >= 400) throw apiError(this, response.statusCode, response.body);
	return response.body as IDataObject;
}

/** Every operation, as GET /v2/catalog lists them. */
export async function getCatalog(this: Context): Promise<CatalogOperation[]> {
	const list = await catalogRequest.call(this, '/v2/catalog');
	return ((list.data as CatalogOperation[] | undefined) ?? []).filter((op) => op && op.id);
}

/** One operation's contract: its options (`input`), its records (`record`), its price and pagination. */
export async function getContract(this: Context, id: string): Promise<OperationContract> {
	return (await catalogRequest.call(this, `/v2/catalog/${id}`)) as unknown as OperationContract;
}

// Ranking as lobstr.io's MCP server and SDKs do it: a word weighs by where it is (id, title and site first) and by
// how rare it is in the catalog ("airbnb" says more than "search").
const COMMON = new Set([
	'the', 'of', 'on', 'in', 'for', 'and', 'an', 'to', 'with', 'from', 'by', 'at', 'or', 'its', 'it', 'what', 'get',
	'all', 'my', 'me', 'find', 'want', 'need', 'data', 'list', 'one', 'page', 'you', 'your', 'about', 'they', 'their',
	'them', 'http', 'https', 'www', 'com', 'fr', 'sale',
]);

function words(text: unknown): Set<string> {
	const found = new Set<string>();
	for (const word of String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? []) {
		const singular = word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
		if (singular.length > 1 && !COMMON.has(singular)) found.add(singular);
	}
	return found;
}

/** The operations matching the query, best first; an empty query keeps the catalog's order. */
export function rankOperations(every: CatalogOperation[], query: string): CatalogOperation[] {
	const asked = words(query);
	if (!asked.size) return every;
	const texts = new Map(
		every.map((op) => {
			const name = `${op.id.replace(/[_/]/g, ' ')} ${op.title ?? ''} ${op.site?.title ?? ''} ${op.site?.domain ?? ''}`;
			const said: Array<[number, Set<string>]> = [
				[3, words(name)],
				[2, words(`${op.summary ?? ''} ${(op.categories ?? []).join(' ')}`)],
				[1, words(op.use_when)],
			];
			return [op.id, said] as const;
		}),
	);
	const rare = new Map<string, number>();
	for (const word of asked) {
		const carried = every.filter((op) => texts.get(op.id)!.some(([, found]) => found.has(word))).length;
		if (carried) rare.set(word, Math.log(1 + every.length / carried));
	}
	const score = (op: CatalogOperation) => {
		let total = 0;
		for (const [word, weight] of rare) {
			let best = 0;
			for (const [where, found] of texts.get(op.id)!) if (found.has(word) && where > best) best = where;
			total += best * weight;
		}
		return total;
	};
	return every
		.map((op) => [score(op), op] as const)
		.filter(([s]) => s > 0)
		.sort((a, b) => b[0] - a[0])
		.map(([, op]) => op);
}

export function credits(op: { price?: { credits_per_call?: number } }): string {
	const n = op.price?.credits_per_call;
	return n == null ? '' : `${n} ${n === 1 ? 'credit' : 'credits'} a call`;
}

/** Every path `fields` takes, objects and their children: address, address.full, rating.value... */
export function recordPaths(record: JsonSchema | undefined, prefix = '', depth = 0): Array<[string, string]> {
	const paths: Array<[string, string]> = [];
	for (const [key, schema] of Object.entries(record?.properties ?? {})) {
		const path = prefix ? `${prefix}.${key}` : key;
		paths.push([path, schema.description ?? '']);
		if (depth < 2 && schema.properties) paths.push(...recordPaths(schema, path, depth + 1));
	}
	return paths;
}
