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
	type HookApi,
	type Model,
	type Models,
} from "@earendil-works/pi-roam/v1/worker";
import { Engine } from "../src/engine.ts";
import { artifacts } from "../src/log.ts";
import { createCalibration, resolveConfig } from "../src/policy.ts";
import { HISTORIAN_KIND, loadLog, sentChapters } from "../src/record.ts";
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
			const card = `- card (1)\n\`\`\`pi-context-steps\n[{"title":"t","state":"open","from":"1","to":"1"}]\n\`\`\``;
			let answer = async () => fauxAssistantMessage([fauxText(card)]);
			const models = {
				getModels: () => [],
				streamSimple: () => {
					calls++;
					return { result: answer };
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
			engine.schedule(state, conv, models, model as Model<Api>, input);
			await settle();
			assert.equal(calls, 1);
			const chapters = async () => artifacts((await conv.context(ctx)).entries, head).chapters;
			assert.equal((await chapters()).length, 1);
			assert.equal((await chapters())[0]?.text, "- card (1)");
			assert.equal((await chapters())[0]?.steps?.[0]?.state, "open");
			// The same valid answer again for the same range.
			engine.schedule(state, conv, models, model as Model<Api>, input);
			await settle();
			assert.equal((await chapters()).length, 1);
			assert.equal(state.log.events.at(-1)?.type, "discarded");
			const saved = await loadLog(conv, ctx);
			assert.equal(saved?.budget?.attempts, 2);
			assert.equal(saved.log.candidates, 1);
			assert.equal(saved.log.events.at(-1)?.type, "discarded");

			await conv.reset(undefined, ctx);
			const restarted = new Engine(() => undefined);
			const fresh = restarted.state(conv.id);
			await restarted.restore(fresh, conv, ctx);
			assert.equal(fresh.historian.budget.attempts, 2);
			// Scheduled for the branch before the reset.
			fresh.head = head;
			fresh.model = model;
			restarted.schedule(fresh, conv, models, model as Model<Api>, input);
			await fresh.historian.inFlight;
			await fresh.pending;
			assert.equal(calls, 2);

			// A reset while the call runs: the late card is not saved.
			const late = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
			const called = Promise.withResolvers<void>();
			answer = () => {
				called.resolve();
				return late.promise;
			};
			fresh.head = (await conv.context(ctx)).head?.id;
			restarted.schedule(fresh, conv, models, model as Model<Api>, input);
			await called.promise;
			await conv.reset(undefined, ctx);
			late.resolve(fauxAssistantMessage([fauxText("- late")]));
			await fresh.historian.inFlight;
			await fresh.pending;
			const after = await conv.context(ctx);
			assert.equal(artifacts(after.entries, after.head?.id).chapters.length, 0);

			// A newest record this version cannot read stops paid calls, also after another restart.
			const data = { version: 99 };
			await conv.commit((tx) => tx.appendEntry(conv.id, { kind: HISTORIAN_KIND, data }), ctx);
			for (let restart = 0; restart < 2; restart++) {
				const untrusted = new Engine(() => undefined);
				const blocked = untrusted.state(conv.id);
				await untrusted.restore(blocked, conv, ctx);
				blocked.head = (await conv.context(ctx)).head?.id;
				blocked.model = model;
				untrusted.schedule(blocked, conv, models, model as Model<Api>, input);
				await blocked.historian.inFlight;
				assert.equal(calls, 3);
				untrusted.save(blocked, conv);
				await blocked.pending;
			}
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});

it("saves the attempt before it calls a listed second model, and calls none after a failed restore", async () => {
	const t = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [] }, ctx);
		try {
			h.respond([fauxAssistantMessage([fauxText("ok")])]);
			assert.equal((await h.ask("hello", ctx)).status, "done");
			const conv = await (await h.harness(ctx)).durable.root(ctx);
			const ref = (await conv.agent(ctx)).model;
			assert.ok(ref);
			const limits = { provider: ref.provider, contextWindow: 200_000, maxTokens: 8_000 };
			const model = { ...limits, id: ref.modelId } as Model<Api>;
			const second = { ...limits, id: "second" } as Model<Api>;
			const seen: unknown[] = [];
			const models = {
				getModel: () => model,
				getModels: () => [model, second],
				streamSimple: (called: Model<Api>) => ({
					result: async () => {
						const budget = (await loadLog(conv, ctx))?.budget;
						seen.push([called.id, budget?.attempts, budget?.failures]);
						return fauxAssistantMessage([fauxText("- card")]);
					},
				}),
			} as unknown as Models;
			const durable = { conversation: async () => conv, getTask: async () => undefined };
			const engine = new Engine(() => ({ durable }) as never);
			const state = engine.state(conv.id);
			const head = (await conv.context(ctx)).head?.id;
			state.head = head;
			state.model = model;
			const entries: LogEntry[] = [
				{ id: "1", parentId: null, timestamp: 0, kind: "assistant", text: "x".repeat(2_000) },
			];
			const chunk = { entries, chapters: [], protectedTailIds: new Set<string>(), flush: true };
			const config = resolveConfig({ historian: { modelByProvider: { [ref.provider]: ["second"] } } });
			// Already a known candidate: only the save before the call writes now.
			state.log = { ...state.log, candidate: "1" };
			engine.schedule(state, conv, models, model, { ...chunk, config, cal: createCalibration() });
			await state.historian.inFlight;
			await state.pending;
			assert.deepEqual(seen, [["second", 1, 1]]);

			// The request hook hands a ready chunk to the historian only when the saved state could be read.
			let scheduled = 0;
			const build = engine.build.bind(engine);
			engine.build = (...args) => ({ ...build(...args), chunk: { ...chunk, config, cal: createCalibration() } });
			engine.schedule = () => void scheduled++;
			const api = {
				conversationId: conv.id,
				taskId: 1,
				now: () => 0,
				agent: () => conv.agent(ctx),
				models,
			} as unknown as HookApi;
			const request = async () => engine.prepare((await conv.context(ctx)).messages, api, ctx);
			await request();
			assert.equal(scheduled, 1);
			const restore = engine.restore.bind(engine);
			engine.restore = () => Promise.reject(new Error("unreadable"));
			await request();
			assert.equal(scheduled, 1);
			engine.restore = restore;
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
