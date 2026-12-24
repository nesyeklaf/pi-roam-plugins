import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	type Api,
	type Context,
	type Conversation,
	type ConversationId,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type HookApi,
	type Model,
	type Models,
} from "@earendil-works/pi-roam/v1/worker";
import type { Status } from "../own.ts";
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
			// The engine stops a job whose historian settings are no longer the current ones.
			engine.config = config;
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

const PROMPT_SECRET = "SECRET-PROMPT-7f3a";
const ERROR_SECRET = "SECRET-ERROR-91bc";
const CARD_SECRET = "SECRET-ANSWER-55de";
const SMALL = {
	fallbackCutRatio: 0.7,
	defaultMaxContextTokens: 40_000,
	tailTokens: 500,
	tailTurns: 1,
	historianStartRatio: 0.35,
	historianSwapRatio: 0.7,
};
/** A home folder of its own, so that a short session is a long one. Restored after the test. */
function syntheticHome(test: TestContext, config: object): string {
	const home = mkdtempSync(join(tmpdir(), "context-wiring-"));
	const { HOME, USERPROFILE } = process.env;
	process.env.HOME = process.env.USERPROFILE = home;
	test.after(() => {
		Object.assign(process.env, { HOME, USERPROFILE });
		rmSync(home, { recursive: true, force: true });
	});
	mkdirSync(join(home, ".pi", "agent"), { recursive: true });
	writeFileSync(join(home, ".pi", "agent", "pi-context.json"), JSON.stringify(config));
	return home;
}
const longTurn = (turn: number) => `${PROMPT_SECRET} turn ${turn}. ${"lorem ipsum ".repeat(700)}`;

it("reports what the provider saw, across a restart, without its prompts, answers or errors", async (test) => {
	const t = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [] }, ctx);
		try {
			const ask = async (turn: number) => {
				h.respond([fauxAssistantMessage([fauxText("ok")])]);
				assert.equal((await h.ask(longTurn(turn), ctx)).status, "done");
			};
			for (let turn = 1; turn <= 9; turn++) await ask(turn);
			const conv = await (await h.harness(ctx)).durable.root(ctx);
			const ref = (await conv.agent(ctx)).model;
			assert.ok(ref);
			syntheticHome(test, {
				...SMALL,
				historian: { chunkTokens: 2_000, modelByProvider: { [ref.provider]: ["second"] } },
			});
			const limits = { provider: ref.provider, contextWindow: 200_000, maxTokens: 8_000 };
			const model = { ...limits, id: ref.modelId } as Model<Api>;
			const second = { ...limits, id: "second" } as Model<Api>;
			// The provider's own log. Calls 2 and 3 get a card, all others an error.
			const log: { model: string; prompt: string; ok: boolean; input: number; output: number; at: number }[] = [];
			const models = {
				getModel: () => model,
				getModels: () => [model, second],
				streamSimple: (called: Model<Api>, request: Context) => ({
					result: async () => {
						const ok = log.length === 1 || log.length === 2;
						const answer = ok
							? fauxAssistantMessage([fauxText(`- ${CARD_SECRET} (1)`)])
							: fauxAssistantMessage([fauxText(CARD_SECRET)], {
									stopReason: "error",
									errorMessage: `500 ${ERROR_SECRET} ${PROMPT_SECRET}`,
								});
						const usage = ok
							? { input: 700, cacheRead: 100, output: 40 }
							: { input: 11, cacheRead: 0, output: 2 };
						answer.usage = { ...answer.usage, ...usage };
						// The chunk, without the timestamps that differ between two calls for it.
						const prompt = JSON.stringify(request.messages.map((m) => m.content));
						const input = usage.input + usage.cacheRead;
						log.push({ model: called.id, prompt, ok, input, output: usage.output, at: Date.now() });
						return answer;
					},
				}),
			} as unknown as Models;
			const durable = { conversation: async () => conv, getTask: async () => undefined };
			const open = () => ({ durable }) as never;
			const since = Date.now();
			const engine = new Engine(open);
			const state = engine.state(conv.id);
			const api = {
				conversationId: conv.id,
				taskId: 1,
				now: () => Date.now(),
				agent: () => conv.agent(ctx),
				models,
			} as unknown as HookApi;
			const request = async () => {
				const result = await engine.prepare((await conv.context(ctx)).messages, api, ctx);
				while (state.historian.inFlight) await state.historian.inFlight;
				await state.pending;
				await state.pending;
				return JSON.stringify(result);
			};
			assert.ok(!(await request()).includes(CARD_SECRET));
			assert.equal(log.length, 6);
			for (let turn = 10; turn <= 13; turn++) await ask(turn);
			const sent = await request();
			assert.ok(sent.includes(CARD_SECRET), "the request holds the chapter");
			engine.response(fauxAssistantMessage([fauxText("ok")]), api);
			await state.pending;
			await state.pending;
			assert.equal(log.length, 6, "no call during the pause");

			const report = await engine.report(conv, ctx);
			const historian = report.historian!;
			const count = (type: string) => historian.events.filter((e) => e.type === type).length;
			const sum = (key: "input" | "output") => log.reduce((n, call) => n + call[key], 0);
			const entries = (await conv.context(ctx)).entries;
			assert.equal(historian.candidates, new Set(log.map((call) => call.prompt)).size);
			assert.deepEqual([count("start"), historian.budget.attempts], [log.length, log.length]);
			assert.equal(count("response"), log.filter((call) => call.ok).length);
			assert.equal(count("committed"), 2);
			assert.equal(entries.filter((e) => e.kind === "roamkit.context.chapter").length, 2);
			assert.equal(historian.used, 2);
			assert.deepEqual(
				historian.events.filter((e) => e.type === "start").map((e) => e.modelKey),
				log.map((call) => `${ref.provider}/${call.model}`),
			);
			const { failures, retryAt, pausedBy, inputTokens, outputTokens } = historian.budget;
			assert.deepEqual([failures, pausedBy], [3, "failures"]);
			assert.ok(retryAt >= log.at(-1)!.at + 120_000 && retryAt <= Date.now() + 120_000);
			assert.deepEqual([inputTokens, outputTokens], [sum("input"), sum("output")]);
			assert.ok(historian.since! >= since && historian.since! <= log[0]!.at);

			const fresh = new Engine(open);
			assert.deepEqual((await fresh.report(conv, ctx)).historian, historian);
			// A stored model list that turns the historian off is named; a working one is not.
			assert.equal(historian.off, undefined);
			fresh.stored = (config) => ({ ...config, historian: { ...config.historian, enabled: false } });
			assert.equal((await fresh.report(conv, ctx)).historian?.off, "stored-models");

			// The provider did get the prompt. Nothing that describes the run holds it, the answers or the error.
			assert.ok(log.every((call) => call.prompt.includes(PROMPT_SECRET)));
			const diagnostics = entries.filter((e) => e.kind === HISTORIAN_KIND || e.kind === "roamkit.context.stop");
			assert.ok(diagnostics.length);
			const shown = JSON.stringify([diagnostics, report]);
			for (const secret of [PROMPT_SECRET, ERROR_SECRET, CARD_SECRET]) assert.ok(!shown.includes(secret), secret);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});

it("gives the inspect tool the same figures after a handoff with a background chapter", async (test) => {
	const home = syntheticHome(test, { ...SMALL, historian: { chunkTokens: 4_000 } });
	const root = join(home, "plugin");
	const source = fileURLToPath(new URL("../", import.meta.url));
	cpSync(source, root, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	const t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [root] }, ctx);
		try {
			const card = `- ${CARD_SECRET} chapter`;
			let calls = 0;
			let used = false;
			let inspect = false;
			const step: FauxResponseStep = (context) => {
				const sent = JSON.stringify(context);
				if (sent.includes("You write one chapter card")) {
					calls++;
					return fauxAssistantMessage([fauxText(card)]);
				}
				used ||= sent.includes(CARD_SECRET);
				if (!inspect) return fauxAssistantMessage([fauxText("ok")]);
				inspect = false;
				const code = "return await tools.roamkit__context__tools__inspect({})";
				return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
			};
			const ask = async (text: string) => {
				h.respond(Array.from({ length: 20 }, () => step));
				assert.equal((await h.ask(text, ctx)).status, "done");
			};
			for (let turn = 1; !used; turn++) {
				assert.ok(turn < 40, `no chapter in a request, ${calls} calls`);
				await ask(longTurn(turn));
				await delay(100);
			}
			inspect = true;
			await ask("inspect");
			const result = h.results().at(-1);
			assert.ok(result && !result.isError, result?.text);
			const report = JSON.parse(result.text.slice(result.text.indexOf("{"))) as Status;
			const historian = report.historian!;
			const conv = await (await h.harness(ctx)).durable.root(ctx);
			const chapters = (await conv.context(ctx)).entries.filter((e) => e.kind === "roamkit.context.chapter");
			const ref = (await conv.agent(ctx)).model!;
			const { attempts, failures, retryAt, inputTokens, outputTokens } = historian.budget;
			assert.deepEqual([attempts, failures, retryAt], [calls, 0, 0]);
			assert.deepEqual([historian.candidates, chapters.length, historian.used], [calls, calls, calls]);
			assert.equal(historian.events.filter((e) => e.type === "committed").length, calls);
			assert.equal(historian.events.at(-1)?.modelKey, `${ref.provider}/${ref.modelId}`);
			// The faux provider reports four characters per token.
			assert.equal(outputTokens, calls * Math.ceil(card.length / 4));
			assert.ok(inputTokens > calls * 1_000, `${inputTokens}`);
			assert.ok(historian.since! > 0);
			for (const secret of [PROMPT_SECRET, CARD_SECRET]) assert.ok(!result.text.includes(secret), secret);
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
