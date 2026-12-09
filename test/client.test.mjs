import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { StrawPoll, StrawPollError, parseWebhook, pollId, verifyWebhook } from '../dist/index.js';

/** A stand-in API: answers from `routes`, keeps every request. */
async function stub(routes) {
	const seen = [];
	const server = createServer(async (req, res) => {
		let raw = '';
		for await (const chunk of req) raw += chunk;
		const url = new URL(req.url, 'http://x');
		seen.push({
			method: req.method,
			path: url.pathname,
			query: Object.fromEntries(url.searchParams),
			headers: req.headers,
			body: raw ? JSON.parse(raw) : null
		});
		const handler = routes[`${req.method} ${url.pathname}`];
		const [status, body, headers] = handler
			? handler(seen.at(-1), seen)
			: [404, { error: 'Not found' }];
		res.writeHead(status, { 'content-type': 'application/json', ...(headers ?? {}) });
		res.end(JSON.stringify(body));
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}/api/v4`;
	return { base, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

const POLL = {
	id: 'w8Jq3KdN',
	title: 'Lunch?',
	options: [{ id: 'a', label: 'Pizza', votes: 2 }],
	urls: { voteUrl: 'https://strawpoll.com/r/w8Jq3KdN' }
};

test('creates a poll with the key, JSON and a Date as ISO text', async () => {
	const api = await stub({
		'POST /api/v4/polls': () => [
			201,
			POLL,
			{ 'x-ratelimit-remaining': '119', 'x-ratelimit-daily-remaining': '99' }
		]
	});
	const client = new StrawPoll({ apiKey: 'sk_test', baseUrl: api.base, userAgent: 'tests/1' });
	const poll = await client.polls.create({
		title: 'Lunch?',
		options: ['Pizza', 'Sushi'],
		closesAt: new Date('2026-12-24T12:00:00Z')
	});
	assert.equal(poll.urls.voteUrl, 'https://strawpoll.com/r/w8Jq3KdN');
	const [request] = api.seen;
	assert.equal(request.headers['x-api-key'], 'sk_test');
	assert.match(request.headers['user-agent'], /^strawpoll-sdk-js\/\d+\.\d+\.\d+ tests\/1$/);
	assert.deepEqual(request.body, {
		title: 'Lunch?',
		options: ['Pizza', 'Sushi'],
		closesAt: '2026-12-24T12:00:00.000Z'
	});
	assert.equal(client.rateLimit.remaining, 119);
	assert.equal(client.rateLimit.dailyRemaining, 99);
	await api.close();
});

test('takes a poll link where an id goes, and closes, reopens and deletes', async () => {
	const api = await stub({
		'GET /api/v4/polls/w8Jq3KdN': () => [200, POLL],
		'PATCH /api/v4/polls/w8Jq3KdN': (req) => [200, { ...POLL, isOpen: req.body.isOpen }],
		'DELETE /api/v4/polls/w8Jq3KdN': () => [200, { success: true }]
	});
	const client = new StrawPoll({ accessToken: 'tok', baseUrl: api.base });
	await client.polls.get('https://strawpoll.com/r/w8Jq3KdN/results');
	assert.equal((await client.polls.close('w8Jq3KdN')).isOpen, false);
	assert.equal(
		(await client.polls.reopen('https://strawpoll.com/de/forms/w8Jq3KdN/edit')).isOpen,
		true
	);
	await client.polls.delete('w8Jq3KdN', { permanent: true });
	assert.equal(api.seen[0].headers.authorization, 'Bearer tok');
	assert.equal(api.seen[0].headers['x-api-key'], undefined);
	assert.deepEqual(
		api.seen.map((r) => r.body),
		[null, { isOpen: false }, { isOpen: true }, null]
	);
	assert.deepEqual(api.seen[3].query, { permanent: 'true' });
	await api.close();
});

test('pages through every poll', async () => {
	const all = Array.from({ length: 230 }, (_, i) => ({ id: `p${i}` }));
	const api = await stub({
		'GET /api/v4/polls': (req) => {
			const limit = Number(req.query.limit);
			const offset = Number(req.query.offset);
			return [
				200,
				{
					data: all.slice(offset, offset + limit),
					pagination: { limit, offset, total: all.length }
				}
			];
		}
	});
	const client = new StrawPoll({ apiKey: 'k', baseUrl: api.base });
	const ids = [];
	for await (const poll of client.polls.all()) ids.push(poll.id);
	assert.equal(ids.length, 230);
	assert.deepEqual(
		api.seen.map((r) => r.query.offset),
		['0', '100', '200']
	);
	await api.close();
});

test('waits as long as Retry-After says on a rate limit, never on the daily limit', async () => {
	let calls = 0;
	const api = await stub({
		'GET /api/v4/me': () =>
			++calls === 1
				? [429, { error: 'Slow down', code: 'rate_limited' }, { 'retry-after': '1' }]
				: [200, { id: 'u1' }],
		'GET /api/v4/polls': () => [
			429,
			{ error: 'Used up', code: 'daily_limit' },
			{ 'retry-after': '3600' }
		]
	});
	const client = new StrawPoll({ apiKey: 'k', baseUrl: api.base });
	const started = Date.now();
	assert.equal((await client.me.get()).id, 'u1');
	assert.ok(Date.now() - started >= 900);
	await assert.rejects(client.polls.list(), (err) => {
		assert.ok(err instanceof StrawPollError);
		assert.equal(err.status, 429);
		assert.equal(err.code, 'daily_limit');
		assert.equal(err.retryAfter, 3600);
		return true;
	});
	assert.equal(api.seen.filter((r) => r.path === '/api/v4/polls').length, 1);
	await api.close();
});

test('throws the API’s message and code', async () => {
	const api = await stub({
		'POST /api/v4/polls': () => [
			400,
			{ error: 'A poll needs at least two options.', code: 'invalid' }
		]
	});
	const client = new StrawPoll({ apiKey: 'k', baseUrl: api.base, maxRetries: 0 });
	await assert.rejects(client.polls.create({ title: 'x', options: ['a'] }), {
		name: 'StrawPollError',
		message: 'A poll needs at least two options.',
		status: 400,
		code: 'invalid'
	});
	await api.close();
});

test('reports an API it can’t reach as status 0', async () => {
	const client = new StrawPoll({
		apiKey: 'k',
		baseUrl: 'http://127.0.0.1:9/api/v4',
		maxRetries: 0,
		timeout: 2000
	});
	await assert.rejects(client.me.get(), (err) => err instanceof StrawPollError && err.status === 0);
});

test('reads the key from STRAWPOLL_API_KEY', async () => {
	const api = await stub({ 'GET /api/v4/me': () => [200, { id: 'u1' }] });
	process.env.STRAWPOLL_API_KEY = 'from-env';
	await new StrawPoll({ baseUrl: api.base }).me.get();
	delete process.env.STRAWPOLL_API_KEY;
	assert.equal(api.seen[0].headers['x-api-key'], 'from-env');
	await api.close();
});

test('pollId reads ids from links', () => {
	assert.equal(pollId('https://strawpoll.com/r/AbC123xY'), 'AbC123xY');
	assert.equal(pollId('https://strawpoll.com/polls/AbC123xY'), 'AbC123xY');
	assert.equal(pollId(' AbC123xY '), 'AbC123xY');
	assert.equal(pollId('http://localhost:5173/de/r/AbC123xY?x=1'), 'AbC123xY');
});

test('verifies webhook signatures', async () => {
	const secret = 'whsec_test';
	const body = JSON.stringify({ id: 'd1', event: 'response.created', form: {}, response: {} });
	const timestamp = '1796760000';
	const signature = `sha256=${createHmac('sha256', secret).update(`d1.${timestamp}.${body}`).digest('hex')}`;
	const headers = {
		'X-StrawPoll-Delivery': 'd1',
		'X-StrawPoll-Timestamp': timestamp,
		'X-StrawPoll-Signature': signature
	};
	const now = Number(timestamp) + 10;
	assert.equal(await verifyWebhook(secret, body, headers, { now }), true);
	assert.equal(await verifyWebhook(secret, body, new Headers(headers), { now }), true);
	assert.equal(await verifyWebhook(secret, `${body} `, headers, { now }), false);
	assert.equal(await verifyWebhook('other', body, headers, { now }), false);
	assert.equal(await verifyWebhook(secret, body, headers, { now: now + 3600 }), false);
	assert.equal(await verifyWebhook(secret, body, headers, { now: now + 3600, tolerance: 0 }), true);
	assert.equal((await parseWebhook(secret, body, headers, { now })).event, 'response.created');
	await assert.rejects(
		parseWebhook(secret, body, { ...headers, 'X-StrawPoll-Signature': 'sha256=00' }, { now })
	);
});
