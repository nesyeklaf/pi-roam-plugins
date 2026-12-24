// Task 1.4: what a hook can do to stop a provider request on the installed Durable harness.
// The fixture plugin only forwards its hooks to this file through globalThis (the test worker runs in this process),
// so every variant, the stop helper included, is code of this file.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Context, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	type CompactionSettings,
	fauxAssistantMessage,
	fauxText,
	type Harness,
	type HookApi,
	LiveDoc,
	type Message,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";

/** Ends the task without a provider request. Never returns: returning, or an ordinary throw, lets the host send. */
async function stopTask(durable: Pick<Harness, "abortTask">, taskId: TaskId, context: Context): Promise<never> {
	const signal = context.abortSignal!;
	try {
		// The hook's own context: abortTask also waits for this invocation, so only the abort itself can end the wait.
		await durable.abortTask(taskId, context);
	} catch (error) {
		if (!signal.aborted) console.warn("Pi Context: could not cancel the request", error);
	}
	// A failed cancel holds the request until a person aborts.
	if (!signal.aborted) await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
	throw signal.reason;
}

/** The text the host's summarizer reads (Durable's `serializeConversation`, which v1 does not export). */
function serialized(messages: readonly Message[]) {
	const textOf = (content: Message["content"]) =>
		typeof content === "string" ? content : content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
	const parts: string[] = [];
	for (const m of messages) {
		if (m.role === "assistant") {
			const text = m.content.flatMap((b) => (b.type === "text" ? [b.text] : []));
			const calls = m.content.flatMap((b) =>
				b.type === "toolCall"
					? [
							`${b.name}(${Object.entries(b.arguments)
								.map(([k, v]) => `${k}=${JSON.stringify(v)}`)
								.join(", ")})`,
						]
					: [],
			);
			if (text.length) parts.push(`[Assistant]: ${text.join("\n")}`);
			if (calls.length) parts.push(`[Assistant tool calls]: ${calls.join("; ")}`);
		} else if (m.role === "user" || m.role === "toolResult") {
			const text = textOf(m.content);
			if (!text.length) continue;
			if (m.role === "user") parts.push(`[User]: ${text}`);
			else if (text.length <= 2000) parts.push(`[Tool result]: ${text}`);
			else
				parts.push(
					`[Tool result]: ${text.slice(0, 2000)}\n\n[... ${text.length - 2000} more characters truncated]`,
				);
		}
	}
	return parts.join("\n\n");
}
/** The fixed parts of the native summary request on both probed builds. */
const SUMMARY_SYSTEM_CHARS = 310;
const SUMMARY_PROMPT_CHARS = 993;

type Probe = {
	request?: (durable: Harness, api: HookApi, context: Context) => Promise<void>;
	compact?: (
		compaction: { reason: string; messages: readonly Message[]; instructions?: string },
		durable: Harness,
		api: HookApi,
		context: Context,
	) => Promise<{ kind: "decline" } | undefined>;
};
const probe = globalThis as { contextProbe?: Probe };

const WORKER = `
import { contribute, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { CompactionTask, defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
const me = plugin("roamkit.probe");
export default defineFacet((host) => {
	contribute(host, me.id("runtime"), (part) => {
		const harness = part.registry(SessionHarness);
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: me.id("hooks"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (_, api, ctx) => globalThis.contextProbe?.request?.(harness.value.durable, api, ctx),
					}),
					hook(CompactionTask, {
						beforeCompact: (c, api, ctx) =>
							globalThis.contextProbe?.compact?.(c, harness.value.durable, api, ctx),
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
	dir = mkdtempSync(join(tmpdir(), "context-probe-"));
	writeFileSync(
		join(dir, "plugin.json"),
		JSON.stringify({
			name: "roamkit.probe",
			version: "0.0.1",
			title: "Probe",
			description: "Dispatch probe",
			requires: ["pi.harness"],
		}),
	);
	writeFileSync(join(dir, "worker.ts"), WORKER);
	server = await testServer({ plugins: [dir, TEST_MODEL_PROVIDER] }, ctx);
});
after(async () => {
	await server?.close(ctx);
	rmSync(dir, { recursive: true, force: true });
});

type Summary = { messages: readonly Message[]; maxTokens: number | undefined; window: number; modelMax: number };
/** A fresh session whose provider counts every request it receives, summaries apart from main requests. */
async function session(t: TestContext) {
	probe.contextProbe = {};
	const h = await testHarness(server, { plugins: [dir] }, ctx);
	t.after(async () => {
		delete probe.contextProbe;
		await h.close(ctx);
	});
	const calls = { main: 0, summary: 0 };
	const summaries: Summary[] = [];
	const failSummary = { on: false };
	const textOf = (m: Message) =>
		typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
	h.respond(
		Array.from({ length: 20 }, () => (request, options, _, model) => {
			const system = request.messages.find((m) => m.role === "system");
			if (system && textOf(system).startsWith("You are a context summarization assistant")) {
				calls.summary++;
				summaries.push({
					messages: request.messages,
					maxTokens: options?.maxTokens,
					window: model.contextWindow,
					modelMax: model.maxTokens,
				});
				return fauxAssistantMessage(
					[fauxText("summary")],
					failSummary.on ? { stopReason: "error", errorMessage: "invalid request" } : {},
				);
			}
			calls.main++;
			return fauxAssistantMessage([fauxText(`answer ${"a".repeat(2000)}`)]);
		}),
	);
	const harness = await h.harness(ctx);
	const conv = await harness.durable.root(ctx);
	const delta = async (run: () => Promise<unknown>) => {
		const from = { ...calls };
		await run();
		return { main: calls.main - from.main, summary: calls.summary - from.summary };
	};
	return { h, conv, durable: harness.durable, calls, delta, summaries, failSummary, textOf };
}
type Session = Awaited<ReturnType<typeof session>>;

/** One ordinary turn, then a compaction policy under which the next request is over the threshold. */
async function overThreshold(s: Session, policy: CompactionSettings) {
	probe.contextProbe = {};
	assert.equal((await s.h.ask(`start ${"x".repeat(8000)}`, ctx)).status, "done");
	await s.conv.configure({ compaction: { enabled: true, keepRecentTokens: 100, ...policy } }, ctx);
}
// faux-1 has a 128000 window: blocking above 1000 tokens.
const BLOCKING = { reserveTokens: 127_000, backgroundTokens: 0 };
const next = () => `next ${"y".repeat(800)}`;

const installed = () => {
	const require = createRequire(fileURLToPath(import.meta.resolve("@earendil-works/pi-roam/v1/testing")));
	const durable = dirname(require.resolve("@earendil-works/pi-durable"));
	const roam = dirname(dirname(require.resolve("@earendil-works/pi-durable/package.json")));
	const read = (file: string) => {
		try {
			return readFileSync(file, "utf8");
		} catch {
			return undefined;
		}
	};
	const version = (name: string) => JSON.parse(read(join(roam, name, "package.json"))!).version as string;
	const harness = createHash("sha256");
	for (const f of ["compaction", "generation", "scheduler"])
		harness.update(read(join(durable, "harness", `${f}.js`))!);
	const build = read(join(roam, "..", "..", "build-info.json"));
	return {
		roam: version("pi-roam"),
		durable: version("pi-durable"),
		build: build ? (JSON.parse(build).sha as string).slice(0, 8) : "npm package",
		harness: harness.digest("hex").slice(0, 8),
		node: process.version,
		capsSummary: read(join(durable, "harness", "compaction.js"))!.includes("maxTokens: Math.min("),
	};
};

test("a thrown beforeRequest still sends the request", { timeout: 60_000 }, async (t) => {
	t.diagnostic(JSON.stringify(installed()));
	const s = await session(t);
	probe.contextProbe = {
		request: async () => {
			throw new Error("unsafe");
		},
	};
	assert.deepEqual(await s.delta(async () => assert.equal((await s.h.ask("go", ctx)).status, "done")), {
		main: 1,
		summary: 0,
	});
});

test("stopTask sends nothing, and the next request is sent once", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	for (const swallow of [false, true]) {
		probe.contextProbe = {
			request: async (durable, api, context) => {
				const stopped = stopTask(durable, api.taskId, context);
				// Once the abort mark is committed, even a hook that swallows the abort cannot send.
				await (swallow ? stopped.catch(() => {}) : stopped);
			},
		};
		const stopped = await s.delta(async () => {
			const record = await s.h.ask("unsafe", ctx);
			assert.equal(record.status, "unanswered");
			assert.equal((record as { reason?: string }).reason, "aborted");
		});
		assert.deepEqual(stopped, { main: 0, summary: 0 });
		probe.contextProbe = {};
		assert.deepEqual(await s.delta(async () => assert.equal((await s.h.ask("safe", ctx)).status, "done")), {
			main: 1,
			summary: 0,
		});
	}
});

// Why stopTask must not wait with a context the abort leaves alone: that wait is on the hook's own invocation.
test("abortTask with a non-cancellable context does not return inside the hook", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	let returned: boolean | undefined;
	probe.contextProbe = {
		request: async (durable, api, context) => {
			returned = await Promise.race([
				durable.abortTask(api.taskId, ctx).then(() => true),
				new Promise<boolean>((resolve) => setTimeout(resolve, 1000, false)),
			]);
			assert.equal(context.abortSignal!.aborted, true);
			throw context.abortSignal!.reason;
		},
	};
	assert.deepEqual(await s.delta(() => s.h.ask("unsafe", ctx)), { main: 0, summary: 0 });
	assert.equal(returned, false);
});

test("a failed abortTask holds the request until a person aborts", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	const held = Promise.withResolvers<void>();
	probe.contextProbe = {
		request: (_, api, context) => {
			held.resolve();
			return stopTask({ abortTask: async () => Promise.reject(new Error("store down")) }, api.taskId, context);
		},
	};
	const stopped = await s.delta(async () => {
		const asked = s.h.ask("unsafe", ctx);
		await held.promise;
		await new Promise((resolve) => setTimeout(resolve, 200));
		await s.conv.abort(ctx);
		assert.equal((await asked).status, "unanswered");
	});
	assert.deepEqual(stopped, { main: 0, summary: 0 });
	probe.contextProbe = {};
	assert.equal((await s.delta(() => s.h.ask("safe", ctx))).main, 1);
});

/** How a hook tells a compaction the generation waits for from one beside it. */
const status = async (api: HookApi, context: Context) =>
	(await api.snapshot(LiveDoc, api.conversationId, context))?.compactions?.find((c) => c.taskId === api.taskId);

test("blocking threshold: decline and throw still send; only an abort stops", { timeout: 90_000 }, async (t) => {
	type Hook = NonNullable<Probe["compact"]>;
	const stopSelf: Hook = (_, durable, api, context) => stopTask(durable, api.taskId, context);
	const stopOwner: Hook = async (_, durable, api, context) => {
		const owner = (await durable.getTask(api.taskId, context))!.owner!;
		return stopTask(durable, owner, context);
	};
	const decline: Hook = async () => ({ kind: "decline" });
	const variants: [string, Probe, { main: number; summary: number }, string][] = [
		["native summary", {}, { main: 1, summary: 1 }, "done"],
		["decline", { compact: decline }, { main: 1, summary: 0 }, "done"],
		[
			"throw",
			{
				compact: async () => {
					throw new Error("unsafe");
				},
			},
			{ main: 1, summary: 1 },
			"done",
		],
		["abort the compaction", { compact: stopSelf }, { main: 0, summary: 0 }, "model_error"],
		["abort the generation", { compact: stopOwner }, { main: 0, summary: 0 }, "aborted"],
		[
			"decline, then stop before the request",
			{ compact: decline, request: (d, api, c) => stopTask(d, api.taskId, c) },
			{ main: 0, summary: 0 },
			"aborted",
		],
	];
	for (const [name, hooks, expected, outcome] of variants) {
		await t.test(name, async (t) => {
			const s = await session(t);
			await overThreshold(s, BLOCKING);
			let seen: unknown;
			probe.contextProbe = {
				...hooks,
				compact: async (c, durable, api, context) => {
					const live = await status(api, context);
					seen = { reason: c.reason, blocking: live?.blocking, trigger: live?.trigger };
					return hooks.compact?.(c, durable, api, context);
				},
			};
			let record: { status: string; reason?: string; detail?: unknown } | undefined;
			const delta = await s.delta(async () => {
				record = await s.h.ask(next(), ctx);
			});
			assert.deepEqual(delta, expected);
			assert.deepEqual(seen, { reason: "threshold", blocking: true, trigger: "threshold" });
			assert.equal(outcome === "done" ? record!.status : record!.reason, outcome);
			if (outcome === "model_error") assert.equal(record!.detail, "Compaction was aborted");
			probe.contextProbe = {};
			await s.conv.configure({ compaction: { enabled: false } }, ctx);
			assert.deepEqual(await s.delta(() => s.h.ask("safe", ctx)), { main: 1, summary: 0 });
		});
	}
	await t.test("a failed native summary sends nothing", async (t) => {
		const s = await session(t);
		await overThreshold(s, BLOCKING);
		s.failSummary.on = true;
		assert.deepEqual(await s.delta(() => s.h.ask(next(), ctx)), { main: 0, summary: 1 });
	});
});

test("live state tells background and manual compaction from blocking", { timeout: 60_000 }, async (t) => {
	const s = await session(t);
	// Above 500 tokens in the background, blocking only above 127000.
	await overThreshold(s, { reserveTokens: 1000, backgroundTokens: 126_500 });
	const seen: unknown[] = [];
	const done: TaskId[] = [];
	probe.contextProbe = {
		compact: async (c, _, api, context) => {
			const live = await status(api, context);
			seen.push({ reason: c.reason, blocking: live?.blocking });
			done.push(api.taskId);
			return { kind: "decline" };
		},
	};
	assert.equal((await s.delta(() => s.h.ask(next(), ctx))).main, 1);
	while (!done.length) await new Promise((resolve) => setTimeout(resolve, 10));
	await s.durable.waitForTask(done[0]!, ctx);
	await s.conv.configure({ compaction: { enabled: false, keepRecentTokens: 100 } }, ctx);
	await s.durable.waitForTask(await s.conv.compact("focus", ctx), ctx);
	assert.deepEqual(seen, [
		{ reason: "threshold", blocking: false },
		{ reason: "manual", blocking: false },
	]);
});

test(
	"the hook can size the native summary request; the output cap differs by build",
	{ timeout: 60_000 },
	async (t) => {
		const build = installed();
		const s = await session(t);
		// A reserve small enough that 0.8 of it is below the model's output limit.
		await overThreshold(s, { reserveTokens: 1000, backgroundTokens: 0 });
		let hooked: { messages: readonly Message[]; instructions?: string } | undefined;
		probe.contextProbe = {
			compact: async (c) => {
				hooked = c;
				return undefined;
			},
		};
		await s.durable.waitForTask(await s.conv.compact("focus", ctx), ctx);
		const [sent] = s.summaries;
		assert.ok(sent && hooked);
		assert.equal(sent.messages.length, 2);
		const [system, user] = sent.messages.map(s.textOf);
		const head = `<conversation>\n${serialized(hooked.messages)}\n</conversation>\n\n`;
		const focus = `\n\nAdditional focus: ${hooked.instructions}`;
		assert.equal(hooked.instructions, "focus");
		assert.ok(user!.startsWith(head));
		assert.ok(user!.endsWith(focus));
		assert.equal(system!.length, SUMMARY_SYSTEM_CHARS);
		assert.equal(user!.length - head.length - focus.length, SUMMARY_PROMPT_CHARS);
		t.diagnostic(`window ${sent.window}, model output ${sent.modelMax}, summary maxTokens ${sent.maxTokens}`);
		assert.equal(sent.maxTokens, build.capsSummary ? Math.min(800, sent.modelMax) : undefined);
	},
);
