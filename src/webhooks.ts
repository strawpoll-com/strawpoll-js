/**
 * Checking that a webhook delivery came from StrawPoll. StrawPoll signs
 * `<delivery id>.<timestamp>.<raw body>` with HMAC-SHA256 under the webhook's secret and sends
 * `X-StrawPoll-Signature: sha256=<hex>`, with `X-StrawPoll-Delivery` and
 * `X-StrawPoll-Timestamp` (Unix seconds). See https://strawpoll.com/help/webhooks.
 *
 * Uses Web Crypto, so it runs in Node 18+, Deno, Bun, Cloudflare Workers and browsers.
 */
import type { WebhookEvent } from './types.js';

type HeaderSource = Headers | Record<string, string | string[] | undefined>;

function header(headers: HeaderSource, name: string): string {
	if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name) ?? '';
	const record = headers as Record<string, string | string[] | undefined>;
	const key = Object.keys(record).find((item) => item.toLowerCase() === name);
	const value = key ? record[key] : undefined;
	return (Array.isArray(value) ? value[0] : value) ?? '';
}

async function hmacHex(secret: string, message: string) {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
	return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function sameText(a: string, b: string) {
	if (a.length !== b.length) return false;
	let difference = 0;
	for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return difference === 0;
}

export type VerifyOptions = {
	/** Deliveries older than this many seconds are refused; 0 turns the check off. Default 300. */
	tolerance?: number;
	/** The time to check against, in Unix seconds; for tests. */
	now?: number;
};

/**
 * Whether a delivery is StrawPoll's. Pass the body exactly as it arrived, as text: a body that
 * was parsed and serialized again no longer matches its signature.
 */
export async function verifyWebhook(
	secret: string,
	rawBody: string,
	headers: HeaderSource,
	options: VerifyOptions = {}
): Promise<boolean> {
	const delivery = header(headers, 'x-strawpoll-delivery');
	const timestamp = header(headers, 'x-strawpoll-timestamp');
	const signature = header(headers, 'x-strawpoll-signature');
	if (!secret || !delivery || !timestamp || !signature) return false;
	if (!/^\d{1,12}$/.test(timestamp)) return false;
	const tolerance = options.tolerance ?? 300;
	const now = options.now ?? Math.floor(Date.now() / 1000);
	if (tolerance > 0 && Math.abs(now - Number(timestamp)) > tolerance) return false;
	const expected = `sha256=${await hmacHex(secret, `${delivery}.${timestamp}.${rawBody}`)}`;
	return sameText(signature, expected);
}

/** Verifies a delivery and returns its event, or throws when the signature does not match. */
export async function parseWebhook(
	secret: string,
	rawBody: string,
	headers: HeaderSource,
	options: VerifyOptions = {}
): Promise<WebhookEvent> {
	if (!(await verifyWebhook(secret, rawBody, headers, options))) {
		throw new Error('The webhook signature does not match.');
	}
	return JSON.parse(rawBody) as WebhookEvent;
}
