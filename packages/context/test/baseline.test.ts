// Task 1.3: the 0.1.0 counterexample on the current code, and the GPT control that must stay untouched.
import assert from "node:assert/strict";
import { it } from "node:test";
import { resolveConfig } from "../src/policy.ts";
import { advance, loadScope, project, render } from "../src/view.ts";
import { contextOf, counterexample, gptLowPressure } from "./fixtures.ts";

for (const withChapter of [true, false]) {
	it(`falls back near 406,822 estimated tokens ${withChapter ? "despite an ineffective" : "without a"} chapter`, () => {
		const { model, messages, prune, chapter } = counterexample();
		const base = loadScope(contextOf(messages), messages, model, resolveConfig(), false);
		const scope = { ...base, cuts: [prune], chapters: withChapter ? [chapter] : [] };
		const before = project(scope).tokens.total;
		assert.equal(scope.maxContext, 380_000);
		assert.ok(Math.abs(before - 406_822) <= 5, String(before));
		const { view, added } = advance(scope, 1);
		assert.deepEqual(
			added.map((cut) => cut.trigger),
			["fallback-cut"],
		);
		assert.ok(view.tokens.total < 0.5 * scope.maxContext, String(view.tokens.total));
		assert.match(JSON.stringify(render(messages, view)), /correction: use port 8/);
	});
}

it("leaves a low-pressure GPT request unchanged, with a warm and a cold cache", () => {
	const { model, messages } = gptLowPressure();
	for (const cold of [false, true]) {
		const scope = loadScope(contextOf(messages), messages, model, resolveConfig(), cold);
		assert.equal(scope.maxContext, 252_000);
		const { view, added } = advance(scope, 1);
		assert.deepEqual(added, []);
		const out = render(messages, view);
		assert.equal(out.length, messages.length);
		for (const [i, message] of out.entries()) assert.equal(message, messages[i]);
	}
});
