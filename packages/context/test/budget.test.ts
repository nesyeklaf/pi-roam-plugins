// Task 3.1: reduction pressure on the working budget, and the separate check that admits a request.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import type { Api, ContextView, Message, Model } from "@earendil-works/pi-roam/v1/worker";
import { assess, providerCount, requiredOutput, sendLimit, tokenBound } from "../src/budget.ts";
import { Engine } from "../src/engine.ts";
import { resolveConfig, resolveMaxContext } from "../src/policy.ts";
import { COLD_COUNTS, contextOf } from "./fixtures.ts";

const config = resolveConfig();
const claude = { id: "claude-test", provider: "p", contextWindow: 400_000, maxTokens: 64_000 } as Model<Api>;
const gpt = { id: "gpt-test", provider: "p", contextWindow: 272_000, maxTokens: 64_000 } as Model<Api>;
const user = (content: string): Message => ({ role: "user", timestamp: 0, content });
const answer = (input: number, model = claude) =>
	({
		role: "assistant",
		timestamp: 0,
		provider: model.provider,
		model: model.id,
		stopReason: "stop",
		content: [{ type: "text", text: "ok" }],
		usage: { input, output: 2, cacheRead: 0, cacheWrite: 0 },
	}) as unknown as Message;

it("takes the reserve off the window once, or the required output when it is larger", () => {
	for (const [window, family, working, limit, large] of [
		[400_000, "anthropic", 380_000, 380_000, 336_000],
		[272_000, "openai", 252_000, 252_000, 208_000],
		[100_000, "anthropic", 80_000, 80_000, 36_000],
		[15_000, "anthropic", 0, 0, 0],
		[1_000_000, "anthropic", 400_000, 400_000, 400_000],
	] as const) {
		assert.equal(resolveMaxContext(config, family, window), working);
		assert.equal(sendLimit(config, family, window), limit);
		assert.equal(sendLimit(config, family, window, 17_408), limit, "within the reserve");
		assert.equal(sendLimit(config, family, window, 64_000), large);
	}
	assert.equal(sendLimit(config, "anthropic", Number.NaN), 0);
	assert.equal(requiredOutput(undefined, "high"), 0);
	assert.equal(requiredOutput({ maxTokens: 64_000 }, "off"), 64_000);
	assert.equal(requiredOutput({ thinkingBudgets: { high: 30_000 } }, "xhigh"), 31_024);
	assert.equal(requiredOutput({ thinkingBudgets: { high: 30_000 } }, "off"), 0);
});

it("counts system text, tool definitions, arguments, results and images", () => {
	const base = tokenBound([user("go")]);
	const grows = (message: unknown, by: number) =>
		assert.ok(tokenBound([user("go"), message as Message]) >= base + by, JSON.stringify(message).slice(0, 80));
	const big = "a".repeat(20_000);
	grows({ role: "system", content: "", sections: { rules: big } }, 10_000);
	grows({ role: "system", content: "", toolsAdded: [{ name: "t", description: big, parameters: {} }] }, 10_000);
	grows({ role: "assistant", content: [{ type: "toolCall", id: "1", name: "bash", arguments: { big } }] }, 10_000);
	grows({ role: "toolResult", content: [{ type: "text", text: big }] }, 10_000);
	grows({ role: "user", content: [{ type: "image", data: "", mimeType: "image/png" }] }, 5_000);
	// Text alone fits, the whole request does not.
	const messages = [user("go"), { role: "system", content: "", sections: { rules: big } } as unknown as Message];
	assert.ok(assess({ messages: [user("go")], limit: 5_000, model: claude }).fits);
	assert.ok(!assess({ messages, limit: 5_000, model: claude }).fits);
});

it("lets a trustworthy count decide both cold pairs, and stops them without one", () => {
	for (const { estimate, verified, limit, send } of COLD_COUNTS) {
		const messages = [user("x".repeat(Math.round(estimate / 0.28)))];
		// A fresh engine is a restart; another model's measurements are a switch.
		const engine = new Engine(() => undefined);
		const state = engine.state(1 as never);
		state.density.set("p/claude-before", 0.01);
		state.calibrated.set("p/claude-before", { tokensPerChar: 0.18, samples: 3 });
		const build = () =>
			engine.build(contextOf(messages), messages, claude, { state, required: 0, now: 0, cacheCold: true });
		const unknown = build();
		assert.ok(Math.abs(unknown.view.tokens.total - estimate) <= 2);
		assert.deepEqual([unknown.check.source, unknown.check.fits, unknown.limit], ["bound", false, limit]);
		engine.counter = () => verified;
		assert.deepEqual(build().check, { tokens: verified, source: "counter", fits: send });
	}
	// The required output allowance lowers the limit under a count that fit before.
	const messages = [user("go")];
	const limit = sendLimit(config, "anthropic", claude.contextWindow, 64_000);
	assert.ok(!assess({ messages, limit, model: claude, counter: () => 345_000 }).fits);
});

it("admits a normal cold request well below the limit without any count", () => {
	// 150,000 estimated tokens.
	const messages = [user("x".repeat(535_000))];
	for (const model of [claude, gpt]) {
		const limit = sendLimit(config, model === claude ? "anthropic" : "openai", model.contextWindow);
		const check = assess({ messages: model === claude ? messages : [user("x".repeat(400_000))], limit, model });
		assert.deepEqual([check.source, check.fits], ["bound", true]);
	}
});

/** A branch whose last answered request the provider counted at `input` tokens, then one more input. */
function branch(input: number, next = "next") {
	const messages = [user("x".repeat(1_200_000)), answer(input), user(next)];
	return { messages, view: contextOf(messages) };
}

it("uses the provider's count of this model's last request after a restart, never another model's", () => {
	const { messages, view } = branch(340_000);
	const limit = 380_000;
	const same = assess({ messages, limit, model: claude, view });
	assert.deepEqual([same.source, same.fits], ["provider-usage", true]);
	assert.ok(same.tokens > 340_000 && same.tokens < 342_000, String(same.tokens));
	const switched = assess({ messages, limit, model: { ...claude, id: "claude-other" }, view });
	assert.deepEqual([switched.source, switched.fits], ["bound", false]);
	// Content the provider never saw is bounded, not scaled by what it did see.
	const huge = branch(340_000, "z".repeat(100_000));
	assert.ok(assess({ messages: huge.messages, limit, model: claude, view: huge.view }).tokens >= 390_000);
	// After a cut the older part is smaller than what was counted: a smaller estimate, best by density, replaces it.
	const reduced = [messages[1]!, messages[2]!];
	assert.equal(providerCount(view, reduced, claude)!.source, "bound");
	const calibrated = providerCount(view, reduced, claude, 0.3)!;
	assert.equal(calibrated.source, "calibrated");
	assert.ok(calibrated.tokens < 200);
});

it("drops the provider's count of requests before the newest head", () => {
	const { messages, view } = branch(340_000);
	const marker = { id: 5, kind: "pi.compaction", head: 2, data: {}, conversationId: 1 };
	const compacted = { ...view, head: marker as unknown as ContextView["entries"][number] };
	assert.equal(providerCount(compacted, messages, claude), undefined);
});

it("reduces again when the estimate fits but the bound does not", () => {
	// About 300,000 estimated tokens: below the 90% swap threshold, but not admissible without a count.
	const calls = Array.from({ length: 10 }, (_, i) => `c${i}`);
	const messages = [
		user("goal"),
		...calls.flatMap((id) => [
			{ role: "assistant", timestamp: 0, content: [{ type: "text", text: "a".repeat(107_000) }] } as Message,
			user(`continue ${id}`),
		]),
	];
	const engine = new Engine(() => undefined);
	const state = engine.state(1 as never);
	const result = engine.build(contextOf(messages), messages, claude, { state, required: 0, now: 0, cacheCold: false });
	assert.ok(result.added.length > 0);
	assert.ok(result.check.fits, JSON.stringify(result.check));
	assert.ok(tokenBound(messages) > 380_000);
});

it("keeps a normal request sendable on 32k and 64k windows, and stops what does not fit them", () => {
	for (const [window, limit] of [
		[32_000, 12_000],
		[64_000, 44_000],
	] as const) {
		const model = { ...claude, contextWindow: window } as Model<Api>;
		assert.equal(resolveMaxContext(config, "anthropic", window), limit);
		assert.equal(sendLimit(config, "anthropic", window), limit);
		// Half the limit by the planning estimate, and nothing counted yet.
		const normal = [user("x".repeat(Math.round((limit * 0.5) / 0.28)))];
		assert.ok(assess({ messages: normal, limit, model }).fits, `${window}`);
		assert.ok(!assess({ messages: [user("x".repeat(limit * 2))], limit, model }).fits, `${window}`);
		const engine = new Engine(() => undefined);
		const state = engine.state(1 as never);
		const built = engine.build(contextOf(normal), normal, model, { state, required: 0, now: 0, cacheCold: true });
		assert.deepEqual([built.limit, built.check.fits, built.added.length], [limit, true, 0]);
	}
});

it("turns the paid historian off when pi-context.json is broken, and only then or on request", (t) => {
	const home = mkdtempSync(join(tmpdir(), "context-home-"));
	const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
	t.after(() => {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		rmSync(home, { recursive: true, force: true });
	});
	Object.assign(process.env, { HOME: home, USERPROFILE: home });
	const file = join(home, ".pi", "agent", "pi-context.json");
	mkdirSync(join(home, ".pi", "agent"), { recursive: true });
	const load = (text?: string) => {
		rmSync(file, { recursive: true, force: true });
		if (text !== undefined) writeFileSync(file, text);
		const engine = new Engine(() => undefined);
		return [engine.config.historian.enabled, engine.settings.warning !== ""];
	};
	assert.deepEqual(load(), [true, false]);
	assert.deepEqual(load("{}"), [true, false]);
	assert.deepEqual(load('\uFEFF{"historian":{"enabled":false}}'), [false, false]);
	for (const broken of [
		'{"historian":{"enabled":false},}',
		"",
		"[]",
		"null",
		'{"historian":false}',
		'{"historian":{"enabled":"false"}}',
		'{"historian":{"modelByProvider":{"anthropic":[]}}}',
	])
		assert.deepEqual(load(broken), [false, true], broken);
	// Unreadable: a folder where the file should be.
	load();
	mkdirSync(file);
	const engine = new Engine(() => undefined);
	assert.equal(engine.config.historian.enabled, false);
	assert.match(engine.settings.warning, /historian is off/);
});

/** A log of messages and bookkeeping records, with entry IDs 1, 2, ... */
function logOf(...items: (Message | { kind: string; data: unknown })[]) {
	const entries = items.map((item, i) => {
		const row = "role" in item ? { kind: `pi.${item.role}`, data: {}, model: [item] } : item;
		return { ...row, id: i + 1, conversationId: 1 } as unknown as ContextView["entries"][number];
	});
	const contributions = items.map((item) => ("role" in item ? [item] : []));
	const messages = contributions.flat();
	return { head: undefined, entries, contributions, messages } satisfies ContextView;
}
const at = (timestamp: number, message: Message): Message => ({ ...message, timestamp });
const call = (i: number, name = "bash") =>
	at(i, {
		role: "assistant",
		content: [{ type: "toolCall", id: `c${i}`, name, arguments: {} }],
	} as unknown as Message);
const output = (i: number, text: string, ...more: unknown[]) =>
	({
		role: "toolResult",
		timestamp: i,
		toolCallId: `c${i}`,
		toolName: "bash",
		isError: false,
		content: [{ type: "text", text }, ...more],
	}) as Message;
const record = (kind: string, data: object) => ({ kind: `roamkit.context.${kind}`, data: { version: 2, ...data } });
const pruneCut = (...ids: string[]) =>
	record("cut", {
		kind: "prune",
		id: "p",
		trigger: "warm-prune",
		timestamp: 1,
		snapshotEntryId: ids.at(-1),
		tokensBefore: 1,
		tokensAfter: 1,
		pruned: ids.map((entryId) => ({ entryId, tokens: 3_000, reason: "old" })),
	});
/** `build` on a fresh engine, as after a restart. */
function built(view: ContextView, model: Model<Api>, setup: (engine: Engine) => void = () => {}, required = 0) {
	const engine = new Engine(() => undefined);
	setup(engine);
	const state = engine.state(1 as never);
	return engine.build(view, view.messages, model, { state, required, now: 0, cacheCold: false });
}

it("keeps the provider's count over a lower bound, and scales the bound once a reduction followed", () => {
	const old = user("x".repeat(320_000));
	const view = logOf(old, at(1, answer(250_000, gpt)), at(2, user("y".repeat(60_000))));
	const check = (messages: readonly Message[]) => assess({ messages, limit: 252_000, model: gpt, view });
	const whole = check(view.messages);
	assert.deepEqual([whole.source, whole.fits], ["provider-usage", false]);
	assert.ok(whole.tokens >= 280_000 && whole.tokens < 281_000, String(whole.tokens));
	assert.ok(tokenBound(view.messages) < 252_000, "the bound alone would have passed it");
	// A tiny reduction must not hand the decision to a bound this content has already exceeded.
	const trimmed = check([user("x".repeat(319_000)), ...view.messages.slice(1)]);
	assert.ok(!trimmed.fits, String(trimmed.tokens));
	assert.ok(check([user("short"), ...view.messages.slice(1)]).fits);
});

it("makes old images reducible after a switch to a model with a smaller window", () => {
	const image = { type: "image", data: "", mimeType: "image/png" };
	const shots = Array.from({ length: 50 }, (_, i) => i + 1);
	const results = logOf(
		user("goal"),
		...shots.flatMap((i) => [call(i), output(i, "s".repeat(100), image), at(i, user(`next ${i}`))]),
	);
	const users = logOf(
		user("goal"),
		...shots.flatMap((i) => [
			{ role: "user", timestamp: i, content: [{ type: "text", text: `shot ${i}` }, image] } as Message,
			at(i, answer(0, claude)),
		]),
	);
	for (const [view, kind] of [
		[results, "prune"],
		[users, "handoff"],
	] as const) {
		assert.ok(tokenBound(view.messages) > 252_000);
		const result = built(view, gpt);
		assert.ok(result.check.fits, JSON.stringify(result.check));
		assert.deepEqual(
			result.added.map((cut) => cut.kind),
			[kind],
		);
		const sent = JSON.stringify(result.output);
		assert.match(sent, kind === "prune" ? /history_read entryId=3\b/ : /entryId=\\?"2\\?"/);
	}
});

it("keeps the provider's count across an undo instead of handing off", () => {
	const view = logOf(
		user("x".repeat(1_000_000)),
		call(1),
		output(1, "r".repeat(12_000)),
		pruneCut("3"),
		at(2, answer(260_000)),
		record("undo", { timestamp: 2, undoneCutId: "p" }),
		at(3, user("next")),
	);
	const plain = built(view, claude);
	assert.deepEqual([plain.added.length, plain.check.fits, plain.check.source], [0, true, "provider-usage"]);
	assert.ok(plain.check.tokens > 260_000 && plain.check.tokens < 280_000, String(plain.check.tokens));
	// With the density this model showed, the restored output counts by that.
	const measured = built(view, claude, (e) => e.state(1 as never).density.set("p/claude-test", 0.25));
	assert.ok(measured.check.tokens < plain.check.tokens - 1_000, String(measured.check.tokens));
});

it("counts a shortened output once", () => {
	const rounds = Array.from({ length: 8 }, (_, i) => i + 1);
	const view = logOf(
		user("goal"),
		...rounds.flatMap((i) => [call(i), output(i, "line\n".repeat(8_000))]),
		at(9, answer(240_000)),
		at(10, user("next")),
	);
	const result = built(view, claude);
	assert.ok(JSON.stringify(result.output).length < 100_000, "the outputs are shortened");
	assert.equal(result.check.source, "provider-usage", "the request held them shortened already");
	assert.ok(result.check.tokens > 240_000 && result.check.tokens < 241_000, String(result.check.tokens));
	assert.equal(result.added.length, 0);
});

it("counts replacement text that the counted request already held only once", () => {
	const handoff = record("cut", {
		kind: "handoff",
		id: "h",
		trigger: "fallback-cut",
		timestamp: 1,
		snapshotEntryId: "3",
		firstKeptEntryId: "3",
		chapterIds: [],
		tokensBefore: 1,
		tokensAfter: 1,
		handoffText: "H".repeat(40_000),
	});
	const view = logOf(
		user("goal"),
		at(1, answer(0)),
		at(2, user("kept")),
		handoff,
		at(3, answer(200_000)),
		at(4, user("next")),
	);
	const result = built(view, claude);
	assert.ok(result.check.tokens < 200_100, String(result.check.tokens));
	// Any replacement, also a kind this file does not know: it is whatever rendering the older log gives.
	const card = at(5, user("C".repeat(40_000)));
	const messages = [...view.messages, card];
	const known = providerCount(view, messages, claude, undefined, (then) => [...then.messages, card])!;
	assert.ok(known.tokens < 200_100, String(known.tokens));
	assert.ok(providerCount(view, messages, claude)!.tokens > 220_000);
});

it("judges a request by the output its settings require", () => {
	const view = logOf(user("go"));
	const counted = (engine: Engine) => {
		engine.counter = () => 345_000;
	};
	const plain = built(view, claude, counted);
	assert.deepEqual([plain.limit, plain.check.fits], [380_000, true]);
	const large = built(view, claude, counted, 64_000);
	assert.deepEqual([large.limit, large.check.fits], [336_000, false]);
});

it("measures the density from an answered request and estimates a reduced one with it", () => {
	const view = logOf(
		user("goal"),
		call(1),
		output(1, "r".repeat(12_000)),
		at(2, answer(300_000)),
		pruneCut("3"),
		at(3, user("next")),
	);
	const unmeasured = built(view, claude);
	assert.equal(unmeasured.check.source === "calibrated", false);
	const measured = built(view, claude, (engine) => {
		const state = engine.state(1 as never);
		const request = { key: "p/claude-test", task: 7, images: 0, chars: 1_000, chapters: [], bytes: 1_000 };
		state.request = { ...request, head: undefined };
		const usage = { input: 300, output: 1, cacheRead: 0, cacheWrite: 0 };
		const api = { conversationId: 1, taskId: 7, now: () => 0 };
		engine.response({ stopReason: "stop", usage } as never, api as never);
		assert.equal(state.density.get("p/claude-test"), 0.3);
	});
	assert.equal(measured.check.source, "calibrated");
	assert.ok(measured.check.tokens < 1_000, String(measured.check.tokens));
});

it("tells a forced reduction how full the budget really is", () => {
	const turns = (n: number, size: number) =>
		Array.from({ length: n }, (_, i) => [
			at(i, { role: "assistant", content: [{ type: "text", text: "a".repeat(size) }] } as Message),
			at(i, user(`continue ${i}`)),
		]).flat();
	const pressure = (result: ReturnType<typeof built>) => (result.view as { realPressure?: number }).realPressure;
	// Only a model switch: the new model has counted nothing, and the estimate is about 80% of its budget.
	const switched = built(logOf(user("goal"), ...turns(8, 90_000)), gpt);
	assert.ok(switched.added.length > 0 && switched.check.fits);
	assert.ok(pressure(switched)! < 0.95 && pressure(switched)! > 0.7, String(pressure(switched)));
	// The provider's own count says the budget is full.
	const counted = logOf(
		user("goal"),
		...turns(8, 90_000),
		at(20, answer(251_000, gpt)),
		at(21, user("n".repeat(60_000))),
	);
	const full = built(counted, gpt);
	assert.ok(full.added.length > 0 && full.check.fits, JSON.stringify(full.check));
	assert.ok(pressure(full)! > 1, String(pressure(full)));
});

/** `n` answered turns that together estimate at `total` tokens. */
const turnsOf = (n: number, total: number, from = 0) =>
	Array.from({ length: n }, (_, i) => [
		at(from + i, {
			role: "assistant",
			content: [{ type: "text", text: "a".repeat(Math.round(total / 0.28 / n)) }],
		} as Message),
		at(from + i, user(`continue ${i}`)),
	]).flat();

it("keeps as long a tail as still passes after a switch to another model", () => {
	const sonnet = { ...claude, id: "claude-other" } as Model<Api>;
	for (const [model, total, atLeast] of [
		[gpt, 200_000, 80_000],
		[sonnet, 260_000, 130_000],
	] as const) {
		const result = built(logOf(user("goal"), ...turnsOf(100, total)), model);
		assert.ok(result.check.fits, JSON.stringify(result.check));
		assert.deepEqual(
			result.added.map((cut) => cut.kind),
			["handoff"],
		);
		assert.ok(result.view.tokens.total > atLeast, String(result.view.tokens.total));
	}
});

it("prunes without a handoff when the prune alone passes the check", () => {
	const image = { type: "image", data: "", mimeType: "image/png" };
	const shots = Array.from({ length: 50 }, (_, i) => [call(i), output(i, "s".repeat(100), image)]).flat();
	const view = logOf(user("goal"), ...shots, ...turnsOf(40, 130_000, 100));
	const result = built(view, gpt);
	assert.ok(result.check.fits, JSON.stringify(result.check));
	assert.deepEqual(
		result.added.map((cut) => cut.kind),
		["prune"],
	);
});

it("does not price text that an undo restores at the density of a screenshot session", () => {
	const image = { type: "image", data: "", mimeType: "image/png" };
	const view = logOf(
		{ role: "user", timestamp: 0, content: Array.from({ length: 40 }, () => image) } as unknown as Message,
		call(1),
		output(1, "r".repeat(12_000)),
		pruneCut("3"),
		at(2, answer(91_500)),
		record("undo", { timestamp: 2, undoneCutId: "p" }),
		at(3, user("next")),
	);
	// 40 screenshots and little text: about 40 tokens per byte.
	const result = built(view, claude, (e) => e.state(1 as never).density.set("p/claude-test", 40));
	assert.deepEqual([result.added.length, result.check.fits], [0, true]);
	assert.ok(result.check.tokens < 100_000, String(result.check.tokens));
});

it("does not replace the provider's count with a density estimate while nothing was reduced", () => {
	const view = logOf(user("x".repeat(100_000)), at(1, answer(300_000)), at(2, user("next")));
	// Measured on another request, such as one that ended in an error.
	const check = providerCount(view, view.messages, claude, 0.01)!;
	assert.equal(check.source, "provider-usage");
	assert.ok(check.tokens >= 300_000, String(check.tokens));
});
