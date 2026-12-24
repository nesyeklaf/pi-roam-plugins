/**
 * The historian's durable state per conversation: usage, pause, bounded events and counters. Entry IDs, model keys and enums
 * only. The newest record wins and is read across head markers, so a reset or compaction keeps the pause and the usage.
 */
import type { Context, JsonValue } from "@earendil-works/pi-roam/v1";
import type { Conversation, Cursor, Message, Tx } from "@earendil-works/pi-roam/v1/worker";
import { HISTORIAN_EVENT_LIMIT, type HistorianBudget, type HistorianEvent, parseBudget } from "./diagnostics.ts";
import { kindOf } from "./names.ts";
import { PI_CONTEXT_SCHEMA_VERSION as VERSION } from "./types.ts";
import type { View } from "./view.ts";

export const HISTORIAN_KIND = "roamkit.context.historian";
const USED_ID_LIMIT = 200;

export interface HistorianLog {
	/** Since when this log and the budget count. */
	readonly since?: number;
	readonly events: readonly HistorianEvent[];
	/** Distinct chunks that were ready for a chapter, and the first entry of the newest one. */
	readonly candidates: number;
	readonly candidate: string;
	/** Distinct chapters sent in an answered request. Only the newest IDs are kept to tell them apart. */
	readonly used: number;
	readonly usedIds: readonly string[];
}

export const emptyLog = (): HistorianLog => ({
	since: Date.now(),
	events: [],
	candidates: 0,
	candidate: "",
	used: 0,
	usedIds: [],
});

export const withEvent = (log: HistorianLog, event: HistorianEvent): HistorianLog => ({
	...log,
	events: [...log.events, event].slice(-HISTORIAN_EVENT_LIMIT),
});

/** The same log if every ID was counted before. */
export function withUsed(log: HistorianLog, ids: readonly string[]): HistorianLog {
	const fresh = ids.filter((id) => !log.usedIds.includes(id));
	if (!fresh.length) return log;
	return { ...log, used: log.used + fresh.length, usedIds: [...log.usedIds, ...fresh].slice(-USED_ID_LIMIT) };
}

/** IDs of the cards whose text the outgoing messages really hold. Cards the handoff only lists do not count. */
export function sentChapters({ handoff, chapters }: View, messages: readonly Message[]): string[] {
	if (!handoff || !messages.some((m) => m.role === "user" && m.content === handoff.handoffText)) return [];
	return chapters
		.filter((card) => handoff.chapterIds.includes(card.id) && handoff.handoffText.includes(card.text))
		.map((card) => card.id);
}

/** Commits only while `head` is still the newest head marker: a reset or compaction in between wins. */
export function commitAt(
	conv: Conversation,
	head: number | undefined,
	write: (tx: Tx) => Promise<unknown>,
	ctx: Context,
): Promise<boolean> {
	return conv.commit(async (tx) => {
		if ((await tx.latestHeadMarker(conv.id))?.id !== head) return false;
		await write(tx);
		return true;
	}, ctx);
}

export async function saveLog(conv: Conversation, log: HistorianLog, budget: HistorianBudget, ctx: Context) {
	const data = { version: VERSION, budget, ...log } as unknown as JsonValue;
	await conv.commit((tx) => tx.appendEntry(conv.id, { kind: HISTORIAN_KIND, data }), ctx);
}

export async function loadLog(conv: Conversation, ctx: Context) {
	let cursor: Cursor | undefined;
	do {
		// Newest first.
		const page = await conv.entries({}, 128, cursor, ctx);
		const row = page.items.find((row) => kindOf(row) === HISTORIAN_KIND);
		if (row) {
			const data = row.data as unknown as (HistorianLog & { version: number; budget: unknown }) | undefined;
			// An unreadable newest record must not fall back to an older one or to none: that could lift a pause.
			if (data?.version !== VERSION || !Array.isArray(data.events) || !Array.isArray(data.usedIds))
				return { log: emptyLog(), budget: undefined };
			const { since, events, candidates, candidate, used, usedIds } = data;
			const log: HistorianLog = {
				...(Number.isFinite(since) && { since: since as number }),
				events,
				candidates,
				candidate,
				used,
				usedIds,
			};
			return { log, budget: parseBudget(data.budget) };
		}
		cursor = page.next;
	} while (cursor);
	return undefined;
}
