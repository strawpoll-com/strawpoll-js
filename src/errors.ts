import type { RateLimit } from './types.js';

/**
 * A request the API refused, or one that never reached it. `status` is the HTTP status (0 when
 * the API could not be reached), `code` the machine-readable reason when the API gave one, like
 * `rate_limited`, `daily_limit`, `invalid_api_key` or `read_only_key`.
 */
export class StrawPollError extends Error {
	readonly status: number;
	readonly code: string | null;
	/** Seconds to wait before trying again, after a 429. */
	readonly retryAfter: number | null;
	readonly rateLimit: RateLimit | null;
	/** The error body as the API sent it. */
	readonly body: unknown;

	constructor(
		message: string,
		options: {
			status: number;
			code?: string | null;
			retryAfter?: number | null;
			rateLimit?: RateLimit | null;
			body?: unknown;
			cause?: unknown;
		}
	) {
		super(message, options.cause === undefined ? undefined : { cause: options.cause });
		this.name = 'StrawPollError';
		this.status = options.status;
		this.code = options.code ?? null;
		this.retryAfter = options.retryAfter ?? null;
		this.rateLimit = options.rateLimit ?? null;
		this.body = options.body ?? null;
	}
}
