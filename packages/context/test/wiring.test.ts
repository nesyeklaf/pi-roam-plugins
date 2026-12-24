import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	type Api,
	type Conversation,
	type ConversationId,
	fauxAssistantMessage,
	fauxText,
	type Model,
	type Models,
} from "@earendil-works/pi-roam/v1/worker";
import { Engine } from "../src/engine.ts";
import { artifacts } from "../src/log.ts";
import { createCalibration } from "../src/policy.ts";
import { loadLog, sentChapters } from "../src/record.ts";
import type { LogEntry } from "../src/types.ts";
import type { View } from "../src/view.ts";

it("commits a chapter and restores the budget after a restart; a reset stops the next call", async () => {
	const t = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [] }, ctx);
		try {
			h.respond([fauxAssistantMessage([fauxText("ok")])]);
			assert.equal((await h.ask("hello", ctx)).status, "done");
			const conv = await (await h.harness(ctx)).durable.root(ctx);
			const ref = (await conv.agent(ctx)).model;
			assert.ok(ref);
			const model = { provider: ref.provider, id: ref.modelId, contextWindow: 200_000, maxTokens: 8_000 };
			let calls = 0;
			const models = {
				getModels: () => [],
				streamSimple: () => {
					calls++;
					return { result: async () => fauxAssistantMessage([fauxText("- card")]) };
				},
			} as unknown as Models;
			const engine = new Engine(() => undefined);
			const state = engine.state(conv.id);
			const head = (await conv.context(ctx)).head?.id;
			state.head = head;
			state.model = model;
			const entries: LogEntry[] = [
				{ id: "1", parentId: null, timestamp: 0, kind: "assistant", text: "x".repeat(2_000) },
			];
			const chunk = { entries, chapters: [], protectedTailIds: new Set<string>(), flush: true };
			const input = { ...chunk, config: engine.config, cal: createCalibration() };
			const settle = async () => {
				await state.historian.inFlight;
				await state.pending;
				await state.pending;
			};
			engine.schedule(state, conv, models, model as Model<Api>, input, "c1");
			await settle();
			assert.equal(calls, 1);
			assert.equal(artifacts((await conv.context(ctx)).entries, head).chapters.length, 1);
			const saved = await loadLog(conv, ctx);
			assert.equal(saved?.budget?.attempts, 1);
			assert.equal(saved.log.candidates, 1);
			assert.equal(saved.log.events.at(-1)?.type, "committed");

			await conv.reset(undefined, ctx);
			const restarted = new Engine(() => undefined);
			const fresh = restarted.state(conv.id);
			await restarted.restore(fresh, conv, ctx);
			assert.equal(fresh.historian.budget.attempts, 1);
			// Scheduled for the branch before the reset.
			fresh.head = head;
			fresh.model = model;
			restarted.schedule(fresh, conv, models, model as Model<Api>, input, "c1");
			await fresh.historian.inFlight;
			await fresh.pending;
			assert.equal(calls, 1);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});

it("counts only the cards whose text was sent, once, and only for an answered request", () => {
	const card = (id: string, text: string) => ({ id, text });
	const handoff = { handoffText: "handoff\n- shown", chapterIds: ["a", "b"] };
	const view = { handoff, chapters: [card("a", "- shown"), card("b", "- omitted")] } as unknown as View;
	const ids = sentChapters(view, [{ role: "user", timestamp: 0, content: handoff.handoffText }]);
	assert.deepEqual(ids, ["a"]);
	assert.deepEqual(sentChapters(view, []), []);
	const engine = new Engine(() => undefined);
	const state = engine.state(1 as ConversationId);
	state.conv = { id: 1, commit: async () => {} } as unknown as Conversation;
	const answer = (stopReason: "stop" | "error") => {
		state.request = { key: "p/m", chars: 1, images: 0, task: 1, head: undefined, chapters: ids };
		engine.response(fauxAssistantMessage([], { stopReason }), {
			taskId: 1,
			conversationId: 1,
			now: () => 0,
		} as never);
		return state.log.used;
	};
	assert.deepEqual([answer("error"), answer("stop"), answer("stop")], [0, 1, 1]);
});
