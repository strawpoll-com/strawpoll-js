import { StrawPollError } from './errors.js';
import type {
	Form,
	FormResponse,
	FormSummary,
	Me,
	Page,
	PageOptions,
	Poll,
	PollInput,
	PollSummary,
	PollUpdate,
	RateLimit
} from './types.js';

export const VERSION = '0.1.0';
export const DEFAULT_BASE_URL = 'https://strawpoll.com/api/v4';

export type ClientOptions = {
	/** An API key from https://strawpoll.com/settings?tab=api. Read from STRAWPOLL_API_KEY when left out. */
	apiKey?: string;
	/** An OAuth access token, for apps StrawPoll set up; sent as `Authorization: Bearer`. */
	accessToken?: string;
	baseUrl?: string;
	/** Milliseconds before a request is given up. Default 30 seconds. */
	timeout?: number;
	/**
	 * How often a request is tried again after `429 rate_limited` (waiting as long as
	 * `Retry-After` says) or a network failure or 5xx on a GET. Default 2. A `daily_limit` is
	 * never retried.
	 */
	maxRetries?: number;
	/** Another fetch, for tests or runtimes without one. */
	fetch?: typeof fetch;
	/** Added to the User-Agent where the runtime lets it be set, like `my-app/1.2`. */
	userAgent?: string;
};

type Query = Record<string, string | number | boolean | null | undefined>;

type Request = {
	method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	path: string;
	query?: Query;
	body?: unknown;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function numberHeader(headers: Headers, name: string) {
	const value = headers.get(name);
	return value === null || value === '' || Number.isNaN(Number(value)) ? null : Number(value);
}

function rateLimitOf(headers: Headers): RateLimit {
	return {
		limit: numberHeader(headers, 'x-ratelimit-limit'),
		remaining: numberHeader(headers, 'x-ratelimit-remaining'),
		reset: numberHeader(headers, 'x-ratelimit-reset'),
		dailyLimit: numberHeader(headers, 'x-ratelimit-daily-limit'),
		dailyRemaining: numberHeader(headers, 'x-ratelimit-daily-remaining')
	};
}

function readEnv(name: string) {
	const process = (globalThis as { process?: { env?: Record<string, string | undefined> } })
		.process;
	return process?.env?.[name];
}

const SAFE_POLL_ID = /^[A-Za-z0-9_-]+$/;
const MAX_RETRY_AFTER_SECONDS = 60;

/** A poll's id from its id or any of its links, like https://strawpoll.com/r/w8Jq3KdN/results. */
export function pollId(idOrUrl: string) {
	const text = String(idOrUrl ?? '').trim();
	const match = text.match(
		/^https?:\/\/[^/]+(?:\/[a-z]{2})?\/(?:r|forms|polls|embed)\/([A-Za-z0-9_-]+)/i
	);
	const candidate = match ? match[1] : text;
	if (!SAFE_POLL_ID.test(candidate)) {
		throw new Error(`Invalid StrawPoll poll ID: ${JSON.stringify(idOrUrl)}`);
	}
	return candidate;
}

function validatedBaseUrl(raw: string) {
	const url = new URL(raw.replace(/\/+$/, ''));
	const isLocal =
		url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
		throw new Error('baseUrl must use https:// (or http://localhost for local testing).');
	}
	return url.toString().replace(/\/+$/, '');
}

/**
 * A client for the StrawPoll API (v4). One instance can be shared; it keeps no state but the
 * rate limits the last response reported.
 *
 * ```ts
 * const strawpoll = new StrawPoll({ apiKey: process.env.STRAWPOLL_API_KEY });
 * const poll = await strawpoll.polls.create({ title: 'Lunch?', options: ['Pizza', 'Sushi'] });
 * console.log(poll.urls.voteUrl);
 * ```
 */
export class StrawPoll {
	readonly baseUrl: string;
	/** What the last response said about the rate limits. */
	rateLimit: RateLimit | null = null;

	private readonly credentials: Record<string, string>;
	private readonly timeout: number;
	private readonly maxRetries: number;
	private readonly fetcher: typeof fetch;
	private readonly userAgent: string;

	constructor(options: ClientOptions = {}) {
		const apiKey =
			options.apiKey ?? (options.accessToken ? undefined : readEnv('STRAWPOLL_API_KEY'));
		this.credentials = options.accessToken
			? { authorization: `Bearer ${options.accessToken}` }
			: apiKey
				? { 'x-api-key': apiKey }
				: {};
		this.baseUrl = validatedBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
		this.timeout = options.timeout ?? 30_000;
		this.maxRetries = Math.max(0, options.maxRetries ?? 2);
		const fetcher = options.fetch ?? globalThis.fetch;
		if (!fetcher) throw new Error('No fetch available: pass one in the options.');
		this.fetcher = fetcher.bind(globalThis);
		this.userAgent = [`strawpoll-sdk-js/${VERSION}`, options.userAgent].filter(Boolean).join(' ');
	}

	/** Sends any request to the API, for endpoints this SDK has no method for. */
	async request<T = unknown>({ method, path, query, body }: Request): Promise<T> {
		const url = new URL(`${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
		for (const [key, value] of Object.entries(query ?? {})) {
			if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
		}
		const headers: Record<string, string> = {
			accept: 'application/json',
			'user-agent': this.userAgent,
			...this.credentials
		};
		if (body !== undefined) headers['content-type'] = 'application/json';

		for (let attempt = 0; ; attempt++) {
			let response: Response;
			try {
				response = await this.fetcher(url, {
					method,
					headers,
					body: body === undefined ? undefined : JSON.stringify(body),
					redirect: 'error',
					signal: AbortSignal.timeout(this.timeout)
				});
			} catch (cause) {
				if (method === 'GET' && attempt < this.maxRetries) {
					await sleep(500 * 2 ** attempt);
					continue;
				}
				throw new StrawPollError(
					`The StrawPoll API could not be reached: ${(cause as Error)?.message ?? cause}`,
					{
						status: 0,
						cause
					}
				);
			}
			this.rateLimit = rateLimitOf(response.headers);
			const text = await response.text();
			let data: unknown;
			try {
				data = text ? JSON.parse(text) : null;
			} catch {
				data = text;
			}
			if (response.ok) return data as T;

			const error = (data ?? {}) as { error?: string; code?: string };
			const retryAfter = numberHeader(response.headers, 'retry-after');
			const retryable =
				(response.status === 429 && error.code !== 'daily_limit') ||
				(response.status >= 500 && method === 'GET');
			if (retryable && attempt < this.maxRetries) {
				const delaySec =
					retryAfter !== null
						? Math.min(Math.max(0, retryAfter), MAX_RETRY_AFTER_SECONDS)
						: 2 ** attempt;
				await sleep(delaySec * 1000);
				continue;
			}
			throw new StrawPollError(error.error ?? `The StrawPoll API answered ${response.status}.`, {
				status: response.status,
				code: error.code ?? null,
				retryAfter,
				rateLimit: this.rateLimit,
				body: data
			});
		}
	}

	/** Every item of a listing, page by page. */
	private async *every<T>(list: (page: PageOptions) => Promise<Page<T>>, pageSize = 100) {
		for (let offset = 0; ; offset += pageSize) {
			const page = await list({ limit: pageSize, offset });
			yield* page.data;
			if (page.data.length < pageSize || offset + page.data.length >= page.pagination.total) return;
		}
	}

	/** Your account. */
	readonly me = {
		/** The account and the workspaces it belongs to. */
		get: () => this.request<Me>({ method: 'GET', path: '/me' })
	};

	/** Polls with one question: the quickest way to make one and read its results. */
	readonly polls = {
		/** Your polls, newest first, or those of a workspace you belong to. */
		list: (options: PageOptions & { workspaceId?: string } = {}) =>
			this.request<Page<PollSummary>>({ method: 'GET', path: '/polls', query: options }),
		/** Every poll, fetching pages as it goes: `for await (const poll of strawpoll.polls.all())`. */
		all: (options: { workspaceId?: string } = {}) =>
			this.every<PollSummary>((page) => this.polls.list({ ...options, ...page })),
		/** Creates a poll; it is published at once unless `status` is `draft`. */
		create: (input: PollInput) =>
			this.request<Poll>({ method: 'POST', path: '/polls', body: withDates(input) }),
		/** A poll with its options and results. Takes its id or any of its links. */
		get: (id: string) => this.request<Poll>({ method: 'GET', path: `/polls/${enc(pollId(id))}` }),
		/** Changes what you send. `options` replaces the list; send an option's `id` to keep its votes. */
		update: (id: string, changes: PollUpdate) =>
			this.request<Poll>({
				method: 'PATCH',
				path: `/polls/${enc(pollId(id))}`,
				body: withDates(changes)
			}),
		/** Stops the poll from taking votes. */
		close: (id: string) => this.polls.update(id, { isOpen: false }),
		/** Lets the poll take votes again. */
		reopen: (id: string) => this.polls.update(id, { isOpen: true }),
		/** Moves the poll to the trash, or with `permanent` deletes it and its votes for good. */
		delete: (id: string, options: { permanent?: boolean } = {}) =>
			this.request<{ success: boolean }>({
				method: 'DELETE',
				path: `/polls/${enc(pollId(id))}`,
				query: options.permanent ? { permanent: true } : undefined
			})
	};

	/** Forms of every kind: surveys, quizzes, and polls with sections, fields and choices. */
	readonly forms = {
		/** Every form you created, newest first, or every form of a workspace you belong to (no pages). */
		list: async (options: { workspaceId?: string } = {}) =>
			(
				await this.request<{ data: FormSummary[] }>({
					method: 'GET',
					path: '/forms',
					query: options
				})
			).data,
		/** Creates a form from sections; see the examples on https://strawpoll.com/docs/api. */
		create: (form: Record<string, unknown>) =>
			this.request<Form>({ method: 'POST', path: '/forms', body: form }),
		get: (slug: string) =>
			this.request<Form>({ method: 'GET', path: `/forms/${enc(pollId(slug))}` }),
		/** Changes the live form. A `properties` object you send replaces the saved one. */
		update: (slug: string, changes: Record<string, unknown>) =>
			this.request<Form>({ method: 'PATCH', path: `/forms/${enc(pollId(slug))}`, body: changes }),
		duplicate: (slug: string) =>
			this.request<Form>({ method: 'POST', path: `/forms/${enc(pollId(slug))}/duplicate` }),
		publish: (slug: string) =>
			this.request<Form>({ method: 'POST', path: `/forms/${enc(pollId(slug))}/publish` }),
		restore: (slug: string) =>
			this.request<Form>({ method: 'POST', path: `/forms/${enc(pollId(slug))}/restore` }),
		delete: (slug: string, options: { permanent?: boolean } = {}) =>
			this.request<{ success: boolean }>({
				method: 'DELETE',
				path: `/forms/${enc(pollId(slug))}`,
				query: options.permanent ? { permanent: true } : undefined
			})
	};

	/** The responses (votes) of a poll or form. */
	readonly responses = {
		list: (slug: string, options: PageOptions = {}) =>
			this.request<Page<FormResponse>>({
				method: 'GET',
				path: `/forms/${enc(pollId(slug))}/responses`,
				query: options
			}),
		all: (slug: string) => this.every<FormResponse>((page) => this.responses.list(slug, page))
	};
}

const enc = encodeURIComponent;

function withDates<T extends { closesAt?: string | Date | null }>(input: T) {
	return input.closesAt instanceof Date
		? { ...input, closesAt: input.closesAt.toISOString() }
		: input;
}
