/**
 * The API's objects, as https://strawpoll.com/docs/api describes them (OpenAPI:
 * https://strawpoll.com/docs/api/strawpoll-api-v4.yaml). Only what the SDK's methods take and
 * return is typed in detail; forms and responses keep their full shape as `Record` values.
 */

export type PollType = 'multiple_choice' | 'meeting' | 'ranking' | 'ranked_choice';
export type FormStatus = 'draft' | 'published' | 'archived';
export type ResultsVisibility =
	'public' | 'public_after_response' | 'public_after_close' | 'private';
export type DuplicateCheck = 'none' | 'session' | 'ip' | 'name' | 'email' | 'code';

export type PollUrls = {
	/** Where people vote: https://strawpoll.com/r/{id}. */
	voteUrl: string;
	resultsUrl: string;
	editUrl: string;
};

export type PollOption = {
	id: string;
	/** Meeting polls: the date, or the date and time slot. */
	label: string;
	imageUrl?: string;
	/** Votes, weighted by invite weight. Meeting polls: the yes votes. */
	votes?: number;
	/** Meeting polls only. */
	ifNeedBe?: number;
	/** Rankings only: Borda points. */
	points?: number;
	/** Rankings only; 1 is first place. */
	averageRank?: number | null;
	rankedBy?: number;
	/** Ranked choice only. */
	finalRoundVotes?: number;
	eliminatedInRound?: number | null;
};

export type PollSettings = {
	allowMultiple: boolean;
	allowOther: boolean;
	requireNames: boolean;
	resultsVisibility: ResultsVisibility;
	duplicateCheck: DuplicateCheck;
	closesAt: string | null;
	timezone?: string;
	[key: string]: unknown;
};

export type PollSummary = {
	id: string;
	title: string;
	type: PollType;
	status: FormStatus;
	isOpen: boolean;
	voteCount: number;
	closesAt: string | null;
	urls: PollUrls;
	createdAt: string;
	updatedAt: string;
};

export type Poll = {
	/** The poll's id, as in https://strawpoll.com/r/{id}. */
	id: string;
	title: string;
	description: string;
	type: PollType;
	status: FormStatus;
	isOpen: boolean;
	/** How many people voted. */
	voteCount: number;
	options: PollOption[];
	/** Answers voters added themselves, when `allowOther` is on. */
	otherAnswers?: { label: string; votes: number }[];
	/** Ranked choice only. */
	winner?: string | null;
	tied?: string[];
	rounds?: number;
	settings: PollSettings;
	urls: PollUrls;
	createdAt: string;
	updatedAt: string | null;
};

export type PollInput = {
	/** The question, up to 255 characters. */
	title: string;
	/**
	 * The answers to choose from, at least two (one for a meeting poll). For a meeting poll,
	 * a date like `2026-12-01` or a slot like `2026-12-01 14:00-15:00` in `timezone`.
	 */
	options: string[];
	type?: PollType;
	description?: string;
	/** `published` (the default) or `draft`. */
	status?: 'draft' | 'published';
	workspaceId?: string;
	allowMultiple?: boolean;
	allowOther?: boolean;
	requireNames?: boolean;
	resultsVisibility?: ResultsVisibility;
	duplicateCheck?: DuplicateCheck;
	/** ISO 8601, or a Date. */
	closesAt?: string | Date | null;
	/** Meeting polls: the time zone of the slots, like `Europe/Berlin`. Default UTC. */
	timezone?: string;
};

export type PollUpdate = Partial<Omit<PollInput, 'options' | 'status' | 'type'>> & {
	/** The new list: send an option's `id` to keep its votes; options left out are removed. */
	options?: (string | { id?: string; label: string })[];
	isOpen?: boolean;
	status?: FormStatus;
	description?: string | null;
};

export type Workspace = {
	id: string;
	name: string | null;
	role: 'owner' | 'admin' | 'member';
	createdAt: string;
};

export type Me = {
	id: string;
	name: string;
	email: string;
	createdAt: string;
	workspaces: Workspace[];
};

export type Pagination = { limit: number; offset: number; total: number };
export type Page<T> = { data: T[]; pagination: Pagination };
export type PageOptions = { limit?: number; offset?: number };

/** A form as the list shows it. */
export type FormSummary = {
	id: string;
	slug: string;
	customSlug: string | null;
	name: string;
	status: FormStatus;
	isOpen: boolean;
	responseCount: number;
	workspaceId: string;
	sectionTypes: string[];
	opensAt: string | null;
	closesAt: string | null;
	createdAt: string;
	updatedAt: string | null;
	[key: string]: unknown;
};

/** A form with all its sections, fields and settings; see the API reference. */
export type Form = Record<string, unknown> & { id: string; slug: string; status: FormStatus };
/** One response: its answers in `fields`, keyed by field id. */
export type FormResponse = Record<string, unknown> & {
	id: string;
	fields: Record<string, unknown>;
};

/** What StrawPoll sends to a webhook. */
export type WebhookEvent = {
	id: string;
	event: 'response.created' | 'response.updated' | 'response.deleted' | 'ping';
	createdAt: string;
	form: {
		id: string;
		slug: string | null;
		name: string | null;
		title: string | null;
		url: string | null;
	};
	response: {
		id: string;
		createdAt: string;
		updatedAt: string | null;
		deletedAt: string | null;
		respondent: { name: string | null; email: string | null; phone: string | null };
		answers: { fieldId: string; question: string; value: unknown; text: string }[];
		comment: string | null;
	};
};

/** The limits a response reported, from its X-RateLimit-* headers. */
export type RateLimit = {
	limit: number | null;
	remaining: number | null;
	/** Unix seconds. */
	reset: number | null;
	dailyLimit: number | null;
	dailyRemaining: number | null;
};
