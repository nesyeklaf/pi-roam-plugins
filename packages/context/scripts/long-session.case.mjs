// Run through long-session.mjs. One session, many tool rounds; every main request is checked as the provider gets it,
// with a count and a parser of this file's own.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { accounted, invalid, keyOf, listedRules, stepsBlock, textOf } from "./request.mjs";

const DIR = import.meta.dirname;
const ROOT = join(DIR, "new");
const HOME = join(DIR, "home");
process.env.HOME = process.env.USERPROFILE = HOME;

const [FAMILY, HISTORIAN] = process.env.LONG_RUN.split("-");
const OTHER = FAMILY === "claude" ? "gpt" : "claude";
/** min(family ceiling, window less 20,000): the send limits of the spec. */
const LIMIT = { claude: 380_000, gpt: 252_000 };
const ROUNDS = Number(process.env.LONG_ROUNDS);
const PER_TURN = 5;
const TURNS = Math.ceil(ROUNDS / PER_TURN);
const at = (share) => Math.max(2, Math.round(TURNS * share));
const EVENTS = {
	paneEdit: at(0.3),
	compaction: at(0.7),
	huge: at(0.55),
	toOther: at(0.65),
	back: at(0.85),
	restarts: [at(0.25), at(0.75)],
	portCorrection: at(0.2),
};

/** A count of its own: three UTF-8 bytes per token, a fixed price per image. The faux provider reports it as usage. */
const sizeOf = (m) => {
	let bytes = 0;
	let images = 0;
	const add = (text) => {
		bytes += Buffer.byteLength(text);
	};
	if (m.role === "system") add(JSON.stringify([m.sections, m.toolsAdded, m.toolsRemoved]));
	if (typeof m.content === "string") add(m.content);
	else
		for (const b of m.content ?? []) {
			if (b.type === "image") images++;
			else if (b.type === "toolCall") add(b.name + JSON.stringify(b.arguments));
			else add(b.text ?? b.thinking ?? "");
		}
	return Math.ceil(bytes / 3) + images * 1_600 + 4;
};
const count = (messages) => messages.reduce((total, m) => total + sizeOf(m), 0);
globalThis.__count = count;

/** Deterministic filler that does not compress into one token and has lines. */
const words = ["export", "offline", "sqlite", "index", "worker", "retry", "schema", "branch", "cursor", "chapter"];
const filler = (seed, chars) => {
	let out = "";
	for (let i = seed; out.length < chars; i = (i * 31 + 7) % 10_007)
		out += `${words[i % words.length]} ${i}${i % 9 === 0 ? "\n" : " "}`;
	return out.slice(0, chars);
};
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

it(`long session ${process.env.LONG_RUN}`, async () => {
	mkdirSync(join(HOME, ".pi", "agent"), { recursive: true });
	if (HISTORIAN === "disabled")
		writeFileSync(join(HOME, ".pi", "agent", "pi-context.json"), JSON.stringify({ historian: { enabled: false } }));

	const stats = {
		requests: 0,
		historianCalls: 0,
		summaryCalls: 0,
		historianStarts: [],
		maxShare: 0,
		slowest: { request: 0, compact: 0 },
		breaks: {},
		stops: {},
		/** How much the checks had to judge. */
		maxHidden: 0,
		maxImages: 0,
		truncatedRequests: 0,
		toolErrors: 0,
	};
	const failures = {};
	const fail = (check, detail) => {
		failures[check] ??= { count: 0, first: detail };
		failures[check].count++;
	};

	let captured;
	globalThis.longSession = {
		hook: async (kind, run, input) => {
			const start = performance.now();
			try {
				const out = await run();
				if (kind === "request") captured = input;
				return out;
			} finally {
				stats.slowest[kind] = Math.max(stats.slowest[kind], Math.round(performance.now() - start));
			}
		},
	};

	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [ROOT] }, ctx);
		try {
			const conv = async () => (await h.harness(ctx)).durable.root(ctx);
			/** Entry ID of each logged message, read as the log grows. */
			const ids = new Map();
			let newest = 0;
			const readLog = async () => {
				const c = await conv();
				let cursor;
				const found = [];
				do {
					const page = await c.entries({}, 64, cursor, ctx);
					found.push(...page.items.filter((row) => row.id > newest));
					cursor = page.items.every((row) => row.id > newest) ? page.next : undefined;
				} while (cursor);
				for (const row of found) {
					newest = Math.max(newest, row.id);
					for (const m of row.model ?? []) ids.set(keyOf(m), row.id);
				}
			};

			let turn = 0;
			let userText = "";
			let actions = [];
			let family = FAMILY;
			let previous;
			const since = new Set();
			let rules = [];
			let pendingRules;
			let callInTurn = 0;

			const chapterCard = (prompt) => {
				stats.historianCalls++;
				stats.historianStarts.push(Date.now());
				if (HISTORIAN === "failing")
					return fauxAssistantMessage([], { stopReason: "error", errorMessage: "529 overloaded" });
				const card = `- work summarized ${stats.historianCalls}\n${filler(stats.historianCalls, 3_000)}`;
				return fauxAssistantMessage([fauxText(`${card}\n${stepsBlock(prompt)}`)]);
			};

			const check = async (sent) => {
				stats.requests++;
				callInTurn++;
				const size = count(sent);
				stats.maxShare = Math.max(stats.maxShare, size / LIMIT[family]);
				const where = `turn ${turn}, request ${stats.requests}`;
				if (size > LIMIT[family]) fail("size", `${where}: ${size} > ${LIMIT[family]}`);
				const problems = invalid(sent);
				if (problems.length) fail("tool pairs", `${where}: ${problems[0]}`);
				const all = sent.map(textOf);
				const marker = userText.slice(0, userText.indexOf(":") + 1);
				const whole = userText.length > 10_000 ? marker : userText;
				if (!sent.some((m) => m.role === "user" && textOf(m).includes(whole)))
					fail("latest user message", `${where}: ${marker}`);
				// The whole phrase: a clipped index line names the goal message without saying what the goal is.
				if (!all.some((text) => text.includes("GOAL-MARK: build the offline export tool"))) fail("goal", where);
				if (pendingRules) [rules, pendingRules] = [pendingRules, undefined];
				const shown = listedRules(sent);
				if (rules.length && JSON.stringify(shown) !== JSON.stringify(rules))
					fail("rules", `${where}: ${JSON.stringify(shown)} instead of ${JSON.stringify(rules)}`);
				const last = sent.at(-1);
				if (last?.role === "toolResult" && last.isError) {
					stats.toolErrors++;
					if (stats.toolErrors < 4) console.log(`tool error at ${where}: ${textOf(last).slice(0, 300)}`);
				}

				// Hidden entries: given to the hook, not sent. A shortened result keeps its place and counts as sent.
				const present = new Set(sent.map(keyOf));
				const covers = accounted(sent);
				const unaccounted = [];
				let hidden = 0;
				for (const m of captured) {
					if (m.role === "system" || present.has(keyOf(m))) continue;
					const id = ids.get(keyOf(m));
					if (id === undefined) continue;
					hidden++;
					if (!covers(id)) unaccounted.push(`${m.role} ${id}`);
				}
				stats.maxHidden = Math.max(stats.maxHidden, hidden);
				const images = sent
					.flatMap((m) => (Array.isArray(m.content) ? m.content : []))
					.filter((b) => b.type === "image");
				stats.maxImages = Math.max(stats.maxImages, images.length);
				if (all.some((text) => text.includes("[pruned "))) stats.truncatedRequests++;
				if (all.some((text) => text.startsWith("[pi-context handoff]"))) stats.firstHandoffTurn ??= turn;
				if (unaccounted.length)
					fail("hidden without label", `${where}: ${unaccounted.length}, first ${unaccounted.slice(0, 3)}`);

				// A cache break: the previous request is not the start of this one.
				const now = sent.map((m) => JSON.stringify(m));
				if (previous) {
					const i = previous.findIndex((m, i) => m !== now[i]);
					if (i >= 0) {
						const m = sent[i];
						const text = m ? textOf(m) : "";
						const cause = since.size
							? [...since].join("+")
							: text.startsWith("[pi-context handoff]")
								? "handoff"
								: text.startsWith("[pi-context step]")
									? "step replacement"
									: text.startsWith("[pi-context] ")
										? "rules"
										: text.startsWith("[pruned")
											? "prune"
											: (m?.role ?? "shorter");
						stats.breaks[cause] = (stats.breaks[cause] ?? 0) + 1;
					}
				}
				previous = now;
				since.clear();
			};

			const model = async (request) => {
				const system = request.messages.find((m) => m.role === "system");
				const whole = request.systemPrompt ?? (system ? JSON.stringify(system) : "");
				if (whole.includes("You write one chapter card")) return chapterCard(textOf(request.messages.at(-1)));
				if (whole.includes("You are a context summarization assistant")) {
					stats.summaryCalls++;
					// A faithful summarizer: it names the goal only if it was given it.
					const goal = request.messages.some((m) => m !== system && textOf(m).includes("GOAL-MARK"));
					const summary = goal ? "Goal GOAL-MARK: build the offline export tool." : "No goal was given.";
					return fauxAssistantMessage([fauxText(`SYNTHETIC-SUMMARY. ${summary} Earlier tasks are done.`)]);
				}
				await readLog();
				await check(request.messages);
				// An endless loop would ask for ever: end the turn after too many requests.
				if (callInTurn > PER_TURN + 3) {
					fail("endless retry", `turn ${turn}: ${callInTurn} requests`);
					return fauxAssistantMessage([fauxText("stop")]);
				}
				const next = actions.shift();
				if (!next) return fauxAssistantMessage([fauxText(`Done with U${turn}. ${filler(turn, 600)}`)]);
				if (next.rules) pendingRules = next.rules;
				return fauxAssistantMessage([fauxText(next.text), fauxToolCall("codemode", { code: next.code })], {
					stopReason: "toolUse",
				});
			};
			h.respond(Array.from({ length: 30_000 }, () => model));

			const tool = (name, args) => `await tools.roamkit__context__tools__${name}(${JSON.stringify(args)});`;
			const plan = (k) => {
				let text = `U${k}: task ${k}: implement part ${k} of the export tool and check it.`;
				const first = [];
				let after;
				if (k === 1) {
					// The goal comes after some background, as real first messages often do: no clipped line holds it.
					text =
						"U1: Background: this repository holds the old importer and the report builder. Nothing of them may be removed " +
						"without a check, and each change needs a test run on the sample data before it counts. " +
						"GOAL-MARK: build the offline export tool. Never use cloud services. Use port 7 for the test server.";
					first.push(tool("rules", { source: "Never use cloud services", text: "Use no cloud services." }));
					first.push(tool("rules", { source: "Use port 7 for the test server", text: "Use port 7." }));
					after = ["r1 Use no cloud services.", "r2 Use port 7."];
				} else if (k === EVENTS.portCorrection) {
					text = `U${k}: Correction: use port 8, not port 7, for the test server.`;
					first.push(tool("rules", { source: "use port 8, not port 7", text: "Use port 8.", replaces: "r2" }));
					after = rules.map((r) => (r.startsWith("r2 ") ? "r3 Use port 8." : r));
				} else if (k % 11 === 0) {
					const quote = `the result of task ${k - 3} is wrong`;
					text = `U${k}: Correction: ${quote}, redo it.`;
					first.push(tool("step", { title: `task ${k - 3}`, state: "open", correction: quote }));
				} else if (k % 7 === 0) text = `U${k}: OPEN-TASK: investigate why part ${k} fails. Do not finish it yet.`;
				if (k === 2) first.push(tool("notebook", { action: "write", content: "NOTE-1: keep the export offline." }));
				if (k === EVENTS.huge) text = `U${k}: HUGE ${filler(k, 1_500_000)}`;
				const list = [];
				for (let r = 0; r < PER_TURN; r++) {
					const n = (k - 1) * PER_TURN + r;
					const chars = n % 10 === 9 ? 30_000 : 1_500 + ((n * 977) % 10_000);
					const calls = r === 0 ? first : [];
					if (r === PER_TURN - 1 && !/OPEN-TASK|HUGE/.test(text) && k % 11 !== 0)
						calls.push(tool("step", { title: `task ${k}`, state: "completed" }));
					const image = n % 13 === 12 ? `image("data:image/png;base64,${PNG}");` : "";
					list.push({
						code: `${calls.join("\n")}\n${image}\nconst words=${JSON.stringify(words)};const filler=${filler};return 'R${n} '+filler(${n},${chars})`,
						text: `Analysis ${n}. ${filler(n + 3, 1_200 + ((n * 613) % 2_800))}`,
						...(r === 0 && after && { rules: after }),
					});
				}
				return { text, list };
			};

			const pane = async (change) => {
				const copy = join(DIR, "pane");
				cpSync(ROOT, copy, { recursive: true });
				const { Engine } = await import(pathToFileURL(join(copy, "src", "engine.ts")).href);
				const opened = await h.harness(ctx);
				const engine = new Engine(() => opened);
				const result = await engine.userRules(await conv(), change, ctx);
				engine.close();
				assert.equal(result.rejected, undefined);
				rules = result.rules.map((r) => `${r.id} ${r.text}`);
				since.add("pane edit");
			};
			const stops = async () => {
				const c = await conv();
				let cursor;
				const found = [];
				do {
					const page = await c.entries({}, 256, cursor, ctx);
					found.push(...page.items.filter((r) => r.kind === "roamkit.context.stop"));
					cursor = page.next;
				} while (cursor);
				return found.reverse().map((r) => r.data.reason);
			};
			const configure = async (change) => (await conv()).configure(change, ctx);
			const setModel = async (name) => {
				const { model: current } = await (await conv()).agent(ctx);
				await configure({ model: { provider: current.provider, modelId: `${name}-test` } });
				family = name;
				previous = undefined;
				stats.breaks["model switch"] = (stats.breaks["model switch"] ?? 0) + 1;
			};

			if (FAMILY !== "claude") await setModel(FAMILY);
			delete stats.breaks["model switch"];
			const started = Date.now();
			let recordedStops = 0;
			for (turn = 1; turn <= TURNS; turn++) {
				if (EVENTS.restarts.includes(turn)) {
					await h.restart(ctx);
					since.add("restart");
				}
				if (turn === EVENTS.paneEdit) {
					await pane({ id: "r1", text: "Use no cloud services at all." });
					await pane({ add: "Answer in German." });
				}
				if (turn === EVENTS.compaction) {
					await configure({ compaction: { keepRecentTokens: 4_000 } });
					const durable = (await h.harness(ctx)).durable;
					const done = await durable.waitForTask(await (await conv()).compact(undefined, ctx), ctx);
					if (done.state.outcome.status !== "completed") fail("native compaction", done.state.outcome.status);
					since.add("native compaction");
				}
				if (turn === EVENTS.toOther) await setModel(OTHER);
				if (turn === EVENTS.back) await setModel(FAMILY);
				const { text, list } = plan(turn);
				userText = text;
				actions = list;
				callInTurn = 0;
				const record = await h.ask(text, ctx);
				if (record.status !== "done") {
					const reasons = await stops();
					const added = reasons.slice(recordedStops);
					recordedStops = reasons.length;
					if (!added.length) fail("stop without reason", `turn ${turn}: ${record.status} ${record.reason ?? ""}`);
					for (const reason of added) stats.stops[reason] = (stats.stops[reason] ?? 0) + 1;
					if (turn !== EVENTS.huge) fail("unexpected stop", `turn ${turn}: ${added.join() || record.reason}`);
					since.add("stop");
				} else if (turn === EVENTS.huge) console.log("note: the huge message was answered, not stopped");
				if (turn % 20 === 0)
					console.log(
						`turn ${turn}/${TURNS}: ${stats.requests} requests, ${Math.round((Date.now() - started) / 1000)} s, max share ${stats.maxShare.toFixed(2)}, failures ${Object.keys(failures).join() || "none"}`,
					);
			}
			for (let i = 0; i < 20; i++) await delay(50);

			// Totals from the log.
			const c = await conv();
			let cursor;
			const rows = [];
			do {
				const page = await c.entries({}, 512, cursor, ctx);
				rows.push(...page.items);
				cursor = page.next;
			} while (cursor);
			const data = (kind) => rows.filter((r) => r.kind === `roamkit.context.${kind}`).map((r) => r.data);
			const cuts = {};
			for (const cut of [...data("cut"), ...data("replacement")]) cuts[cut.trigger] = (cuts[cut.trigger] ?? 0) + 1;
			const chapters = data("chapter");
			const budget = data("historian")[0]?.budget;
			if (new Set(chapters.map((card) => card.fromEntryId)).size !== chapters.length)
				fail("chapter twice", `${chapters.length} chapters`);
			if (HISTORIAN === "disabled" && stats.historianCalls) fail("disabled historian called", stats.historianCalls);
			// Three per pause, and pauses of 2, 4, 8 minutes and more.
			const minutes = (Date.now() - started) / 60_000;
			const allowed = 3 * (1 + Math.ceil(Math.log2(minutes / 2 + 2)));
			if (HISTORIAN === "failing" && stats.historianCalls > allowed)
				fail("endless retry", `${stats.historianCalls} historian calls in ${minutes.toFixed(1)} min`);
			if (stats.summaryCalls > 3) fail("endless retry", `${stats.summaryCalls} summary calls`);
			if (h.errors.length) fail("harness error", String(h.errors[0].error ?? h.errors[0]).slice(0, 300));
			const result = {
				run: process.env.LONG_RUN,
				rounds: TURNS * PER_TURN,
				requests: stats.requests,
				maxShareOfLimit: Number(stats.maxShare.toFixed(3)),
				historianCalls: stats.historianCalls,
				chapters: chapters.length,
				historianFailures: budget?.failures ?? 0,
				summaryCalls: stats.summaryCalls,
				cuts,
				stepMarks: data("step").length,
				maxHidden: stats.maxHidden,
				firstHandoffTurn: stats.firstHandoffTurn,
				maxImages: stats.maxImages,
				requestsWithShortenedOutput: stats.truncatedRequests,
				stops: stats.stops,
				cacheBreaks: stats.breaks,
				slowestHookMs: stats.slowest,
				toolErrors: stats.toolErrors,
				minutes: Number(minutes.toFixed(1)),
				failures,
			};
			console.log(`RESULT ${JSON.stringify(result)}`);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await server.close(ctx);
		rmSync(HOME, { recursive: true, force: true });
	}
	assert.deepEqual(failures, {});
});
