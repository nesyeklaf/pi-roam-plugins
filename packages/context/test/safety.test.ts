import assert from "node:assert/strict";
import { it } from "node:test";
import {
	type Api,
	type ContextView,
	type ConversationId,
	type EntryRecord,
	fauxAssistantMessage,
	fauxText,
	type Message,
	type Model,
} from "@earendil-works/pi-roam/v1/worker";
import { measure } from "../src/budget.ts";
import { coveredEnd, uncoveredRanges } from "../src/coverage.ts";
import { Engine } from "../src/engine.ts";
import { buildHandoffCut, fitToBudget, runChapterCall, selectNextChapterChunk } from "../src/historian.ts";
import { createCalibration, resolveConfig } from "../src/policy.ts";
import { type ChapterCard, type CutRecord, PI_CONTEXT_SCHEMA_VERSION as version } from "../src/types.ts";
import { advance, loadScope, nextStep, project, render } from "../src/view.ts";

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
	assert.deepEqual(uncoveredRanges(scope.entries, scope.chapters, 6), [
		{ from: 0, to: 1 },
		{ from: 4, to: 5 },
	]);
	const tail = new Set(["12"]);
	const chunk = selectNextChapterChunk({ ...scope, protectedTailIds: tail });
	assert.equal(chunk?.fromEntryId, "1");
	assert.equal(chunk?.toEntryId, "2");
	const { added } = advance(scope, 1);
	assert.equal(added[0].kind === "handoff" && added[0].trigger, "fallback-cut");
	const text = added[0].kind === "handoff" ? added[0].handoffText : "";
	assert.match(text, /correction: never touch prod/);
	assert.match(text, /## Chapter 3 to 4 \(summary by p\/m/);
	assert.match(text, /not summarized here, by entryId\n1 to 2: user "original goal"; reply "decision: keep v2/);
	assert.match(text, /\n5 to 11: user "correction: never touch prod/);
	assert.match(text, /Before you act on a topic or file .* read its entries\. .* ask the user\./);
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

const cutText = (cut: CutRecord | undefined) => (cut?.kind === "handoff" ? cut.handoffText : "");
function deepFreeze<T>(value: T): T {
	if (value && typeof value === "object") for (const child of Object.values(value)) deepFreeze(child);
	return Object.freeze(value);
}
const chatter = (count: number) => Array.from({ length: count }, () => assistant(long));
/** The fallback handoff that keeps only the last message. */
function fallbackText(scope: ReturnType<typeof loadScope>) {
	const protectedTailIds = new Set([scope.entries.at(-1)?.id ?? ""]);
	const fileLists = { readFiles: [], modifiedFiles: [] };
	const carried = { notebook: "", fileLists, protectedTailIds, tokensBefore: 1 };
	return cutText(buildHandoffCut({ ...scope, ...carried, trigger: "fallback-cut" }));
}

it("rejects a swap that stays over the limit and commits only the fallback, without touching its input", () => {
	const messages = [user("goal"), ...chatter(8), user("last question")];
	// Covers enough to shrink the view a lot, but what is left is still above 95%.
	const chapters = [card(1, 3)];
	const base = { ...loadScope(context(messages), messages, model, small, false), chapters, maxContext: 15_000 };
	const scope = deepFreeze(base);
	const before = JSON.stringify(scope);
	const { view, added } = advance(scope, 1);
	assert.deepEqual(
		added.map((cut) => cut.trigger),
		["fallback-cut"],
	);
	assert.ok(view.tokens.total < 0.95 * scope.maxContext);
	assert.equal(JSON.stringify(scope), before);
	// Selection ends where nothing shrinks any more.
	assert.deepEqual(advance({ ...scope, cuts: added }, 2).added, []);
});

it("does not let a prune that frees nothing stand in front of the fallback", () => {
	const messages = [user("goal"), ...chatter(8), user("last question")];
	const config = resolveConfig({ ...small, coldPruneMinTokens: 0, coldPruneMinSavings: 0 });
	const scope = loadScope(context(messages), messages, model, config, true);
	assert.deepEqual(
		advance(scope, 1).added.map((cut) => cut.trigger),
		["fallback-cut"],
	);
});

it("indexes a chapter that is left out, and reports stale or foreign ones as gaps", () => {
	const messages = [user("goal: keep the schema"), ...chatter(7), user("last question")];
	const step = { title: "database schema", state: "open", fromEntryId: "1", toEntryId: "2" } as const;
	// Card 1-2 does not fit the chapter budget, one card ends on an unknown entry, one is from another branch.
	const chapters = [{ ...card(1, 2), steps: [step] }, card(3, 4), card(5, 99), card(98, 99)];
	const config = resolveConfig({ ...small, chapterBudgetTokens: 15 });
	const scope = { ...loadScope(context(messages), messages, model, config, false), chapters };
	const text = fallbackText(scope);
	assert.match(text, /## Chapter 3 to 4 /);
	assert.doesNotMatch(text, /card 1-2|card 5-99|card 98-99/);
	assert.match(
		text,
		/## Archived chapters, topic only\. history_read returns a chapter by its ID; [^\n]*ask the user/,
	);
	assert.match(text, /\n- card-1, entries 1 to 2: database schema \(open\)\n/);
	assert.match(text, /not summarized here, by entryId\n5 to 8: reply "earlier work/);
});

it("orders coverage by the branch, not by entry ID", () => {
	const entries = ["7", "3", "9"].map((id) => ({ id, parentId: null, timestamp: 0, kind: "user", text: id }) as const);
	assert.deepEqual(uncoveredRanges(entries, [card(3, 9)], 3), [{ from: 0, to: 0 }]);
	assert.equal(coveredEnd(entries, [card(3, 9)]), 0);
	assert.equal(coveredEnd(entries, [card(7, 3)]), 2);
});

it("names every range when there are more gaps than it lists", () => {
	const messages = [...Array.from({ length: 80 }, (_, i) => user(`request ${i + 1}`)), user("last")];
	const chapters = Array.from({ length: 30 }, (_, i) => card(2 * i + 2, 2 * i + 2));
	const scope = loadScope(context(messages), messages, model, small, false);
	const text = fallbackText({ ...scope, chapters, maxContext: 200_000 });
	const gaps = text.split("## Archived and not summarized here, by entryId\n")[1]?.split("\n") ?? [];
	assert.equal(gaps.length, 21);
	assert.match(gaps[0] ?? "", /^1 to 23: .*\(12 older gaps and what lies between them\)$/);
	assert.match(gaps[19] ?? "", /^61 to 80: /);
});

it("keeps reordered parallel rounds, system updates and unresolved errors intact", () => {
	const system: Message = { role: "system", content: "use metric units", timestamp: ++clock };
	const logged = [
		user("goal"),
		assistant(long, "a", "b"),
		result("a", "first"),
		result("b", "second"),
		system,
		...[1, 2, 3, 4].flatMap((n) => [assistant("", `e${n}`), result(`e${n}`, `failure ${n}`, true)]),
		assistant("", "fixed"),
		result("fixed", "broken once", true),
		...chatter(7),
		assistant("", "p", "q"),
		result("p", "kept p"),
		result("q", "kept q"),
		user("last question"),
		assistant("", "again"),
		result("again", "ok"),
	];
	// The later success of the same command resolves the error, although it stays behind the cut.
	const retry = logged.findLast((m) => m.role === "assistant") as Extract<Message, { role: "assistant" }>;
	retry.content = [{ type: "toolCall", id: "again", name: "bash", arguments: { command: "run fixed" } }];
	const view = context(logged);
	const request = [...logged];
	const p = request.findIndex((m) => m.role === "toolResult" && m.toolCallId === "p");
	[request[p], request[p + 1]] = [request[p + 1] as Message, request[p] as Message];
	const scope = loadScope({ ...view, messages: request }, request, model, small, false);
	const { view: after, added } = advance(scope, 1);
	assert.equal(added[0]?.trigger, "fallback-cut");
	const out = render(request, after);
	assertPaired(out);
	assert.ok(out.includes(system));
	const kept = out.flatMap((m) => (m.role === "toolResult" ? [m.toolCallId] : []));
	assert.deepEqual(kept, ["q", "p", "again"]);
	const text = cutText(added[0]);
	for (const n of [2, 3, 4]) assert.match(text, new RegExp(`failure ${n}`));
	// The fourth error is not quoted any more, but still named.
	assert.match(text, /## Other tool errors not seen resolved, by entryId\n7\n/);
	assert.doesNotMatch(text, /broken once/);
});

it("keeps the call of a result when the provider reuses call IDs", () => {
	const messages = [
		user("goal"),
		assistant(long),
		assistant("", "c0"),
		user("steer"),
		result("c0", "first result"),
		assistant(long),
		assistant("", "c0"),
		result("c0", "second result"),
		user("last question"),
	];
	// The chapter ends between the first call and its result.
	const scope = { ...loadScope(context(messages), messages, model, small, false), chapters: [card(1, 4)] };
	const { view, added } = advance({ ...scope, maxContext: 7_600 }, 1);
	assert.equal(added[0]?.kind === "handoff" && added[0].firstKeptEntryId, "3");
	const out = render(messages, view);
	assertPaired(out);
	assert.match(JSON.stringify(out), /first result/);
});

it("keeps preparing chapters while an undone cut holds further cuts", () => {
	const messages = [user("goal"), ...chatter(8), user("last question")];
	const scope = { ...loadScope(context(messages), messages, model, small, false), maxContext: 45_000 };
	const { total } = project(scope).tokens;
	assert.ok(total > 0.5 * scope.maxContext && total < 0.9 * scope.maxContext);
	const cut = { kind: "prune", id: "u", tokensBefore: total, pruned: [] } as unknown as CutRecord;
	const { added, chunk } = advance({ ...scope, cuts: [cut], undone: new Set(["u"]) }, 1);
	assert.deepEqual(added, []);
	assert.ok(chunk);
});

const crowded = () => [
	user("goal: serve the app on port 7"),
	...Array.from({ length: 30 }, (_, i) => [
		user(`request ${i} ${"detail ".repeat(600)}`),
		assistant(long, `c${i}`),
		result(`c${i}`, `failure ${i} ${"trace ".repeat(400)}`, true),
	]).flat(),
	user("correction: use port 8, not 7"),
	assistant(long),
	user("latest: run the port test"),
];
for (const window of [32_000, 64_000]) {
	it(`fits a handoff into a ${window} window and keeps the latest message and the correction`, () => {
		const engine = Object.assign(new Engine(() => undefined), { config: resolveConfig() });
		const target = { id: "claude-test", provider: "p", contextWindow: window, maxTokens: 4_000 } as Model<Api>;
		const messages = crowded();
		const state = engine.state(1 as ConversationId);
		const options = { state, required: 0, now: 1, cacheCold: false };
		const { output, check, limit } = engine.build(context(messages), messages, target, options);
		assert.ok(check.fits, `${check.tokens} of ${limit}`);
		const sent = JSON.stringify(output);
		assert.match(sent, /latest: run the port test/);
		assert.match(sent, /correction: use port 8, not 7/);
		assertPaired(output);
	});
}

it("changes nothing for the working budgets of 272k and 400k windows", () => {
	const messages = crowded();
	const scope = loadScope(context(messages), messages, model, resolveConfig(), false);
	for (const maxContext of [252_000, 380_000]) {
		assert.deepEqual(fitToBudget(scope.config, maxContext), scope.config);
		const unlimited = fallbackText({ ...scope, maxContext: Number.POSITIVE_INFINITY });
		assert.equal(fallbackText({ ...scope, maxContext }), unlimited);
	}
});

it("says on the card which messages the historian read only in part", async () => {
	const config = resolveConfig({ historian: { chunkTokens: 4_000 } });
	const entry = (id: string, kind: "user" | "tool-result", chars: number) =>
		({ id, parentId: null, timestamp: 0, kind, text: "x".repeat(chars) }) as const;
	const entries = [entry("1", "user", 10_000), entry("2", "tool-result", 20_000), entry("3", "user", 100)];
	const cal = createCalibration();
	const chunk = selectNextChapterChunk({
		entries,
		chapters: [],
		protectedTailIds: new Set(),
		config,
		cal,
		flush: true,
	});
	assert.ok(chunk);
	const target = { id: "claude-test", provider: "p", contextWindow: 200_000, maxTokens: 8_000 } as Model<Api>;
	const streamSimple = () => ({ result: async () => fauxAssistantMessage([fauxText("- card")]) });
	const run = { config, cal, streamSimple: streamSimple as never };
	const written = await runChapterCall(run, target, chunk);
	assert.match(written.text, /^- card\nPartly covered, entryId 1: .*history_read/);
	const whole = await runChapterCall(run, target, { ...chunk, partialIds: [] });
	assert.equal(whole.text, "- card");
});

it("keeps the tail a forced pass asks for, and prunes before it hands off", () => {
	const bulk = (n: number) => assistant(`turn ${n} ${"w".repeat(14_000)}`);
	const messages = [user("goal"), ...Array.from({ length: 40 }, (_, i) => bulk(i)), user("last question")];
	const scope = loadScope(context(messages), messages, model, resolveConfig(), false);
	// About 157k tokens against a forced budget of 150k.
	const forced = { ...scope, maxContext: 150_000, realPressure: 0.1 };
	const kept = (tailShare: number | undefined) => {
		const { view } = advance({ ...forced, tailShare }, 1);
		return view.tokens.assistant;
	};
	assert.ok(kept(undefined) <= 60_000, String(kept(undefined)));
	assert.ok(kept(0.7) > 90_000 && kept(0.7) <= 105_000, String(kept(0.7)));
	assert.ok(kept(0.1) <= 15_000, String(kept(0.1)));
	// The historian still prepares from the normal tail, or a forced pass would leave it nothing to summarize.
	const roomy = { ...scope, maxContext: Math.floor(project(scope).tokens.total / 0.6) };
	const tailOfChunk = (tailShare: number | undefined) =>
		nextStep(project({ ...roomy, tailShare }), 1).chunk?.protectedTailIds;
	assert.deepEqual(tailOfChunk(0.7), tailOfChunk(undefined));
	assert.ok(tailOfChunk(0.7));

	// Small old output is not worth a cache rewrite below the limit, but in a forced pass it spares a handoff.
	const outputs = Array.from({ length: 10 }, (_, i) => `c${i}`);
	const tools = [
		user("goal"),
		...outputs.flatMap((id) => [assistant("", id), result(id, "x".repeat(4_000))]),
		assistant("w".repeat(360_000)),
		user("last question"),
		assistant("on it"),
	];
	const base = loadScope(context(tools), tools, model, resolveConfig({ tailTokens: 500, tailTurns: 1 }), false);
	const total = project(base).tokens.total;
	const tight = { ...base, maxContext: Math.floor(total / 0.96), realPressure: 0.1 };
	assert.deepEqual(
		advance(tight, 1).added.map((cut) => cut.trigger),
		["fallback-cut"],
	);
	assert.deepEqual(
		advance({ ...tight, tailShare: 0.7 }, 1).added.map((cut) => cut.trigger),
		["warm-prune"],
	);
});

it("hands off in a later forced pass when the step cuts leave a request that does not fit", () => {
	// The check counts what the estimate does not see: 30,000 tokens more, and ten times the current work. So the step
	// cut alone always looks enough to the estimate, at every lowered budget, and never fits.
	const tokens = (list: readonly Message[]) => Math.ceil(measure(list).bytes * 0.28);
	const dense = (m: Message) => m.role === "assistant" && JSON.stringify(m).includes("current zzz");
	const engine = Object.assign(new Engine(() => undefined), {
		config: resolveConfig(),
		counter: (list: readonly Message[]) => tokens(list) + 9 * tokens(list.filter(dense)) + 30_000,
	});
	const target = { id: "claude-test", provider: "p", contextWindow: 64_000, maxTokens: 4_000 } as Model<Api>;
	const bulk = (name: string, tokens: number) => assistant(`${name} ${"w".repeat(tokens / 0.28)}`);
	const current = assistant(`current ${"z".repeat(1_500 / 0.28)}`);
	const messages = [user("goal"), bulk("finished", 28_000), current, user("next"), assistant("on it")];
	const logged = context(messages);
	const finished: ChapterCard = {
		...card(2, 2),
		steps: [{ title: "A", state: "completed", fromEntryId: "2", toEntryId: "2" }],
	};
	const chapter = { kind: "roamkit.context.chapter", id: 6, data: finished } as unknown as EntryRecord;
	const view = { ...logged, entries: [...logged.entries, chapter], contributions: [...logged.contributions, []] };
	const options = { state: engine.state(1 as ConversationId), required: 0, now: 1, cacheCold: false };
	const { added, check, limit } = engine.build(view, messages, target, options);
	assert.ok(check.fits, `${check.tokens} of ${limit}`);
	assert.ok(
		added.some((cut) => cut.kind === "handoff"),
		String(added.map((cut) => cut.trigger)),
	);
});

it("shrinks the handoff text when no tail alone lets the request fit beside large instructions", () => {
	const engine = Object.assign(new Engine(() => undefined), { config: resolveConfig() });
	const target = { id: "claude-test", provider: "p", contextWindow: 64_000, maxTokens: 4_000 } as Model<Api>;
	const system = { role: "system", content: "i".repeat(74_000), timestamp: ++clock } as Message;
	const turns = Array.from({ length: 30 }, (_, i) => [
		user(`request ${i} ${"detail ".repeat(200)}`),
		assistant("done ".repeat(100)),
	]);
	const messages = [system, ...turns.flat(), user("latest: run the port test")];
	const options = { state: engine.state(1 as ConversationId), required: 0, now: 1, cacheCold: false };
	const { output, check, limit } = engine.build(context(messages, [system]), messages, target, options);
	assert.ok(check.fits, `${check.tokens} of ${limit}`);
	assert.match(JSON.stringify(output), /latest: run the port test/);
});

it("keeps a long tail in a lowered budget when the passes before it only pruned", () => {
	const tokens = (list: readonly Message[]) => Math.ceil(measure(list).bytes * 0.28);
	const engine = Object.assign(new Engine(() => undefined), {
		config: resolveConfig(),
		counter: (list: readonly Message[]) => tokens(list) + 135_000,
	});
	const target = { id: "claude-test", provider: "p", contextWindow: 200_000, maxTokens: 4_000 } as Model<Api>;
	// Half tool output, which a prune takes and which alone brings the estimate below every lowered budget of scale 1.
	const rounds = Array.from({ length: 20 }, (_, i) => [
		assistant(`turn ${i} ${"w".repeat(2_700 / 0.28)}`, `c${i}`),
		result(`c${i}`, "x".repeat(2_700 / 0.28)),
	]);
	const messages = [user("goal"), ...rounds.flat(), user("next"), assistant("on it")];
	const options = { state: engine.state(1 as ConversationId), required: 0, now: 1, cacheCold: false };
	const { view, check, limit } = engine.build(context(messages), messages, target, options);
	assert.ok(check.fits, `${check.tokens} of ${limit}`);
	assert.ok(view.tokens.assistant > 15_000, String(view.tokens.assistant));
});
