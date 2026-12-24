import assert from "node:assert/strict";
import { it } from "node:test";
import type { Api, AssistantMessage, Model, SimpleStreamOptions } from "@earendil-works/pi-roam/v1/worker";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import type { HistorianBudget, HistorianEvent } from "../src/diagnostics.ts";
import { BackgroundHistorian, type HistorianRun, type StreamSimple } from "../src/historian.ts";
import { createCalibration, resolveConfig } from "../src/policy.ts";
import type { ChapterCard, LogEntry } from "../src/types.ts";

const base = { provider: "p", contextWindow: 200_000, maxTokens: 8_000, reasoning: false };
const session = { ...base, id: "claude-big" } as Model<Api>;
const haiku = { ...base, id: "claude-haiku-4-5" } as Model<Api>;
const entries = [0, 1].map(
	(i): LogEntry => ({
		id: String(i),
		parentId: null,
		timestamp: 0,
		kind: "assistant",
		text: "x".repeat(2_000),
	}),
);
const ok = () => fauxAssistantMessage([fauxText("- card (0)")]);
const failed = (errorMessage: string) => fauxAssistantMessage([], { stopReason: "error", errorMessage });
const answers = (...list: (AssistantMessage | "hang")[]) => {
	const calls: { model: string; options: SimpleStreamOptions }[] = [];
	const stream: StreamSimple = (model, _context, options = {}) => {
		calls.push({ model: model.id, options });
		const next = list.shift() ?? ok();
		return { result: () => (next === "hang" ? new Promise<never>(() => {}) : Promise.resolve(next)) };
	};
	return { calls, stream };
};
function setup(streamSimple: StreamSimple, extra: Partial<HistorianRun> = {}) {
	const cards: ChapterCard[] = [];
	const errors: unknown[] = [];
	const events: HistorianEvent[] = [];
	const run: HistorianRun = {
		entries,
		chapters: [],
		protectedTailIds: new Set(),
		config: resolveConfig(),
		cal: createCalibration(),
		flush: true,
		sessionModel: session,
		availableModels: [haiku],
		streamSimple,
		onChapter: (card) => void cards.push(card),
		onError: (error) => errors.push(error),
		onEvent: (event) => events.push(event),
		...extra,
	};
	return { run, cards, errors, events, historian: new BackgroundHistorian() };
}

it("falls back once per model without provider retries and keeps raw errors out", async () => {
	const provider = answers(failed("529 overloaded sk-SECRET"), ok());
	const { run, cards, events, historian } = setup(provider.stream);
	assert.equal(historian.startIfIdle(run), true);
	await historian.inFlight;
	assert.deepEqual(
		provider.calls.map((c) => [c.model, c.options.maxRetries]),
		[
			[haiku.id, 0],
			[session.id, 0],
		],
	);
	assert.equal(cards.length, 1);
	assert.equal(historian.budget.attempts, 2);
	assert.equal(events.find((e) => e.type === "failed")?.errorClass, "rate-limit");
	assert.ok(!JSON.stringify([events, historian.budget]).includes("SECRET"));
});

it("times out a stream that ignores its signal, pauses, and stays paused after a restart", async () => {
	const provider = answers("hang", "hang");
	const { run, errors, historian } = setup(provider.stream, { limits: { timeoutMs: 5 } });
	historian.startIfIdle(run);
	await historian.inFlight;
	assert.equal(provider.calls.length, 2);
	assert.ok(provider.calls.every((c) => c.options.signal?.aborted));
	assert.match(String(errors[0]), /timeout$/);
	const restarted = new BackgroundHistorian();
	assert.equal(restarted.restore(JSON.parse(JSON.stringify(historian.budget))), true);
	assert.equal(restarted.startIfIdle(run), false);
	assert.equal(restarted.restore({ version: 1, cycle: "", attempts: -1 }), false);
});

it("drops a late card after abort and keeps the reservation", async () => {
	const answer = Promise.withResolvers<AssistantMessage>();
	const { run, cards, errors, historian } = setup(() => ({ result: () => answer.promise }));
	historian.startIfIdle(run);
	const flight = historian.inFlight;
	historian.abort();
	answer.resolve(ok());
	await flight;
	assert.deepEqual([cards.length, errors.length, historian.budget.failures, historian.budget.attempts], [0, 0, 0, 1]);
});

it("stays in flight until the save settles; a failed save pauses instead of billing again", async () => {
	const save = Promise.withResolvers<void>();
	const provider = answers();
	const { run, errors, events, historian } = setup(provider.stream, { onChapter: () => save.promise });
	historian.startIfIdle(run);
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(historian.startIfIdle(run), false);
	save.reject(new Error("disk path SECRET"));
	await historian.inFlight;
	assert.equal(String(errors[0]), "HistorianError: historian p/claude-haiku-4-5: storage");
	assert.equal(events.at(-1)?.errorClass, "storage");
	assert.equal(historian.startIfIdle(run), false);
	assert.equal(provider.calls.length, 1);
});

it("persists before each call, stops at the cycle limit, and starts over in a new cycle", async () => {
	const provider = answers();
	const saved: HistorianBudget[] = [];
	const { run, events, historian } = setup(provider.stream, {
		cycle: "a",
		limits: { maxAttemptsPerCycle: 1 },
		onBudget: (budget) => {
			if (!saved.length) assert.equal(provider.calls.length, 0);
			saved.push(budget);
		},
	});
	historian.startIfIdle(run);
	await historian.inFlight;
	assert.equal(saved[0]?.attempts, 1);
	assert.equal(historian.startIfIdle(run), false);
	assert.equal(historian.startIfIdle(run), false);
	assert.equal(events.filter((e) => e.type === "budget-exhausted").length, 1);
	assert.equal(historian.startIfIdle({ ...run, cycle: "b" }), true);
	await historian.inFlight;
	assert.equal(provider.calls.length, 2);
});

it("does not call a model whose window cannot take the request", async () => {
	const provider = answers();
	const small = { ...haiku, contextWindow: 2_000 };
	const { run, events, historian } = setup(provider.stream, { availableModels: [small] });
	historian.startIfIdle(run);
	await historian.inFlight;
	assert.deepEqual(
		provider.calls.map((c) => c.model),
		[session.id],
	);
	assert.equal(events[0]?.type, "skipped");
	const none = { ...run, sessionModel: { ...session, contextWindow: 2_000 } };
	assert.equal(new BackgroundHistorian().startIfIdle(none), false);
	assert.equal(provider.calls.length, 1);
});
