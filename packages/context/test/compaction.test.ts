// Tasks 3.3 and 3.4: the real Engine in a real harness, counting what the scripted provider receives. The fixture plugin
// only forwards its hooks here (as in dispatch.test.ts), so faults and token counts can be injected into the engine.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	type AssistantMessage,
	type CompactionSettings,
	type Conversation,
	fauxAssistantMessage,
	fauxText,
	type HookApi,
	type Message,
} from "@earendil-works/pi-roam/v1/worker";
import { Stop } from "../own.ts";
import { Engine } from "../src/engine.ts";
import { history } from "../src/log.ts";

type Compaction = Parameters<Engine["beforeCompact"]>[0];
type Probe = {
	request?: (messages: readonly Message[], api: HookApi, context: Context) => unknown;
	response?: (message: AssistantMessage, api: HookApi) => void;
	compact?: (compaction: Compaction, api: HookApi, context: Context) => unknown;
};
const probe = globalThis as { contextEngine?: Probe };

const WORKER = `
import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { CompactionTask, defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
const me = plugin("roamkit.forward");
export default defineFacet((host) => {
	contribute(host, me.id("runtime"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: me.id("hooks"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: ({ messages }, api, ctx) => globalThis.contextEngine?.request?.(messages, api, ctx),
						afterResponse: (message, api) => globalThis.contextEngine?.response?.(message, api),
					}),
					hook(CompactionTask, {
						beforeCompact: (c, api, ctx) => globalThis.contextEngine?.compact?.(c, api, ctx),
					}),
				],
			}),
		]);
	});
});
`;

let dir: string;
let server: Awaited<ReturnType<typeof testServer>>;
before(async () => {
	dir = mkdtempSync(join(tmpdir(), "context-forward-"));
	const manifest = { name: "roamkit.forward", version: "0.0.1", title: "Forward", description: "Test hooks" };
	writeFileSync(join(dir, "plugin.json"), JSON.stringify({ ...manifest, requires: ["pi.harness"] }));
	writeFileSync(join(dir, "worker.ts"), WORKER);
	server = await testServer({ plugins: [dir, TEST_MODEL_PROVIDER] }, ctx);
});
after(async () => {
	await server?.close(ctx);
	rmSync(dir, { recursive: true, force: true });
});

const textOf = (m: Message) =>
	typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
const OVERFLOW = { stopReason: "error", errorMessage: "prompt is too long: 200000 tokens > 128000 maximum" } as const;

/** A fresh session whose provider counts main and summary requests apart. The faux window is 128,000 tokens. */
async function session(t: TestContext) {
	const h = await testHarness(server, { plugins: [dir] }, ctx);
	const opened = await h.harness(ctx);
	const engine = new Engine(() => opened);
	probe.contextEngine = {
		request: (messages, api, context) => engine.prepare(messages, api, context),
		response: (message, api) => engine.response(message, api),
		compact: (c, api, context) => engine.beforeCompact(c, api, context),
	};
	t.after(async () => {
		delete probe.contextEngine;
		engine.close();
		await h.close(ctx);
	});
	const calls = { main: 0, summary: 0 };
	const script = { overflows: 0, summaryFails: false, summary: "summary", onOverflow: () => {} };
	const requests: Message[][] = [];
	h.respond(
		Array.from({ length: 30 }, () => (request) => {
			const system = request.messages.find((m) => m.role === "system");
			if (system && textOf(system).startsWith("You are a context summarization assistant")) {
				calls.summary++;
				const failed = { stopReason: "error", errorMessage: "invalid request SECRET" } as const;
				return fauxAssistantMessage([fauxText(script.summary)], script.summaryFails ? failed : {});
			}
			calls.main++;
			requests.push([...request.messages]);
			if (script.overflows > 0) {
				script.overflows--;
				script.onOverflow();
				return fauxAssistantMessage([], OVERFLOW);
			}
			return fauxAssistantMessage([fauxText("ok")]);
		}),
	);
	const conv = await opened.durable.root(ctx);
	const delta = async (run: () => Promise<unknown>) => {
		const from = { ...calls };
		await run();
		return { main: calls.main - from.main, summary: calls.summary - from.summary };
	};
	const ask = async (content: string) => (await h.ask(content, ctx)) as { status: string; reason?: string };
	const rows = async () => (await conv.entries({ order: "ascending" }, 1000, undefined, ctx)).items;
	const stops = async () =>
		(await rows()).filter((r) => r.kind === Stop.kind).map((r) => (r.data as { reason: string }).reason);
	const cuts = async () => (await rows()).filter((r) => r.kind === "roamkit.context.cut").length;
	return { h, engine, conv, durable: opened.durable, calls, script, requests, delta, ask, stops, cuts };
}
type Session = Awaited<ReturnType<typeof session>>;

/** One answered turn, then a native policy under which the next request is over the threshold. */
async function overThreshold(s: Session, policy: CompactionSettings, first = "OLD-HISTORY start") {
	assert.equal((await s.ask(first)).status, "done");
	await s.conv.configure({ compaction: { enabled: true, keepRecentTokens: 1, ...policy } }, ctx);
}
/** Blocking above 1,000 tokens of the unprojected log. */
const BLOCKING = { reserveTokens: 127_000, backgroundTokens: 0 };
const NEXT = `next ${"y".repeat(8_000)}`;
const count = (messages: readonly Message[], marker: string) =>
	JSON.stringify(messages).includes(marker) ? 200_000 : 5_000;
const settle = async (s: Session) => {
	await s.durable.waitForIdle?.(ctx);
	await new Promise((resolve) => setTimeout(resolve, 100));
};

test("blocking: the projection fits, so no summary and one main request", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	await overThreshold(s, BLOCKING);
	assert.deepEqual(await s.delta(() => s.ask(NEXT)), { main: 1, summary: 0 });
	assert.deepEqual(await s.stops(), []);
});

test(
	"blocking: only the native summary fits, so one summary and then one main request",
	{ timeout: 60_000 },
	async (t) => {
		const s = await session(t);
		await overThreshold(s, BLOCKING);
		s.engine.counter = (messages) => count(messages, "OLD-HISTORY");
		assert.deepEqual(await s.delta(async () => assert.equal((await s.ask(NEXT)).status, "done")), {
			main: 1,
			summary: 1,
		});
		assert.ok(!JSON.stringify(s.requests.at(-1)).includes("OLD-HISTORY"));
	},
);

test("blocking: neither fits, so no summary, no main request and the history stays", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	await overThreshold(s, BLOCKING);
	const stopped = await s.delta(async () => assert.equal((await s.ask("z".repeat(300_000))).reason, "aborted"));
	assert.deepEqual(stopped, { main: 0, summary: 0 });
	assert.deepEqual(await s.stops(), ["too-large"]);
	assert.ok((await s.conv.context(ctx)).messages.some((m) => textOf(m).includes("OLD-HISTORY")));
});

test("blocking: a failed or insufficient summary sends nothing and says what to do", { timeout: 90_000 }, async (t) => {
	for (const variant of ["failed", "insufficient"] as const) {
		await t.test(variant, async (t) => {
			const s = await session(t);
			await overThreshold(s, BLOCKING);
			s.script.summaryFails = variant === "failed";
			s.script.summary = "STILL-TOO-LARGE";
			s.engine.counter = (messages) => Math.max(count(messages, "OLD-HISTORY"), count(messages, "STILL-TOO-LARGE"));
			assert.deepEqual(await s.delta(() => s.ask(NEXT)), { main: 0, summary: 1 });
			await settle(s);
			assert.deepEqual(await s.stops(), [variant === "failed" ? "summary-failed" : "too-large"]);
		});
	}
});

test("the pending system update of a blocking run counts", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	await overThreshold(s, BLOCKING);
	// Instructions configured now are not in the transcript yet: the generation appends them after compaction.
	await s.conv.configure({ instructions: `PENDING ${"p".repeat(100)}` }, ctx);
	const seen: boolean[] = [];
	s.engine.counter = (messages) => {
		seen.push(JSON.stringify(messages).includes("PENDING"));
		// Only with the pending instructions is the old history too much.
		return JSON.stringify(messages).includes("PENDING") ? count(messages, "OLD-HISTORY") : 5_000;
	};
	assert.deepEqual(await s.delta(() => s.ask(NEXT)), { main: 1, summary: 1 });
	assert.ok(seen[0], "beforeCompact counted the planned instructions");
});

test(
	"background: a fitting projection declines; a pending summary does not admit a request",
	{ timeout: 90_000 },
	async (t) => {
		const BACKGROUND = { reserveTokens: 1_000, backgroundTokens: 126_500 };
		for (const fits of [true, false]) {
			await t.test(fits ? "fits" : "does not fit", async (t) => {
				const s = await session(t);
				await overThreshold(s, BACKGROUND);
				const blocking: unknown[] = [];
				const done: Promise<unknown>[] = [];
				const compact = probe.contextEngine!.compact!;
				probe.contextEngine!.compact = (c, api, context) => {
					done.push(
						new Promise((resolve) => setTimeout(resolve, 20)).then(() => s.durable.waitForTask(api.taskId, ctx)),
					);
					blocking.push(c.reason);
					return compact(c, api, context);
				};
				if (!fits) s.engine.counter = (messages) => count(messages, "OLD-HISTORY");
				const sent = await s.delta(async () => {
					await s.ask(NEXT);
					for (let i = 0; i < 200 && !done.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
					await Promise.all(done);
				});
				assert.deepEqual(blocking, ["threshold"]);
				assert.deepEqual(sent, fits ? { main: 1, summary: 0 } : { main: 0, summary: 1 });
				assert.deepEqual(await s.stops(), fits ? [] : ["too-large"]);
			});
		}
	},
);

test("manual compaction is not intercepted", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	await overThreshold(s, { enabled: false });
	assert.equal((await s.ask("second")).status, "done");
	s.engine.counter = () => 200_000;
	const run = async () => void (await s.durable.waitForTask(await s.conv.compact("focus", ctx), ctx));
	assert.deepEqual(await s.delta(run), { main: 0, summary: 1 });
});

test("a real overflow gets at most one safe recovery", { timeout: 120_000 }, async (t) => {
	const POLICY = { reserveTokens: 1_000, backgroundTokens: 0 };
	for (const [name, overflows, unsafe, expected, stops] of [
		["recovers", 1, false, { main: 2, summary: 1 }, []],
		["overflows again", 2, false, { main: 2, summary: 1 }, []],
		["no safe recovery", 1, true, { main: 1, summary: 0 }, ["overflow"]],
	] as const) {
		await t.test(name, async (t) => {
			const s = await session(t);
			await overThreshold(s, POLICY);
			s.script.overflows = overflows;
			let refused = false;
			s.script.onOverflow = () => {
				refused = true;
			};
			if (unsafe) s.engine.counter = () => (refused ? 200_000 : 5_000);
			let status = "";
			assert.deepEqual(
				await s.delta(async () => {
					status = (await s.ask(NEXT)).status;
				}),
				expected,
			);
			assert.equal(status, name === "recovers" ? "done" : "unanswered");
			assert.deepEqual(await s.stops(), stops);
		});
	}
});

/** Two turns of 150,000 characters: the second is only admitted with an emergency cut. */
async function needsCut(s: Session) {
	assert.equal((await s.ask(`GOAL ${"x".repeat(150_000)}`)).status, "done");
	return `SECOND ${"y".repeat(150_000)}`;
}

/** Wraps the engine's conversation so a test can fail or race its commits. */
function onCommit(s: Session, wrap: (conv: Conversation) => Conversation["commit"]) {
	const open = s.engine.conversation.bind(s.engine);
	s.engine.conversation = async (id, context) => {
		const conv = await open(id, context);
		return new Proxy(conv, {
			get: (target, key) => {
				if (key === "commit") return wrap(target);
				const value = Reflect.get(target, key) as unknown;
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
	};
	return () => {
		s.engine.conversation = open;
	};
}

test("a request that needs a cut is sent with it", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	const second = await needsCut(s);
	assert.equal(await s.cuts(), 0);
	assert.deepEqual(await s.delta(() => s.ask(second)), { main: 1, summary: 0 });
	assert.equal(await s.cuts(), 1);
});

test(
	"every unresolved failure sends nothing, records no cut and the next valid request is sent once",
	{ timeout: 120_000 },
	async (t) => {
		/** A native head marker moves between the read and the first commit. */
		const raceHead = (s: Session) => {
			let raced = false;
			return onCommit(
				s,
				(conv) =>
					(async (change, context) => {
						if (!raced) {
							raced = true;
							await conv.commit(async (tx) => {
								const head = (await tx.latestEntryId(conv.id))!;
								await tx.appendEntry(conv.id, { kind: "test.head", head, data: {} });
							}, context);
						}
						return conv.commit(change, context);
					}) as Conversation["commit"],
			);
		};
		const failures: [string, string, (s: Session) => () => void, boolean?][] = [
			[
				"an assessment that throws",
				"unverifiable",
				(s) => {
					s.engine.counter = () => {
						throw new Error("broken counter");
					};
					return () => {
						delete s.engine.counter;
					};
				},
			],
			[
				"a message that cannot be bound",
				"unverifiable",
				() => {
					const request = probe.contextEngine!.request!;
					const foreign: Message = { role: "user", timestamp: 1, content: "not in the log" };
					probe.contextEngine!.request = (messages, api, context) => request([...messages, foreign], api, context);
					return () => {
						probe.contextEngine!.request = request;
					};
				},
			],
			[
				"a commit that fails",
				"unverifiable",
				(s) => {
					let records = false;
					const record = s.engine.record.bind(s.engine);
					s.engine.record = (...args) => {
						records = true;
						return record(...args);
					};
					return onCommit(
						s,
						(conv) =>
							((change, context) => {
								if (!records) return Promise.reject(new Error("store down"));
								return conv.commit(change, context);
							}) as Conversation["commit"],
					);
				},
			],
			["a compaction that lands before the commit", "history-changed", raceHead],
			["the same without a cut to commit", "history-changed", raceHead, false],
		];
		for (const [name, reason, inject, cut = true] of failures) {
			await t.test(name, async (t) => {
				const s = await session(t);
				const second = cut ? await needsCut(s) : "second";
				const restore = inject(s);
				const stopped = await s.delta(async () => assert.equal((await s.ask(second)).reason, "aborted"));
				assert.deepEqual(stopped, { main: 0, summary: 0 });
				assert.equal(await s.cuts(), 0);
				assert.deepEqual(await s.stops(), [reason]);
				assert.equal((await s.engine.report(s.conv, ctx)).stop, reason);
				restore();
				assert.deepEqual(await s.delta(async () => assert.equal((await s.ask("corrected")).status, "done")), {
					main: 1,
					summary: 0,
				});
				assert.equal((await s.engine.report(s.conv, ctx)).stop, undefined);
			});
		}
	},
);

test("a single failure is retried and the request sent", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	const second = await needsCut(s);
	let failed = 0;
	onCommit(
		s,
		(conv) =>
			((change, context) =>
				failed++ ? conv.commit(change, context) : Promise.resolve(false)) as Conversation["commit"],
	);
	assert.deepEqual(await s.delta(() => s.ask(second)), { main: 1, summary: 0 });
	assert.equal(failed, 2);
	assert.deepEqual(await s.stops(), []);
});

test(
	"the request is judged for the model it is sent to, not one configured meanwhile",
	{ timeout: 60_000 },
	async (t) => {
		const s = await session(t);
		const request = probe.contextEngine!.request!;
		probe.contextEngine!.request = async (messages, api, context) => {
			const model = (await s.conv.agent(ctx)).model!;
			await s.conv.configure({ model: { provider: model.provider, modelId: "gone" } }, ctx);
			return request(messages, api, context);
		};
		assert.deepEqual(await s.delta(() => s.ask("go")), { main: 1, summary: 0 });
	},
);

test(
	"an oversized input stops with a reason the model never sees; a smaller one is sent",
	{ timeout: 60_000 },
	async (t) => {
		const s = await session(t);
		assert.equal((await s.ask("goal")).status, "done");
		const stopped = await s.delta(async () =>
			assert.equal((await s.ask(`HUGE ${"z".repeat(300_000)}`)).reason, "aborted"),
		);
		assert.deepEqual(stopped, { main: 0, summary: 0 });
		assert.deepEqual(await s.stops(), ["too-large"]);
		assert.equal(await s.cuts(), 0);
		// The oversized message is older history now and an emergency cut drops it.
		assert.deepEqual(await s.delta(async () => assert.equal((await s.ask("shorter")).status, "done")), {
			main: 1,
			summary: 0,
		});
		const row = (await s.conv.entries({}, 100, undefined, ctx)).items.find((r) => r.kind === Stop.kind)!;
		// No model message: not in a request, a native summary, the history tools or a chapter source, and nothing for a
		// reader without the renderer (0.1.0) to draw.
		assert.equal(row.model, undefined);
		const view = await s.conv.context(ctx);
		assert.equal(view.contributions[view.entries.findIndex((e) => e.id === row.id)]?.length, 0);
		assert.ok(!JSON.stringify([view.messages, s.requests, await history(s.conv, ctx)]).includes("too-large"));
		const log = await history(s.conv, ctx);
		assert.ok(!log.some((e) => e.id === String(row.id)));
	},
);

test(
	"the request stops even when the reason cannot be saved, and the Inspector shows it",
	{ timeout: 60_000 },
	async (t) => {
		const s = await session(t);
		onCommit(
			s,
			(conv) =>
				((change, context) =>
					conv.commit((tx) => {
						const guarded = new Proxy(tx, {
							get: (target, key) => {
								const value = Reflect.get(target, key) as unknown;
								if (typeof value !== "function") return value;
								if (key !== "appendEntry") return value.bind(target);
								return (...args: unknown[]) => {
									if ((args[1] as { kind?: string }).kind === Stop.kind) throw new Error("disk full");
									return (value as (...a: unknown[]) => unknown).apply(target, args);
								};
							},
						});
						return change(guarded);
					}, context)) as Conversation["commit"],
		);
		const stopped = await s.delta(async () => assert.equal((await s.ask("z".repeat(300_000))).reason, "aborted"));
		assert.deepEqual(stopped, { main: 0, summary: 0 });
		assert.deepEqual(await s.stops(), []);
		assert.equal((await s.engine.report(s.conv, ctx)).stop, "too-large");
	},
);

test(
	"the installed worker stops an oversized request and declines a summary it does not need",
	{ timeout: 60_000 },
	async (t) => {
		const ROOT = mkdtempSync(join(tmpdir(), "context-worker-"));
		t.after(() => rmSync(ROOT, { recursive: true, force: true }));
		const src = fileURLToPath(new URL("../", import.meta.url));
		cpSync(src, ROOT, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
		const own = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
		t.after(() => own.close(ctx));
		const h = await testHarness(own, { plugins: [ROOT] }, ctx);
		t.after(() => h.close(ctx));
		let main = 0;
		let summary = 0;
		h.respond(
			Array.from({ length: 6 }, () => (request) => {
				const system = request.messages.find((m) => m.role === "system");
				if (system && textOf(system).startsWith("You are a context summarization")) summary++;
				else main++;
				return fauxAssistantMessage([fauxText("ok")]);
			}),
		);
		assert.equal((await h.ask("start", ctx)).status, "done");
		const conv = await (await h.harness(ctx)).durable.root(ctx);
		await conv.configure({ compaction: { enabled: true, keepRecentTokens: 1, ...BLOCKING } }, ctx);
		assert.equal((await h.ask(NEXT, ctx)).status, "done");
		assert.deepEqual([main, summary], [2, 0]);
		assert.equal((await h.ask("z".repeat(300_000), ctx)).status, "unanswered");
		assert.deepEqual([main, summary], [2, 0]);
		const rows = (await conv.entries({}, 100, undefined, ctx)).items;
		assert.ok(rows.some((r) => r.kind === Stop.kind));
	},
);
