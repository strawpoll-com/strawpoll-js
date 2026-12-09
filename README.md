# StrawPoll SDK for JavaScript and TypeScript

The official client for the [StrawPoll API](https://strawpoll.com/docs/api): create polls, read their results, list responses and check webhook signatures. No dependencies; runs in Node 18+, Deno, Bun, Cloudflare Workers and other runtimes with `fetch`.

```sh
npm install strawpoll-sdk
```

## Quick start

Create an API key under [**Settings → API keys**](https://strawpoll.com/settings?tab=api).

```ts
import { StrawPoll } from 'strawpoll-sdk';

const strawpoll = new StrawPoll({ apiKey: process.env.STRAWPOLL_API_KEY });

const poll = await strawpoll.polls.create({
	title: 'Where should we go for lunch?',
	options: ['Pizza', 'Sushi', 'Tacos']
});
console.log(poll.urls.voteUrl); // https://strawpoll.com/r/…

const results = await strawpoll.polls.get(poll.id);
for (const option of results.options) console.log(option.label, option.votes);
```

Without `apiKey` the client reads `STRAWPOLL_API_KEY` from the environment. Anywhere a poll id goes, a poll link works too.

## Polls

```ts
await strawpoll.polls.create({
	title: 'Team dinner',
	type: 'meeting',
	timezone: 'Europe/Berlin',
	options: ['2026-12-01', '2026-12-02 18:00-20:00']
});
await strawpoll.polls.create({
	title: 'Next offsite',
	type: 'ranked_choice',
	options: ['Lisbon', 'Prague', 'Valencia'],
	resultsVisibility: 'public_after_response',
	closesAt: new Date('2026-12-24T12:00:00Z')
});

await strawpoll.polls.update(id, { title: 'Where should we go for dinner?' });
await strawpoll.polls.close(id);
await strawpoll.polls.reopen(id);
await strawpoll.polls.delete(id); // to the trash; { permanent: true } deletes it for good

const page = await strawpoll.polls.list({ limit: 20 });
for await (const poll of strawpoll.polls.all()) console.log(poll.title, poll.voteCount);
```

`polls.update` replaces the option list when you send `options`. Send an option as `{ id, label }` to keep its votes.

## Forms and responses

```ts
const forms = await strawpoll.forms.list();
const form = await strawpoll.forms.get('w8Jq3KdN');
for await (const response of strawpoll.responses.all('w8Jq3KdN')) console.log(response.fields);
```

For an endpoint without its own method, call `strawpoll.request({ method, path, query, body })`, for example `strawpoll.request({ method: 'POST', path: '/forms/w8Jq3KdN/codes', body: { count: 50 } })`.

## Errors and rate limits

A refused request throws a `StrawPollError` with `status`, `code` (like `invalid_api_key`, `read_only_key`, `rate_limited` or `daily_limit`), `message` and `body`. When the API can't be reached, `status` is `0`.

```ts
import { StrawPollError } from 'strawpoll-sdk';

try {
	await strawpoll.polls.get('nope');
} catch (error) {
	if (error instanceof StrawPollError && error.status === 404) console.log('No such poll');
	else throw error;
}
```

A `429 rate_limited` is retried after the time given in `Retry-After`, and so is a failed `GET`, up to `maxRetries` times (default 2). A `daily_limit` is not retried. `strawpoll.rateLimit` holds what the last response reported, including `dailyRemaining`.

## Webhooks

Check that a delivery came from StrawPoll before you use it. Pass the raw body text:

```ts
import { parseWebhook } from 'strawpoll-sdk';

export async function POST(request: Request) {
	const event = await parseWebhook(
		process.env.STRAWPOLL_WEBHOOK_SECRET!,
		await request.text(),
		request.headers
	);
	if (event.event === 'response.created') console.log(event.response.answers);
	return new Response(null, { status: 204 });
}
```

`verifyWebhook` returns `true` or `false` instead of throwing. Deliveries more than 5 minutes old are refused; set `{ tolerance }` in seconds to change that.

## Options

| Option        | Default                        |                                                  |
| ------------- | ------------------------------ | ------------------------------------------------ |
| `apiKey`      | `STRAWPOLL_API_KEY`            | Sent as `X-API-Key`.                             |
| `accessToken` |                                | An OAuth token, sent as `Authorization: Bearer`. |
| `baseUrl`     | `https://strawpoll.com/api/v4` |                                                  |
| `timeout`     | `30000`                        | Milliseconds per request.                        |
| `maxRetries`  | `2`                            |                                                  |
| `fetch`       | `globalThis.fetch`             |                                                  |
| `userAgent`   |                                | Added to the SDK's own, like `my-app/1.2`.       |

## License

MIT. The API itself is covered by the [StrawPoll terms](https://strawpoll.com/terms).
