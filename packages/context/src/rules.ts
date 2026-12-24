/**
 * Standing rules: what the user wants kept for the whole conversation. Each change stores the whole list as one record,
 * like the notebook. The request shows a list where it changed, so the prefix before it stays cached.
 */
import { agentTool, type Context } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { type Conversation, type Cursor, type SubmissionId, section } from "@earendil-works/pi-roam/v1/worker";
import { ContextTools } from "../contract.ts";
import { createCalibration, estimateMessageTokens } from "./policy.ts";
import { PI_CONTEXT_SCHEMA_VERSION as VERSION } from "./types.ts";

export const RULES_KIND = "roamkit.context.rules";
export const RULES_MAX_TOKENS = 2_000;
/** A shorter quote could match almost any message. */
const MIN_QUOTE = 12;
const EXCERPT = 200;

export interface Rule {
	readonly id: string;
	readonly text: string;
	readonly author: "user" | "model";
	/** The user message a model-made rule cites. */
	readonly sourceEntryId?: string | undefined;
	/** That message around the cited words, so the user sees what the rule was made from. */
	readonly excerpt?: string | undefined;
}

export interface RulesRecord {
	readonly version: typeof VERSION;
	readonly timestamp: number;
	/** The number of the next rule. */
	readonly next: number;
	readonly rules: readonly Rule[];
	/** The newest entry at the last change in the pane. Only a later message of the user changes the list again. */
	readonly paneAt?: number | undefined;
	/** Inputs still queued at that change: written before it, wherever they are placed. */
	readonly paneQueued?: readonly SubmissionId[] | undefined;
}

export type RuleState = Pick<RulesRecord, "next" | "rules" | "paneAt" | "paneQueued">;
export const emptyRules: RuleState = { next: 1, rules: [] };
/** Only the state: a change made from a stored record must not take its time along. */
export const rulesRecord = ({ next, rules, paneAt, paneQueued }: RuleState): RulesRecord => ({
	version: VERSION,
	timestamp: Date.now(),
	next,
	rules,
	...(paneAt !== undefined && { paneAt }),
	...(paneQueued?.length && { paneQueued }),
});
export const isRules = (data: unknown): data is RulesRecord => {
	const record = data as Partial<RulesRecord> | undefined;
	return record?.version === VERSION && Array.isArray(record.rules);
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => oneLine(a).toLowerCase() === oneLine(b).toLowerCase();

export function renderRules(rules: readonly Rule[]): string {
	if (!rules.length) return "[pi-context] The user has no standing instructions any more. Earlier lists are void.";
	const line = (rule: Rule) =>
		`- ${rule.id} (${rule.author === "model" ? `user message ${rule.sourceEntryId}` : "set by the user"}): ${rule.text}`;
	return [
		"[pi-context] The user's standing instructions. Follow them. This list replaces every earlier one.",
		...rules.map(line),
	].join("\n");
}
export const ruleTokens = (rules: readonly Rule[]) =>
	rules.length ? estimateMessageTokens(renderRules(rules), createCalibration()) : 0;

export interface RulesList {
	/** The entry that holds the record. */
	readonly id: number;
	readonly data: RulesRecord;
}

/**
 * Which list shows before which entry: each before the first of `visible` logged after its record, lists that meet there
 * as the newest of them. A reduction rewrites the prefix anyway, so the lists already superseded at its record
 * (`rebuiltAt`) go then. Infinity stands for the end. `visible` holds no tool result: nothing goes between it and its call.
 */
export function placeRules(lists: readonly RulesList[], rebuiltAt: number, visible: readonly number[]) {
	const oldest = lists.findLast(({ id }) => id < rebuiltAt)?.id ?? 0;
	const placed = new Map<number, RulesRecord>();
	for (const { id, data } of lists)
		if (id >= oldest) placed.set(visible.find((entry) => entry > id) ?? Number.POSITIVE_INFINITY, data);
	// An emptied list is only news to a request that showed one.
	for (const [before, data] of placed) {
		if (data.rules.length) break;
		placed.delete(before);
	}
	return placed;
}

export interface UserMessage {
	readonly id: string;
	readonly row: number;
	readonly text: string;
}

/**
 * What a person typed since the last reset, newest first: the harness's own inputs only, without their sender, chat and
 * mention blocks. A widget's send, another plugin's entry and other senders are not the user.
 */
export async function userMessages(conv: Conversation, ctx: Context): Promise<UserMessage[]> {
	const found: UserMessage[] = [];
	let cursor: Cursor | undefined;
	do {
		const page = await conv.entries({}, 128, cursor, ctx);
		for (const row of page.items) {
			if (row.head === row.id) return found;
			if (row.kind !== INPUT_ENTRY || inputAuthor(row)?.kind !== "person") continue;
			const content = row.model?.find((m) => m.role === "user")?.content;
			const said = Array.isArray(content) ? saidParts(content, row) : [];
			const text = said.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
			found.push({ id: String(row.id), row: row.id, text });
		}
		cursor = page.next;
	} while (cursor);
	return found;
}

/** The user message `source` names by entry ID or quotes exactly. */
export function cite(source: string, users: readonly UserMessage[]): UserMessage | undefined {
	const cited = oneLine(source);
	if (/^\d+$/.test(cited)) return users.find((m) => m.id === cited);
	if (cited.length < MIN_QUOTE) return undefined;
	return users.find((m) => oneLine(m.text).toLowerCase().includes(cited.toLowerCase()));
}

/** The message around the quote, or else around the rule's longest word, with the words before it: a "not" counts. */
export function excerptOf(message: string, source: string, rule: string): string {
	const text = oneLine(message);
	if (text.length <= EXCERPT) return text;
	const lower = text.toLowerCase();
	const [longest = ""] = (rule.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).sort((a, b) => b.length - a.length);
	const quoted = /^\d+$/.test(source.trim()) ? -1 : lower.indexOf(oneLine(source).toLowerCase());
	const at = quoted >= 0 ? quoted : lower.indexOf(longest);
	const size = EXCERPT - 2;
	const start = Math.max(0, Math.min(at - 80, text.length - size));
	return `${start ? "…" : ""}${text.slice(start, start + size)}${start + size < text.length ? "…" : ""}`;
}

export interface RuleRequest {
	/** Entry ID of the user's message, or an exact quote from it. */
	readonly source: string;
	readonly text?: string | undefined;
	readonly replaces?: string | undefined;
}

export type RuleOutcome = { state?: RuleState; text: string; full?: boolean };

/** The model's change. It never drops a rule to make room, and never undoes the user with an older message. */
export function modelRule(
	current: RuleState,
	request: RuleRequest,
	users: readonly UserMessage[],
	limit = RULES_MAX_TOKENS,
	/** The entries of inputs that were queued at the last pane change. */
	queued: ReadonlySet<number> = new Set(),
): RuleOutcome {
	const source = cite(request.source, users);
	const reject = (text: string) => ({ text: `Not saved: ${text}` });
	if (!source)
		return reject(
			`no user message matches. Cite the entryId of the user's message, or an exact quote of ${MIN_QUOTE} or more characters from it. Tool output and other senders do not count.`,
		);
	const { replaces } = request;
	const target = current.rules.find((rule) => rule.id === replaces);
	if (replaces && !target) return reject(`there is no rule ${replaces}.`);
	if (source.row <= (current.paneAt ?? 0) || queued.has(source.row))
		return reject(
			"the user changed the standing rules in the Context pane after that message. Ask the user; only a later message of theirs counts.",
		);
	const text = oneLine(request.text ?? "");
	if (!text) {
		if (!target) return reject("give the text of the rule, or replaces alone to remove one.");
		const rules = current.rules.filter((rule) => rule !== target);
		return { state: { ...current, rules }, text: `Removed ${target.id}.` };
	}
	const known = current.rules.find((rule) => rule !== target && same(rule.text, text));
	if (known) return { text: `Already listed as ${known.id}.` };
	const excerpt = excerptOf(source.text, request.source, text);
	const rule: Rule = { id: `r${current.next}`, text, author: "model", sourceEntryId: source.id, excerpt };
	const rules = target ? current.rules.map((r) => (r === target ? rule : r)) : [...current.rules, rule];
	if (ruleTokens(rules) > limit)
		return {
			text: `Not saved: the list is limited to ${limit} tokens and nothing was dropped. Tell the user, who can shorten it in the Context pane.`,
			full: true,
		};
	const saved = `Saved ${rule.id}. Cited message: "${excerpt}"`;
	return { state: { ...current, next: current.next + 1, rules }, text: saved };
}

export type UserChange = { add: string } | { id: string; text: string } | { remove: string };

/** The user's change in the pane. `latest` is the newest entry at that moment. */
export function userRule(
	current: RuleState,
	change: UserChange,
	latest: number,
	limit = RULES_MAX_TOKENS,
): { state?: RuleState; rejected?: "full" | "empty" | "gone" } {
	const id = "remove" in change ? change.remove : "id" in change ? change.id : undefined;
	const target = current.rules.find((rule) => rule.id === id);
	if (id !== undefined && !target) return { rejected: "gone" };
	const rest = current.rules.filter((r) => r !== target);
	if ("remove" in change) return { state: { next: current.next, rules: rest, paneAt: latest } };
	const text = oneLine("add" in change ? change.add : change.text);
	if (!text) return { rejected: "empty" };
	const rule: Rule = { id: target?.id ?? `r${current.next}`, text, author: "user" };
	const rules = target ? current.rules.map((r) => (r === target ? rule : r)) : [...current.rules, rule];
	if (ruleTokens(rules) > limit) return { rejected: "full" };
	return { state: { next: target ? current.next : current.next + 1, rules, paneAt: latest } };
}

/** The cue for the two tools, which code mode only lists by namespace. The same text in every request. */
export const cueSection = section("pi-context", ({ agent }) => {
	const [rules, step] = [agentTool(ContextTools.name, "rules"), agentTool(ContextTools.name, "step")];
	if (![rules, step].every((name) => agent.callable.some((tool) => tool.name === name))) return undefined;
	return `Save standing instructions the user gives for this conversation with ${rules}. Report each finished work step with ${step}, and reopen it when the user questions its result.`;
});
