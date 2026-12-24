import assert from "node:assert/strict";
import { it } from "node:test";
import type { Api, ContextView, EntryRecord, Message, Model } from "@earendil-works/pi-roam/v1/worker";
import { modelFamily, selectHistorianModels, selectNextChapterChunk } from "../src/historian.ts";
import { resolveConfig, resolveMaxContext } from "../src/policy.ts";
import { PI_CONTEXT_SCHEMA_VERSION as version } from "../src/types.ts";
import { advance, loadScope, render } from "../src/view.ts";

const model = { id: "gpt-test", provider: "opaque-roam-key", contextWindow: 272000 };
function context(messages: Message[]): ContextView {
	const entries = messages.map(
		(m, i) => ({ kind: `pi.${m.role}`, id: i + 1, conversationId: 1, model: [m] }) as unknown as EntryRecord,
	);
	return { head: undefined, entries, contributions: entries.map((e) => e.model!), messages };
}
const user = (content: string): Message => ({ role: "user", timestamp: 0, content });
const assistant = (text: string): Message =>
	({ role: "assistant", content: [{ type: "text", text }], timestamp: 0 }) as Message;
const result = (toolCallId: string, text: string, isError = false): Message => ({
	role: "toolResult",
	content: [{ type: "text", text }],
	toolCallId,
	toolName: "bash",
	timestamp: 0,
	isError,
});
const config = resolveConfig();
it("resolves family ceilings on an opaque Radius provider; does not leave that provider for summaries", () => {
	for (const [id, window, expected] of [
		["gpt-test", 1050000, 272000],
		["claude-test", 1000000, 400000],
		["claude-test", 400000, 380000],
		["gpt-test", 272000, 252000],
		["other", 1000000, 254000],
		["claude-test", 200000, 180000],
	] as const)
		assert.equal(resolveMaxContext(config, modelFamily({ ...model, id }), window), expected);
	const sessionModel = model as Model<Api>;
	const other = { ...model, id: "gpt-6-luna", provider: "other" } as Model<Api>;
	const light = { ...model, id: "gpt-5.4-mini" } as Model<Api>;
	assert.deepEqual(selectHistorianModels({ sessionModel, availableModels: [other, light], config }), [
		light,
		sessionModel,
	]);
});
it("cold prune, retained errors and tail, undo cooldown, identity of unchanged messages", () => {
	const messages = [
		user("goal"),
		...Array.from({ length: 35 }, (_, i) => result(String(i), "x".repeat(10000))),
		result("err", "oops".repeat(1000), true),
		user("recent"),
		user("last"),
	];
	const c = context(messages);
	const scope = loadScope(c, messages, model, config, true);
	const { view, added } = advance(scope, 1);
	assert.equal(added.length, 1);
	assert.equal(added[0].trigger, "cold-prune");
	const out = render(messages, view);
	assert.equal(out[0], messages[0]);
	assert.match(JSON.stringify(out[1]), /pruned/);
	assert.equal(out.at(-3), messages.at(-3));
	assert.equal(out.at(-4), messages.at(-4));
	assert.equal(advance({ ...scope, cacheCold: false }, 1).added.length, 0);
	const undo = advance({ ...scope, cuts: added, undone: new Set([added[0].id]) }, 2);
	assert.equal(undo.added.length, 0);
	assert.equal(render(messages, undo.view)[1], messages[1]);
});
it("historian uses raw material once; fallback and chapter swaps preserve system changes, notebook, request and paired tools", () => {
	const system: Message = { role: "system", content: "policy", timestamp: 0 };
	const patch: Message = { role: "system", content: "", sections: { test: "new" }, timestamp: 1 };
	const call = {
		role: "assistant",
		content: [{ type: "toolCall", id: "a", name: "bash", arguments: { command: "echo test" } }],
		timestamp: 21,
	} as unknown as Message;
	const messages = [
		system,
		user("original goal"),
		assistant("earlier work ".repeat(6500)),
		patch,
		user("next task"),
		call,
		result("a", "ok"),
		user("last question"),
	];
	const cfg = resolveConfig({ maxContextTokens: 24000, tailTokens: 1000, tailTurns: 2 });
	const scope = {
		...loadScope(context(messages), messages, model, cfg, false),
		notebook: { content: "note", bytes: 4, updatedAt: 2 },
	};
	const { view, added } = advance(scope, 1);
	assert.equal(added[0].trigger, "fallback-cut");
	const out = render(messages, view);
	assert.equal(out[0], system);
	assert.ok(out.includes(patch));
	assert.deepEqual(out.slice(-4), messages.slice(-4));
	assert.match(JSON.stringify(out[1]), /original goal.*note/);
	const card = {
		id: "chapter",
		fromEntryId: "2",
		toEntryId: "3",
		text: "card content",
		timestamp: 1,
		tokens: 10,
		version,
		modelKey: "same",
	} as const;
	const swap = advance({ ...scope, chapters: [card] }, 2);
	assert.equal(swap.added[0].trigger, "swap-handoff");
	assert.match(JSON.stringify(render(messages, swap.view)[1]), /card content/);
	const chunk = selectNextChapterChunk({ ...scope, chapters: [card], protectedTailIds: new Set(["8"]), flush: true });
	assert.ok(chunk);
	assert.doesNotMatch(chunk.text, /card content|earlier work/);
});
