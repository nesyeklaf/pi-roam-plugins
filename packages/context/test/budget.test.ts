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
	// After a cut the older part is smaller than what was counted: the measured density estimates it.
	const reduced = [messages[1]!, messages[2]!];
	assert.equal(providerCount(view, reduced, claude)!.source, "provider-usage");
	const calibrated = providerCount(view, reduced, claude, 0.3)!;
	assert.equal(calibrated.source, "calibrated");
	assert.ok(calibrated.tokens < 200);
});

it("drops the provider's count after an undo and before the newest head", () => {
	const { messages, view } = branch(340_000);
	const row = (id: number, kind: string, data: unknown) =>
		({ id, kind, data, conversationId: 1 }) as unknown as ContextView["entries"][number];
	const undone = {
		...view,
		entries: [...view.entries, row(9, "roamkit.context.undo", {})],
		contributions: [...view.contributions, []],
	};
	assert.equal(providerCount(undone, messages, claude), undefined);
	const compacted = { ...view, head: row(5, "pi.compaction", {}) };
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
