import assert from "node:assert/strict";
import { it } from "node:test";
import type { ContextView, EntryRecord, Message } from "@earendil-works/pi-roam/v1/worker";
import { coveredEnd, uncoveredRanges } from "../src/coverage.ts";
import { selectNextChapterChunk } from "../src/historian.ts";
import { resolveConfig } from "../src/policy.ts";
import { PI_CONTEXT_SCHEMA_VERSION as version } from "../src/types.ts";
import { advance, loadScope, project, render } from "../src/view.ts";

const model = { id: "claude-test", provider: "opaque-roam-key", contextWindow: 1_000_000 };
/** `unlogged` messages reach the request without a session entry, as Roam's synthetic tool errors do. */
function context(messages: Message[], unlogged: readonly Message[] = []): ContextView {
	const logged = messages.filter((m) => !unlogged.includes(m));
	const entries = logged.map(
		(m, i) => ({ kind: `pi.${m.role}`, id: i + 1, conversationId: 1, model: [m] }) as unknown as EntryRecord,
	);
	return { head: undefined, entries, contributions: logged.map((m) => [m]), messages };
}
let clock = 0;
const user = (content: string): Message => ({ role: "user", timestamp: ++clock, content });
const assistant = (text: string, ...calls: string[]): Message =>
	({
		role: "assistant",
		timestamp: ++clock,
		content: [
			{ type: "text", text },
			...calls.map((id) => ({ type: "toolCall", id, name: "bash", arguments: { command: `run ${id}` } })),
		],
	}) as Message;
const result = (toolCallId: string, text: string, isError = false): Message => ({
	role: "toolResult",
	content: [{ type: "text", text }],
	toolCallId,
	toolName: "bash",
	timestamp: ++clock,
	isError,
});
const card = (from: number, to: number) =>
	({
		id: `card-${from}`,
		fromEntryId: String(from),
		toEntryId: String(to),
		text: `card ${from}-${to}`,
		timestamp: 1,
		tokens: 10,
		version,
		modelKey: "p/m",
	}) as const;
const small = resolveConfig({ maxContextTokens: 24_000, tailTokens: 500, tailTurns: 1 });
const long = "earlier work ".repeat(1_000);

/** Fails on a result without its call, which providers reject. */
function assertPaired(messages: readonly Message[]) {
	const open = new Set<string>();
	for (const m of messages) {
		if (m.role === "assistant") for (const b of m.content) if (b.type === "toolCall") open.add(b.id);
		if (m.role === "toolResult") assert.ok(open.delete(m.toolCallId), `orphan result ${m.toolCallId}`);
	}
}

it("falls back when tool output is already pruned and a tiny chapter would not shrink the view", () => {
	const calls = Array.from({ length: 30 }, (_, i) => `c${i}`);
	const messages = [
		user("goal"),
		assistant("ok"),
		...calls.flatMap((id) => [assistant("", id), result(id, "x".repeat(2_000))]),
		assistant("long analysis ".repeat(100_000)),
		user("correction: use port 8"),
		assistant("working"),
		user("continue"),
	];
	const base = loadScope(context(messages), messages, model, resolveConfig(), false);
	const pruned = base.entries
		.filter((e) => e.kind === "tool-result")
		.map((e) => ({ entryId: e.id, tokens: 500, reason: "old" as const }));
	const prune = {
		version,
		kind: "prune",
		id: "p",
		trigger: "warm-prune",
		timestamp: 1,
		snapshotEntryId: "1",
		tokensBefore: 500_000,
		tokensAfter: 400_000,
		pruned,
	} as const;
	const scope = { ...base, cuts: [prune], chapters: [card(1, 2)] };
	const before = project(scope).tokens.total;
	assert.ok(before > 0.95 * scope.maxContext);
	const { view, added } = advance(scope, 1);
	assert.deepEqual(
		added.map((cut) => cut.trigger),
		["fallback-cut"],
	);
	assert.ok(view.tokens.total < 0.5 * before);
	const out = render(messages, view);
	assert.match(JSON.stringify(out), /correction: use port 8/);
	assertPaired(out);
});

it("never treats a later chapter as coverage of the entries before it", () => {
	const messages = [
		user("original goal"),
		assistant(`decision: keep v2 ${long}`),
		user("covered request"),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		user(`correction: never touch prod ${"detail ".repeat(9_000)}`),
		user("last question"),
	];
	const scope = { ...loadScope(context(messages), messages, model, small, false), chapters: [card(3, 4)] };
	assert.equal(coveredEnd(scope.entries, scope.chapters), 0);
	assert.equal(coveredEnd(scope.entries, [card(3, 4), card(1, 2)]), 4);
	assert.deepEqual(uncoveredRanges(scope.entries, scope.chapters, 6), ["1 to 2", "5 to 6"]);
	const tail = new Set(["12"]);
	const chunk = selectNextChapterChunk({ ...scope, protectedTailIds: tail });
	assert.equal(chunk?.fromEntryId, "1");
	assert.equal(chunk?.toEntryId, "2");
	const { added } = advance(scope, 1);
	assert.equal(added[0].kind === "handoff" && added[0].trigger, "fallback-cut");
	const text = added[0].kind === "handoff" ? added[0].handoffText : "";
	assert.match(text, /correction: never touch prod/);
	assert.match(text, /## Chapter 3 to 4 \(summary by p\/m/);
	assert.match(text, /without a chapter, by entryId\n1 to 2\n5 to 11\n/);
});

it("keeps unresolved errors and pairs parallel, missing and synthetic results across a cut", () => {
	const synthetic = result("lost", "Tool call was interrupted", true);
	const messages = [
		user("goal"),
		assistant(long, "a", "b", "lost", "never"),
		user("steering between a call and its results"),
		result("b", "boom: exit 7", true),
		result("a", "ok"),
		synthetic,
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		assistant(long),
		user("last question"),
	];
	const scope = loadScope(context(messages, [synthetic]), messages, model, small, false);
	const { view, added } = advance(scope, 1);
	assert.equal(added[0].trigger, "fallback-cut");
	const out = render(messages, view);
	assertPaired(out);
	assert.ok(!out.includes(synthetic));
	assert.match(JSON.stringify(out[0]), /boom: exit 7/);
	// Before any cut the synthetic error stays with its call.
	assert.ok(render(messages, project(scope)).includes(synthetic));
});

it("keeps a result's call when the tail starts between them", () => {
	const messages = [user("goal"), assistant(long), assistant("", "a"), user("steer"), result("a", "ok")];
	const chapters = [card(1, 5)];
	const scope = { ...loadScope(context(messages), messages, model, small, false), chapters };
	const cut = advance({ ...scope, maxContext: 3_400 }, 1).added[0];
	assert.equal(cut.kind === "handoff" && cut.firstKeptEntryId, "3");
});
