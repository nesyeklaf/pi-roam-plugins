import assert from "node:assert/strict";
import { it } from "node:test";
import { streamSimple as anthropicStream } from "@earendil-works/pi-ai/api/anthropic-messages";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import type { Api, AssistantMessage, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-roam/v1/worker";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { type HistorianEvent, UNTRUSTED_RETRY_AT } from "../src/diagnostics.ts";
import {
	BackgroundHistorian,
	type HistorianRun,
	runChapterCall,
	type StreamSimple,
	selectNextChapterChunk,
	splitSteps,
} from "../src/historian.ts";
import { createCalibration, resolveConfig } from "../src/policy.ts";
import type { ChapterCard, LogEntry } from "../src/types.ts";

const base = { provider: "p", contextWindow: 200_000, maxTokens: 8_000, reasoning: false };
const opus = { ...base, id: "claude-opus" } as Model<Api>;
const sonnet = { ...base, id: "claude-sonnet" } as Model<Api>;
const haiku = { ...base, id: "claude-haiku" } as Model<Api>;
const entry = (i: number): LogEntry => ({
	id: String(i),
	parentId: null,
	timestamp: 0,
	kind: "assistant",
	text: "x".repeat(2_000),
});
const ok = () => fauxAssistantMessage([fauxText("- card (0)")]);
const failed = (errorMessage: string) => fauxAssistantMessage([], { stopReason: "error", errorMessage });
const answers = (...list: (AssistantMessage | "hang")[]) => {
	const calls: { model: string; context: Context; options: SimpleStreamOptions }[] = [];
	const stream: StreamSimple = (model, context, options = {}) => {
		calls.push({ model: model.id, context, options });
		const next = list.shift() ?? ok();
		return { result: () => (next === "hang" ? new Promise<never>(() => {}) : Promise.resolve(next)) };
	};
	return { calls, stream, models: () => calls.map((call) => call.model) };
};
const ordered = (...models: Model<Api>[]) =>
	resolveConfig({ historian: { modelByProvider: { p: models.map((model) => model.id) } } });
function setup(streamSimple: StreamSimple, extra: Partial<HistorianRun> = {}) {
	const cards: ChapterCard[] = [];
	const errors: unknown[] = [];
	const events: HistorianEvent[] = [];
	const run: HistorianRun = {
		entries: [entry(0), entry(1)],
		chapters: [],
		protectedTailIds: new Set(),
		config: ordered(sonnet, haiku),
		cal: createCalibration(),
		flush: true,
		sessionModel: opus,
		availableModels: [haiku, sonnet, opus],
		streamSimple,
		onChapter: async (card) => void cards.push(card),
		onError: (error) => errors.push(error),
		onEvent: (event) => events.push(event),
		...extra,
	};
	const historian = new BackgroundHistorian();
	const go = async (override: Partial<HistorianRun> = {}, on = historian) => {
		const started = on.startIfIdle({ ...run, ...override });
		await on.inFlight;
		return started;
	};
	return { run, cards, errors, events, historian, go };
}
const restarted = (historian: BackgroundHistorian) => {
	const next = new BackgroundHistorian();
	next.restore(JSON.parse(JSON.stringify(historian.budget)));
	return next;
};

const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);
const settled = () => new Promise((resolve) => setImmediate(resolve));

it("repeats the listed models in order, without client retries, and pauses after three failures", async () => {
	const provider = answers(failed("529 overloaded sk-SECRET"), failed("403 model not allowed"), failed("500"));
	const { events, historian, go } = setup(provider.stream);
	await go();
	assert.deepEqual(
		provider.calls.map((c) => [c.model, c.options.maxRetries]),
		[
			[sonnet.id, 0],
			[haiku.id, 0],
			[sonnet.id, 0],
		],
	);
	assert.deepEqual(
		events.filter((e) => e.type === "failed").map((e) => e.errorClass),
		["rate-limit", "auth", "provider"],
	);
	assert.equal(historian.budget.failures, 3);
	assert.equal(await go(), false);
	assert.ok(!JSON.stringify([events, historian.budget]).includes("SECRET"));
});

it("skips unavailable and undersized models and reports an unusable list once", async () => {
	const provider = answers();
	const { events, go } = setup(provider.stream);
	await go({ availableModels: [haiku] });
	await go({ availableModels: [haiku, { ...sonnet, contextWindow: 2_000 }] });
	assert.deepEqual(provider.models(), [haiku.id, haiku.id]);
	assert.deepEqual(
		events.filter((e) => e.type === "skipped").map((e) => [e.modelKey, e.errorClass]),
		[
			["p/claude-sonnet", undefined],
			["p/claude-sonnet", "overflow"],
		],
	);
	events.length = 0;
	const none = new BackgroundHistorian();
	assert.equal(await go({ availableModels: [] }, none), false);
	assert.equal(await go({ availableModels: [] }, none), false);
	assert.equal(events.length, 2);
	assert.equal(provider.calls.length, 2);
});

it("uses only the session's model without a list", async () => {
	const provider = answers(...times(3, failed("500")));
	const { events, go } = setup(provider.stream, { config: resolveConfig() });
	await go();
	assert.deepEqual(provider.models(), [opus.id, opus.id, opus.id]);
	assert.equal(events.find((e) => e.type === "start")?.modelKey, "p/claude-opus");
});

it("times out a stream that ignores its signal, and stays paused after a restart", async () => {
	const provider = answers("hang", "hang", "hang");
	const { errors, historian, go } = setup(provider.stream, { limits: { timeoutMs: 5 } });
	await go();
	assert.equal(provider.calls.length, 3);
	assert.ok(provider.calls.every((c) => c.options.signal?.aborted));
	assert.match(String(errors[0]), /timeout$/);
	assert.equal(await go({}, restarted(historian)), false);
});

it("makes at most three calls per run and keeps the growing pause across restarts", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const provider = answers(...times(30, failed("500")));
	const models = ["a", "b", "c"].map((id) => ({ ...base, id }) as Model<Api>);
	const { go, historian } = setup(provider.stream, { config: ordered(...models), availableModels: models });
	let current = historian;
	let now = 0;
	// Three handoffs, each after a restart. The pause doubles from two minutes and stops growing at one hour.
	for (const [run, pause] of [2, 4, 8, 16, 32, 60, 60].entries()) {
		assert.equal(await go({}, current), true);
		assert.equal(provider.calls.length, 3 * (run + 1));
		current = restarted(current);
		now += pause * 60_000;
		t.mock.timers.setTime(now - 1);
		assert.equal(await go({}, current), false);
		t.mock.timers.setTime(now);
	}
});

it("counts a call before it is made, so restarts during hanging calls cannot pay for more than three", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const provider = answers(...times(6, "hang" as const));
	let saved = "null";
	const { run } = setup(provider.stream, {
		onBudget: (budget) => {
			saved = JSON.stringify(budget);
		},
	});
	for (let restart = 0; restart < 6; restart++) {
		const historian = new BackgroundHistorian();
		if (restart) historian.restore(JSON.parse(saved));
		historian.startIfIdle(run);
		await settled();
		// The process dies here: nothing after this is saved.
		const atRestart = saved;
		historian.abort();
		await settled();
		saved = atRestart;
	}
	assert.equal(provider.calls.length, 3);
	const { failures, retryAt } = JSON.parse(saved);
	assert.deepEqual([failures, retryAt], [3, 120_000]);
});

it("pauses only after three failures in a row, also across runs, and a success clears them", async () => {
	const provider = answers(failed("500"), failed("500"), ok(), failed("500"), failed("500"), ok());
	const { go, historian, cards } = setup(provider.stream);
	await go();
	await go();
	assert.equal(cards.length, 2);
	assert.equal(provider.calls.length, 6);
	assert.deepEqual([historian.budget.failures, historian.budget.retryAt], [0, 0]);
	// Two failures saved before a restart: one more starts the pause.
	const last = answers(failed("500"), ok());
	const next = new BackgroundHistorian();
	next.restore({ ...historian.budget, failures: 2 });
	await go({ streamSimple: last.stream }, next);
	assert.equal(last.calls.length, 1);
	assert.ok(next.budget.retryAt > 0);
});

it("counts no failure for a call it cancels, yet pauses when that keeps happening", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const provider = answers(...times(20, "hang" as const));
	const { run, historian, events } = setup(provider.stream);
	const cancelled = async (count: number) => {
		for (let i = 0; i < count; i++) {
			historian.startIfIdle(run);
			await settled();
			historian.abort();
			await settled();
		}
	};
	await cancelled(6);
	assert.equal(provider.calls.length, 3);
	const { failures, aborted, retryAt } = historian.budget;
	assert.deepEqual([failures, aborted, retryAt], [0, 3, 120_000]);
	assert.equal(events.at(-1)?.errorClass, "aborted");
	t.mock.timers.setTime(120_000);
	await cancelled(6);
	assert.equal(provider.calls.length, 6);
	assert.equal(historian.budget.retryAt, 120_000 + 240_000);
});

it("counts a result the session no longer wants like a cancelled call, and a call never made not at all", async () => {
	const provider = answers();
	const { run, historian, go } = setup(provider.stream, { onChapter: async () => false });
	for (let i = 0; i < 5; i++) await go();
	assert.equal(provider.calls.length, 3);
	assert.deepEqual([historian.budget.failures, historian.budget.aborted], [0, 3]);

	const unsaved = new BackgroundHistorian();
	const save = Promise.withResolvers<void>();
	unsaved.startIfIdle({ ...run, onBudget: () => save.promise });
	const flight = unsaved.inFlight;
	unsaved.abort();
	save.resolve();
	await flight;
	assert.equal(provider.calls.length, 3);
	const { attempts, failures, aborted } = unsaved.budget;
	assert.deepEqual([attempts, failures, aborted], [0, 0, 0]);
});

it("ends a call after 120 seconds by default", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const provider = answers("hang", "hang", "hang");
	const { run, historian } = setup(provider.stream);
	historian.startIfIdle(run);
	await settled();
	assert.equal(provider.calls[0]?.options.timeoutMs, 120_000);
	t.mock.timers.tick(119_999);
	await settled();
	assert.equal(provider.calls.length, 1);
	t.mock.timers.tick(1);
	await settled();
	assert.equal(provider.calls[0]?.options.signal?.aborted, true);
	assert.equal(provider.calls.length, 2);
	historian.abort();
});

it("sizes the chunk to the listed model's window when few characters make a token", async () => {
	const provider = answers();
	const small = { ...sonnet, contextWindow: 64_000 };
	const { go, cards, events } = setup(provider.stream, {
		entries: Array.from({ length: 200 }, (_, i) => entry(i)),
		cal: { tokensPerChar: 0.2, samples: 1 },
		config: ordered(small),
		availableModels: [small],
		flush: false,
	});
	await go();
	assert.equal(cards.length, 1);
	assert.ok(!events.some((e) => e.type === "skipped"));
});

it("counts no call when the save before it failed", async () => {
	const provider = answers();
	const { go, historian, events } = setup(provider.stream, { onBudget: () => Promise.reject(new Error("disk")) });
	await go();
	assert.equal(provider.calls.length, 0);
	const { attempts, failures, pausedBy } = historian.budget;
	assert.deepEqual([attempts, failures, pausedBy], [0, 1, "storage"]);
	assert.ok(!events.some((e) => e.type === "start"));
});

it("names what started a pause and drops the reason after a success", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const failing = setup(answers(...times(3, failed("500"))).stream);
	await failing.go();
	assert.equal(failing.historian.budget.pausedBy, "failures");
	assert.equal(restarted(failing.historian).budget.pausedBy, "failures");
	t.mock.timers.setTime(120_000);
	await failing.go({ streamSimple: answers().stream });
	assert.ok(!("pausedBy" in failing.historian.budget));

	const unsaved = setup(answers().stream, { onChapter: () => Promise.reject(new Error("disk")) });
	await unsaved.go();
	assert.equal(unsaved.historian.budget.pausedBy, "storage");

	const stale = setup(answers().stream, { onChapter: async () => false });
	for (let i = 0; i < 3; i++) await stale.go();
	assert.equal(stale.historian.budget.pausedBy, "cancelled");

	const unreadable = new BackgroundHistorian();
	unreadable.restore({ version: 2 });
	assert.equal(unreadable.budget.pausedBy, "unreadable");
});

it("shows a running call as running, not as a failure or a pause", async () => {
	const provider = answers("hang");
	const { run, historian } = setup(provider.stream);
	historian.restore({ version: 1, attempts: 2, inputTokens: 0, outputTokens: 0, failures: 2, retryAt: 0 });
	historian.startIfIdle(run);
	await settled();
	assert.equal(provider.calls.length, 1);
	const { attempts, failures, retryAt, pausedBy } = historian.status;
	assert.deepEqual([attempts, failures, retryAt, pausedBy], [3, 2, 0, undefined]);
	// The stored state counts it, so that a restart now finds the pause.
	assert.equal(historian.budget.failures, 3);
	historian.abort();
});

it("has no usage total: many chapters in an hour, each range once, and success clears the failures", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const provider = answers(failed("500"));
	// The one failure is followed by a success in the same run: nothing pauses.
	const entries = Array.from({ length: 60 }, (_, i) => entry(i));
	const config = resolveConfig({ historian: { chunkTokens: 600 } });
	const { go, historian, cards } = setup(provider.stream, { entries, config });
	await go();
	while (await go({ chapters: [...cards] })) assert.ok(cards.length <= entries.length);
	// Contiguous and disjoint: no range is summarized twice.
	const next = [0, ...cards.map((card) => Number(card.toEntryId) + 1)];
	assert.deepEqual(
		cards.map((card) => Number(card.fromEntryId)),
		next.slice(0, -1),
	);
	assert.equal(next.at(-1), entries.length);
	assert.ok(cards.length > 12, `${cards.length} chapters`);
	const { attempts, failures, retryAt } = historian.budget;
	assert.deepEqual([attempts, failures, retryAt], [cards.length + 1, 0, 0]);
});

it("records the attempt before the call and totals only reported usage", async () => {
	const answer = ok();
	answer.usage = { ...answer.usage, input: 700, cacheRead: 100, output: 40 };
	const provider = answers(answer);
	const saved: number[] = [];
	const { go, historian } = setup(provider.stream, {
		onBudget: (budget) => {
			if (!saved.length) assert.equal(provider.calls.length, 0);
			saved.push(budget.attempts);
		},
	});
	await go();
	assert.equal(saved[0], 1);
	assert.deepEqual([historian.budget.inputTokens, historian.budget.outputTokens], [800, 40]);
});

it("makes no paid call from a state it cannot read, also after it was saved again", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const provider = answers();
	const { go, historian } = setup(provider.stream);
	assert.equal(historian.restore({ version: 1, attempts: -1 }), false);
	assert.equal(historian.budget.retryAt, UNTRUSTED_RETRY_AT);
	t.mock.timers.setTime(1e12);
	assert.equal(await go(), false);
	assert.equal(await go({}, restarted(historian)), false);
	assert.equal(provider.calls.length, 0);
});

it("makes no call when disabled", async () => {
	const provider = answers();
	const { go } = setup(provider.stream, { config: resolveConfig({ historian: { enabled: false } }) });
	assert.equal(await go(), false);
	assert.equal(provider.calls.length, 0);
});

it("saves nothing for an empty, truncated, unfinished, oversized or failed answer", async () => {
	const cases: [AssistantMessage, string][] = [
		[fauxAssistantMessage([]), "validation"],
		[fauxAssistantMessage([fauxText("- half")], { stopReason: "length" }), "truncated"],
		[fauxAssistantMessage([fauxText("- half")], { stopReason: "toolUse" }), "validation"],
		[fauxAssistantMessage([fauxText("x".repeat(30_000))]), "validation"],
		[fauxAssistantMessage([fauxText("```pi-context-steps\n[]\n```")]), "validation"],
		[failed("500"), "provider"],
	];
	for (const [answer, errorClass] of cases) {
		const provider = answers(...times(3, answer));
		const { go, cards, events } = setup(provider.stream, { config: resolveConfig() });
		await go();
		assert.equal(cards.length, 0);
		assert.equal(events.at(-1)?.errorClass, errorClass);
	}
});

it("drops a late card after abort without counting a failure", async () => {
	const answer = Promise.withResolvers<AssistantMessage>();
	const { run, cards, errors, historian } = setup(() => ({ result: () => answer.promise }));
	historian.startIfIdle(run);
	const flight = historian.inFlight;
	historian.abort();
	answer.resolve(ok());
	await flight;
	const { failures, aborted, attempts } = historian.budget;
	assert.deepEqual([cards.length, errors.length, failures, aborted, attempts], [0, 0, 0, 1, 1]);
});

it("stays in flight until the save settles; failed saves pause for longer each time", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const save = Promise.withResolvers<void>();
	const provider = answers();
	const { run, errors, events, historian, go } = setup(provider.stream, { onChapter: () => save.promise });
	historian.startIfIdle(run);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(historian.startIfIdle(run), false);
	save.reject(new Error("disk path SECRET"));
	await historian.inFlight;
	assert.equal(String(errors[0]), "HistorianError: historian p/claude-sonnet: storage");
	assert.equal(events.at(-1)?.errorClass, "storage");
	assert.equal(await go(), false);
	assert.equal(provider.calls.length, 1);
	t.mock.timers.setTime(120_000);
	await go({ onChapter: () => Promise.reject(new Error("disk")) });
	assert.equal(historian.budget.retryAt, 120_000 + 240_000);
});

it("asks for room for the whole accepted card, so the provider does not cut it first", async () => {
	// Like a provider: an answer longer than the requested limit ends with "length".
	const card = fauxText(`- ${"fact ".repeat(1_400)}(0)`);
	const stream: StreamSimple = (_model, _context, options) => ({
		result: async () =>
			fauxAssistantMessage([card], { stopReason: (options?.maxTokens ?? 0) < 2_000 ? "length" : "stop" }),
	});
	const { go, cards } = setup(stream);
	await go();
	assert.equal(cards.length, 1);
});

it("leaves thinking its own output room on adaptive Claude models", async () => {
	const model = {
		...base,
		id: "claude-opus-5-5",
		provider: "anthropic",
		api: "anthropic-messages",
		baseUrl: "http://127.0.0.1:9",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1_000_000,
		maxTokens: 128_000,
		thinkingLevelMap: { off: null, minimal: null, low: "low" },
		compat: { forceAdaptiveThinking: true },
	} as unknown as Model<"anthropic-messages">;
	let payload: { max_tokens: number; thinking: { type: string } } | undefined;
	// The real request builder. The payload is captured and the request is never sent.
	const stream: StreamSimple = (_model, context, options) =>
		anthropicStream(model, normalizeContext(context), {
			...options,
			apiKey: "test-key",
			onPayload: (sent) => {
				payload = sent as typeof payload;
				throw new Error("not sent");
			},
		});
	const config = resolveConfig();
	const run = { config, cal: createCalibration(), streamSimple: stream };
	const chunk = { fromEntryId: "0", toEntryId: "0", entryIds: ["0"], text: "log", tokens: 1 };
	await assert.rejects(runChapterCall(run, model, chunk));
	assert.equal(payload?.thinking.type, "adaptive");
	assert.ok((payload?.max_tokens ?? 0) >= 3 * config.historian.maxOutputTokens + 8_192, `${payload?.max_tokens}`);
});

it("gives every reasoning model room to think, whatever it claims about turning thinking off", async () => {
	const provider = answers();
	const model = { ...sonnet, reasoning: true, maxTokens: 64_000 } as Model<Api>;
	const { go } = setup(provider.stream, { config: ordered(model), availableModels: [model] });
	await go();
	const { maxOutputTokens } = resolveConfig().historian;
	assert.ok((provider.calls[0]?.options.maxTokens ?? 0) >= 3 * maxOutputTokens + 16_384);
});

it("asks for decisions, rejections, corrections, open work and steps with entry IDs", async () => {
	const provider = answers();
	const { go } = setup(provider.stream);
	await go();
	const context = provider.calls[0]?.context;
	for (const part of [
		/decisions, each with its reason/,
		/rejected approaches/,
		/corrections by the user/,
		/open work/,
	])
		assert.match(context?.systemPrompt ?? "", part);
	assert.match(context?.systemPrompt ?? "", /\(entryId\)[\s\S]*```pi-context-steps/);
	assert.match(String(context?.messages[0]?.content), /<entry id="0"[\s\S]*<entry id="1"/);
});

it("stores valid steps beside the text and keeps the text when the block is invalid", async () => {
	const block = (json: string) => `- done (0)\n\n\`\`\`pi-context-steps\n${json}\n\`\`\``;
	const step = { title: "build", state: "completed", from: "0", to: "1" };
	const provider = answers(fauxAssistantMessage([fauxText(block(JSON.stringify([step])))]));
	const { go, cards } = setup(provider.stream);
	await go();
	assert.equal(cards[0]?.text, "- done (0)");
	assert.deepEqual(cards[0]?.steps, [{ title: "build", state: "completed", fromEntryId: "0", toEntryId: "1" }]);
	const ids = ["0", "1"];
	for (const invalid of [
		"not json",
		"{}",
		JSON.stringify([{ ...step, state: "done" }]),
		JSON.stringify([{ ...step, to: "7" }]),
		JSON.stringify([{ ...step, from: "1", to: "0" }]),
		JSON.stringify([step, { ...step, title: "" }]),
	])
		assert.deepEqual(splitSteps(block(invalid), ids), { text: "- done (0)" });
	const inline = `${block("[]")}\n- more (1)`;
	assert.deepEqual(splitSteps(inline, ids), { text: inline });
});

it("gives the chunk the IDs a step may name", () => {
	const { run } = setup(answers().stream);
	assert.deepEqual(selectNextChapterChunk(run)?.entryIds, ["0", "1"]);
});
