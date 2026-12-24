import type { Context, JsonValue } from "@earendil-works/pi-roam/v1";
import type {
	ContextView,
	Conversation,
	ConversationId,
	Cursor,
	EntryRecord,
	Message,
	Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { kindName, kindOf } from "./names.ts";
import { extractNestedCalls } from "./read.ts";
import { emptyRules, isRules, type RulesRecord, rulesRecord } from "./rules.ts";
import { foldNotebook } from "./tools.ts";
import type {
	ChapterCard,
	CutRecord,
	LogEntry,
	NotebookRecord,
	StepMarkRecord,
	ToolCallRef,
	UndoRecord,
} from "./types.ts";
import { PI_CONTEXT_SCHEMA_VERSION as VERSION } from "./types.ts";

// Only bookkeeping is appended. No model contribution, edit or native head marker.
type Data = {
	cut: CutRecord;
	/** A cut of a kind of its own: 0.1.0 does not read it and shows the originals. */
	replacement: CutRecord;
	chapter: ChapterCard;
	notebook: NotebookRecord;
	undo: UndoRecord;
	step: StepMarkRecord;
	rules: RulesRecord;
};
export function append<K extends keyof Data>(tx: Tx, id: ConversationId, key: K, data: Data[K]) {
	return tx.appendEntry(id, { kind: kindName(key), data: data as unknown as JsonValue });
}
export function artifacts(rows: readonly EntryRecord[], head = 0) {
	function records<K extends keyof Data>(...keys: K[]) {
		return rows.flatMap((row) => {
			if (!keys.some((key) => kindOf(row) === kindName(key)) || row.id <= head) return [];
			const item = row.data as unknown as Data[K];
			return item?.version === VERSION ? [item] : [];
		});
	}
	return {
		cuts: records("cut", "replacement"),
		marks: records("step"),
		chapters: records("chapter"),
		undone: new Set(records("undo").map((u) => u.undoneCutId)),
		notebook: foldNotebook(records("notebook")),
		rules: records("rules").findLast(isRules),
		lists: rows.flatMap((row) => {
			const data: unknown = row.data;
			return kindOf(row) === kindName("rules") && row.id > head && isRules(data) ? [{ id: row.id, data }] : [];
		}),
		/** The newest record that rewrote the prefix. */
		rebuiltAt:
			rows.findLast(
				(row) => row.id > head && ["cut", "replacement", "undo"].some((key) => kindOf(row) === kindName(key)),
			)?.id ?? 0,
	};
}
const isNotebook = (row: EntryRecord) =>
	kindOf(row) === kindName("notebook") && foldNotebook([row.data as unknown as NotebookRecord]).updatedAt !== null;
/** A native compaction leaves the notebook behind its head marker; `reset` and handoff start at themselves. */
const lostNotebook = (marker: EntryRecord | undefined) => marker?.head !== undefined && marker.head !== marker.id;
const isRulesRow = (row: EntryRecord) => kindOf(row) === kindName("rules") && isRules(row.data);
/**
 * `conv.context()` with the notebook and the standing rules carried across native compaction. Use it wherever either is
 * read. The newest record since the last reset is appended again after the compaction, as an ordinary v2 record, so 0.1
 * reads the notebook too. Without one an empty record is appended, so history is scanned once per compaction.
 */
export async function contextWithNotebook(conv: Conversation, ctx: Context): Promise<ContextView> {
	const view = await conv.context(ctx);
	const head = view.head;
	const carried = (test: (row: EntryRecord) => boolean) => view.entries.some((row) => row.id > head!.id && test(row));
	if (!head || !lostNotebook(head) || (carried(isNotebook) && carried(isRulesRow))) return view;
	// One transaction: a reset cannot land between the scan and the append and leak the old notebook past it.
	await conv.commit(async (tx) => {
		const marker = await tx.latestHeadMarker(conv.id);
		if (!marker || !lostNotebook(marker)) return;
		let notebook: EntryRecord | undefined;
		let rules: EntryRecord | undefined;
		let cursor: Cursor | undefined;
		do {
			const page = await tx.scanEntries({ conversationId: conv.id, order: "descending" }, 128, cursor);
			cursor = page.next;
			for (const row of page.items) {
				if (row.head === row.id) cursor = undefined;
				else if (!notebook && isNotebook(row)) notebook = row;
				else if (!rules && isRulesRow(row)) rules = row;
				if (row.head === row.id || (notebook && rules)) break;
			}
		} while (cursor && !(notebook && rules));
		if (!notebook || notebook.id < marker.id)
			await append(
				tx,
				conv.id,
				"notebook",
				(notebook?.data as NotebookRecord | undefined) ?? { version: VERSION, timestamp: 0, content: "" },
			);
		if (!rules || rules.id < marker.id)
			await append(
				tx,
				conv.id,
				"rules",
				(rules?.data as RulesRecord | undefined) ?? { ...rulesRecord(emptyRules), timestamp: 0 },
			);
	}, ctx);
	return conv.context(ctx);
}
function entry(id: string, m: Message, calls: Map<string, ToolCallRef>): LogEntry {
	const blocks = typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content;
	const base = {
		id,
		parentId: null,
		timestamp: m.timestamp,
		text: blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n"),
		imageCount: blocks.filter((b) => b.type === "image").length,
	};
	if (m.role === "assistant") {
		const toolCalls = m.content.flatMap((b) =>
			b.type === "toolCall" ? [{ toolCallId: b.id, toolName: b.name, args: b.arguments }] : [],
		);
		for (const call of toolCalls) calls.set(call.toolCallId, call);
		return { ...base, kind: "assistant", toolCalls };
	}
	if (m.role === "toolResult") {
		const { toolCallId, toolName, isError } = m;
		return {
			...base,
			kind: "tool-result",
			toolCallId,
			toolName,
			isError,
			args: calls.get(toolCallId)?.args ?? {},
			nestedCalls: extractNestedCalls(m),
		};
	}
	return { ...base, kind: m.role };
}
const idOf = (row: EntryRecord, i: number) => (i === 0 ? String(row.id) : `${row.id}.${i}`);
export const key = (m: Message) =>
	`${m.role}:${m.timestamp}:${m.role === "toolResult" ? m.toolCallId : m.role === "assistant" ? (m.responseId ?? "") : ""}`;
// Durable can reorder parallel results and move the baseline system message. Match
// contributions, not raw array offsets. Native summaries/resets always stay in place.
export function bind(view: ContextView, messages: readonly Message[]) {
	const ids = new Map<string, (string | null)[]>();
	view.entries.forEach((row, n) => {
		view.contributions[n].forEach((m, i) => {
			if (m.role === "system") return;
			const k = key(m);
			const queue = ids.get(k) ?? [];
			queue.push(row.head === undefined ? idOf(row, i) : null);
			ids.set(k, queue);
		});
	});
	const calls = new Map<string, ToolCallRef>();
	const entries: LogEntry[] = [];
	let overheadChars = 0;
	// Messages no entry holds, synthetic error results and what another plugin added, stay where they are.
	let foreign = false;
	const order = messages.map((m) => {
		if (m.role === "system") {
			overheadChars += JSON.stringify(m).length;
			return null;
		}
		const id = ids.get(key(m))?.shift();
		if (id === undefined && !(m.role === "toolResult" && m.isError)) foreign = true;
		if (id === undefined || id === null) overheadChars += JSON.stringify(m.content).length;
		else entries.push(entry(id, m, calls));
		return id ?? null;
	});
	// A request that also lacks a message of the view was built from another history, such as before a reset.
	if (foreign) {
		const given = messages.map(key);
		const present = (m: Message) => {
			const i = given.indexOf(key(m));
			if (i < 0) return false;
			given.splice(i, 1);
			return true;
		};
		if (!entries.length || !view.messages.every((m) => m.role === "system" || present(m)))
			throw new Error("Unmatched request message; keeping the native request.");
	}
	return { entries, order, overheadChars };
}
// Raw history is loaded only for explicit tools, never in the request hot path.
/** `chapters` adds each chapter of the branch under its ID, for reading only: it is a summary, not original text. */
export async function history(conv: Conversation, ctx: Context, chapters = false) {
	let cursor: Cursor | undefined;
	const log: LogEntry[] = [];
	const calls = new Map<string, ToolCallRef>();
	do {
		const page = await conv.entries({ order: "ascending" }, 128, cursor, ctx);
		for (const row of page.items) {
			const card = row.data as unknown as ChapterCard;
			if (chapters && kindOf(row) === kindName("chapter") && card?.version === VERSION)
				log.push({
					id: card.id,
					parentId: null,
					timestamp: card.timestamp,
					kind: "other",
					text: `Chapter summary of entries ${card.fromEntryId} to ${card.toEntryId}. Read those entries for the original text.\n${card.text}`,
				});
			row.model?.forEach((m, i) => {
				if (
					m.role === "system" ||
					row.head !== undefined ||
					(m.role === "assistant" && ["error", "aborted", "deferred"].includes(m.stopReason))
				)
					return;
				log.push(entry(idOf(row, i), m, calls));
			});
		}
		cursor = page.next;
	} while (cursor);
	return log;
}
