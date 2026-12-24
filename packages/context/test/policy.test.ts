import assert from "node:assert/strict";
import { it } from "node:test";
import type { ContextView, EntryRecord, Message } from "@earendil-works/pi-roam/v1/worker";
import { DEFAULT_CONFIG, decideAction, resolveConfig, resolveMaxContext } from "../src/policy.ts";
import { advance, loadScope, render } from "../src/view.ts";

const config = resolveConfig();
const action = (visibleTokens: number, maxContext: number, prunableSavings = 0) =>
	decideAction({ visibleTokens, maxContext, prunableSavings, cacheCold: false, config, historianReady: false }).action;

it("starts preparing chapters at half the working budget for Claude and GPT", () => {
	for (const [provider, window, start] of [
		["anthropic", 400_000, 190_000],
		["openai", 272_000, 126_000],
	] as const) {
		const max = resolveMaxContext(config, provider, window);
		assert.deepEqual([action(start - 1, max), action(start, max)], ["none", "prepare-historian"]);
	}
	// Prunable output that is not pruned yet is still part of the request.
	assert.equal(action(260_000, 380_000, 80_000), "prepare-historian");
});

it("leaves the pruning, swap and fallback thresholds unchanged", () => {
	const { coldPruneMinTokens, coldPruneMinSavings, warmPruneRatio, warmHardPressureRatio } = DEFAULT_CONFIG;
	assert.deepEqual(
		[coldPruneMinTokens, coldPruneMinSavings, warmPruneRatio, warmHardPressureRatio],
		[80_000, 20_000, 0.65, 0.85],
	);
	const { warmBreakEvenMultiplier, warmHardPressureMinSavings, historianSwapRatio, fallbackCutRatio } = DEFAULT_CONFIG;
	assert.deepEqual(
		[warmBreakEvenMultiplier, warmHardPressureMinSavings, historianSwapRatio, fallbackCutRatio],
		[1.25, 30_000, 0.9, 0.95],
	);
});

it("prepares without changing the main request below the swap limit", () => {
	// About 224000 estimated tokens of chat: over half of Claude's budget, far below 90%.
	const messages = Array.from(
		{ length: 40 },
		() => ({ role: "assistant", content: [{ type: "text", text: "x".repeat(20_000) }], timestamp: 0 }) as Message,
	);
	const entries = messages.map(
		(m, i) => ({ kind: `pi.${m.role}`, id: i + 1, conversationId: 1, model: [m] }) as unknown as EntryRecord,
	);
	const context: ContextView = { head: undefined, entries, contributions: entries.map((e) => e.model!), messages };
	const model = { id: "claude-test", provider: "key", contextWindow: 400_000 };
	const { view, added, chunk } = advance(loadScope(context, messages, model, config, false), 1);
	assert.equal(added.length, 0);
	assert.ok(chunk);
	assert.deepEqual(render(messages, view), messages);
});

it("reads the model order per provider, a single id as a list of one, later layers over earlier ones", () => {
	const file = { historian: { modelByProvider: { a: "one", b: ["two", "", "three"], c: [], d: 4 as never } } };
	assert.deepEqual(resolveConfig(file).historian.modelByProvider, { a: ["one"], b: ["two", "three"] });
	const stored = { historian: { modelByProvider: { a: ["four", "five"] } } };
	assert.deepEqual(resolveConfig(file, stored).historian.modelByProvider, {
		a: ["four", "five"],
		b: ["two", "three"],
	});
});
