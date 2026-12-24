// Synthetic histories and counts. Only types are imported, so the same file also builds 0.1.0 inputs.
import type { ContextView, EntryRecord, Message } from "@earendil-works/pi-roam/v1/worker";
import type { ChapterCard, CutRecord } from "../src/types.ts";

const user = (content: string): Message => ({ role: "user", timestamp: 0, content });
const assistant = (text: string, ...calls: string[]) =>
	({
		role: "assistant",
		timestamp: 0,
		content: [
			{ type: "text", text },
			...calls.map((id) => ({ type: "toolCall", id, name: "bash", arguments: { command: `run ${id}` } })),
		],
	}) as Message;
const result = (toolCallId: string, text: string): Message => ({
	role: "toolResult",
	content: [{ type: "text", text }],
	toolCallId,
	toolName: "bash",
	timestamp: 0,
	isError: false,
});
/** One log entry per message, with entry IDs 1, 2, ... */
export function contextOf(messages: readonly Message[]): ContextView {
	const entries = messages.map(
		(m, i) => ({ kind: `pi.${m.role}`, id: i + 1, conversationId: 1, model: [m] }) as unknown as EntryRecord,
	);
	return { head: undefined, entries, contributions: messages.map((m) => [m]), messages };
}

/**
 * The 0.1.0 counterexample: about 406,822 estimated tokens at 0.28 per character, over the 380,000 budget of a Claude
 * window of 400,000. All tool output is pruned already and the only chapter covers two tiny entries, so swapping it in
 * does not shrink the request. 0.1.0 then applies no cut at all; without the chapter it falls back.
 */
export function counterexample() {
	const calls = Array.from({ length: 30 }, (_, i) => `c${i}`);
	const messages = [
		user("goal"),
		assistant("ok"),
		...calls.flatMap((id) => [assistant("", id), result(id, "x".repeat(2_000))]),
		assistant("a".repeat(1_449_593)),
		user("correction: use port 8"),
		assistant("working"),
		user("continue"),
	];
	const prune: CutRecord = {
		version: 2,
		kind: "prune",
		id: "p",
		trigger: "warm-prune",
		timestamp: 1,
		snapshotEntryId: "1",
		tokensBefore: 500_000,
		tokensAfter: 407_000,
		pruned: messages.flatMap((m, i) =>
			m.role === "toolResult" ? [{ entryId: String(i + 1), tokens: 560, reason: "old" as const }] : [],
		),
	};
	const chapter: ChapterCard = {
		version: 2,
		id: "card-1",
		fromEntryId: "1",
		toEntryId: "2",
		text: "card 1-2",
		tokens: 10,
		modelKey: "p/m",
		timestamp: 1,
	};
	const model = { id: "claude-test", provider: "opaque-roam-key", contextWindow: 400_000 };
	return { model, messages, prune, chapter };
}

/** About 40,000 estimated tokens for GPT (budget 252,000): below every pressure threshold, warm or cold. */
export function gptLowPressure() {
	const messages = [
		user("goal"),
		...Array.from({ length: 10 }, (_, i) => [assistant("step", `g${i}`), result(`g${i}`, "y".repeat(14_000))]).flat(),
		assistant("done"),
		user("next"),
	];
	const model = { id: "gpt-test", provider: "opaque-roam-key", contextWindow: 272_000 };
	return { model, messages };
}

/**
 * Cold-start counts for task 3.1: the estimate from characters alone, and a verified count of the same input, against
 * the Claude send limit. The estimate alone must decide neither case.
 */
export const COLD_COUNTS = [
	{ estimate: 386_400, verified: 345_000, limit: 380_000, send: true },
	{ estimate: 378_000, verified: 472_500, limit: 380_000, send: false },
] as const;
