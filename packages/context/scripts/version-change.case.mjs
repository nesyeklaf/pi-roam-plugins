// Run through version-change.mjs, which puts the sources next to this file as `old` and `new`.
// One session and one store throughout; the plugin's code is swapped by apply and restart.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const DIR = import.meta.dirname;
const ROOT = join(DIR, "plugin");
const HOME = join(DIR, "home");
process.env.HOME = process.env.USERPROFILE = HOME;

// The settings both versions read at worker start.
const off = { historian: { enabled: false } };
const short = { tailTokens: 100, tailTurns: 1 };
const never = { coldPruneMinTokens: 10_000_000, warmPruneRatio: 10 };
const CONFIG = {
	quiet: { ...short, ...never, ...off },
	cut: { ...short, ...off, coldPruneMinTokens: 100, coldPruneMinSavings: 100 },
	chapter: {
		...never,
		defaultMaxContextTokens: 40_000,
		tailTokens: 500,
		tailTurns: 1,
		historianStartRatio: 0.35,
		historianSwapRatio: 0.7,
		historian: { chunkTokens: 4_000 },
	},
	stop: { ...off, maxContextTokens: 50 },
};
const configure = (name) => writeFileSync(join(HOME, ".pi", "agent", "pi-context.json"), JSON.stringify(CONFIG[name]));
const skip = (path) => !/[\\/](node_modules|test|\.git)$/.test(path);
const install = (version) => {
	rmSync(ROOT, { recursive: true, force: true });
	cpSync(join(DIR, version), ROOT, { recursive: true, filter: skip });
};
const textOf = (m) =>
	typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("");

/** What a provider would reject: calls and results that do not pair, or a request that does not start with the user. */
function invalid(messages) {
	const open = new Set();
	const problems = [];
	if (messages.find((m) => m.role !== "system")?.role !== "user") problems.push("first message is not from the user");
	for (const m of messages) {
		if (m.role === "toolResult") {
			if (!open.delete(m.toolCallId)) problems.push(`result without call ${m.toolCallId}`);
			continue;
		}
		if (m.role === "system") continue;
		if (open.size) problems.push(`call without result ${[...open]}`);
		if (m.role === "assistant") for (const b of m.content) if (b.type === "toolCall") open.add(b.id);
	}
	if (open.size) problems.push(`call without result ${[...open]}`);
	return problems;
}

it("keeps cuts, undo, notebook and entries across a version change and back", async () => {
	mkdirSync(join(HOME, ".pi", "agent"), { recursive: true });
	configure("quiet");
	install("old");

	let phase = "start";
	const failures = [];
	const check = (name, ok, detail = "") => {
		console.log(`${ok ? "ok  " : "FAIL"} [${phase}] ${name}${ok || !detail ? "" : `: ${detail}`}`);
		if (!ok) failures.push(`[${phase}] ${name}`);
	};
	const note = (text) => console.log(`note [${phase}] ${text}`);
	const warnings = [];
	const warn = console.warn;
	console.warn = (...args) => {
		warnings.push(`[${phase}] ${args.join(" ")}`);
		warn(...args);
	};

	const server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(server, { plugins: [ROOT] }, ctx);
		try {
			const seen = { main: 0, historian: 0, summary: 0, request: [] };
			const badRequests = [];
			let script;
			let historianFailures = 0;
			const model = (request) => {
				const system = request.messages.find((m) => m.role === "system");
				if (JSON.stringify(request).includes("You write one chapter card")) {
					seen.historian++;
					if (historianFailures > 0 && historianFailures--)
						return fauxAssistantMessage([], { stopReason: "error", errorMessage: "invalid request" });
					return fauxAssistantMessage([fauxText(`SYNTHETIC-CARD ${seen.historian}`)]);
				}
				if (system && textOf(system).startsWith("You are a context summarization assistant")) {
					seen.summary++;
					return fauxAssistantMessage([fauxText("SYNTHETIC-SUMMARY")]);
				}
				seen.main++;
				seen.request = request.messages;
				badRequests.push(...invalid(request.messages).map((p) => `[${phase}] ${p}`));
				if (!script) return fauxAssistantMessage([fauxText("ok")]);
				const code = script;
				script = undefined;
				return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
			};
			const ask = (content) => {
				h.respond(Array.from({ length: 20 }, () => model));
				return h.ask(content, ctx);
			};
			const turn = async (content = "synthetic turn") => assert.equal((await ask(content)).status, "done");
			const longTurn = () => turn(`synthetic turn. ${"lorem ipsum ".repeat(700)}`);
			/** Runs `code` as a codemode script of the model and returns the tool result. */
			const tool = async (code) => {
				script = code;
				await turn();
				return h.results().at(-1);
			};
			const call = async (name, args) => {
				const result = await tool(`return await tools.roamkit__context__tools__${name}(${JSON.stringify(args)})`);
				check(`${name} works`, !result.isError, result.text.slice(0, 300));
				return result.text;
			};

			const conv = async () => (await h.harness(ctx)).durable.root(ctx);
			const rows = async () => (await (await conv()).entries({ order: "ascending" }, 2000, undefined, ctx)).items;
			const data = async (kind) =>
				(await rows()).filter((r) => r.kind === `roamkit.context.${kind}`).map((r) => r.data);
			const cutIds = async () => (await data("cut")).map((c) => c.id);
			const undoneIds = async () => (await data("undo")).map((u) => u.undoneCutId);
			const handoffs = async () => (await data("cut")).filter((c) => c.kind === "handoff");

			let kept = [];
			const restart = async (config) => {
				configure(config);
				await h.restart(ctx);
			};
			const swap = async (version, config, name) => {
				kept = (await rows()).map((r) => JSON.stringify(r));
				phase = name;
				install(version);
				configure(config);
				await server.apply(ctx);
				await h.restart(ctx);
				const now = (await rows()).map((r) => JSON.stringify(r));
				check(
					`all ${kept.length} entries are unchanged`,
					kept.every((row, i) => now[i] === row),
				);
				// 0.1.0 refuses a page above 15,000 characters, later versions cap it.
				const probe = await tool(
					`try{await tools.roamkit__context__tools__history_read({entryId:'1',maxChars:22000});return 'CAPPED'}catch(e){return /expected <= 15000/.test(e.message)?'REFUSED':e.message}`,
				);
				const running = probe.text.match(/CAPPED|REFUSED/)?.[0] === "REFUSED" ? "old" : "new";
				assert.equal(running, version, `the ${version} source is installed: ${probe.text.slice(0, 200)}`);
			};

			const engines = {};
			const undo = async (version, id) => {
				if (!engines[version]) {
					const copy = join(DIR, `engine-${version}`);
					cpSync(join(DIR, version), copy, { recursive: true, filter: skip });
					engines[version] = (await import(pathToFileURL(join(copy, "src", "engine.ts")).href)).Engine;
				}
				const opened = await h.harness(ctx);
				const engine = new engines[version](() => opened);
				await engine.undo(await conv(), id, ctx);
				engine.close();
			};

			/** Big tool outputs, told apart by a marker in their middle, which a stub does not keep. */
			const marks = {};
			const shows = (name) =>
				seen.request.some(
					(m) =>
						m.role === "toolResult" && m.toolCallId === marks[name].call && textOf(m).includes(`MIDDLE-${name}`),
				);
			const makeCut = async (name) => {
				const big = await tool(`return '${name}'+'a'.repeat(6000)+'MIDDLE-'+'${name}'+'b'.repeat(6000)`);
				assert.ok(!big.isError);
				const row = (await rows()).findLast(
					(r) => r.model?.[0]?.role === "toolResult" && textOf(r.model[0]).includes(`MIDDLE-${name}`),
				);
				marks[name] = { entry: String(row.id), call: row.model[0].toolCallId };
				const covers = async () =>
					(await data("cut")).find((c) => c.pruned?.some((p) => p.entryId === marks[name].entry));
				// After an undo, automatic cuts wait until the request grew by a tenth.
				for (let i = 0; i < 8 && !(await covers()); i++) {
					await turn();
					await h.restart(ctx);
					await turn();
					if (!(await covers())) await longTurn();
				}
				const cut = await covers();
				assert.ok(cut, `no cut for ${name}`);
				await turn();
				check(`cut hides ${name}`, !shows(name));
				return cut;
			};
			/** Long turns until the historian wrote a chapter and a handoff was applied. */
			const archive = async () => {
				const before = { chapters: (await data("chapter")).length, handoffs: (await handoffs()).length };
				const grown = async () =>
					(await data("chapter")).length > before.chapters && (await handoffs()).length > before.handoffs;
				for (let i = 0; i < 40 && !(await grown()); i++) {
					await longTurn();
					for (let wait = 0; wait < 10 && !(await grown()); wait++) await delay(30);
				}
				const chapters = (await data("chapter")).length - before.chapters;
				const added = (await handoffs()).slice(before.handoffs);
				check("writes a chapter and applies a handoff", chapters > 0 && added.length > 0, `${chapters} chapters`);
				note(`${chapters} chapters, handoffs: ${added.map((c) => c.trigger).join(", ")}`);
				return added;
			};
			const notes = async () => call("notebook", { action: "read" });
			const hasNotes = async (...expected) => {
				const text = await notes();
				check(
					`notebook holds ${expected.join(", ")}`,
					expected.every((e) => text.includes(e)),
					JSON.stringify(text.slice(0, 200)),
				);
			};
			const readable = async () => {
				for (const [name, { entry }] of Object.entries(marks)) {
					const text = await call("history_read", { entryId: entry });
					check(`original output ${name} is readable`, text.includes(`MIDDLE-${name}`));
				}
				const found = await call("history_search", { query: "MIDDLE-ONE" });
				check("history_search finds the hidden output", found.includes(`history_read entryId=${marks.ONE.entry} `));
			};
			const compact = async () => {
				const c = await conv();
				await c.configure({ compaction: { enabled: false, keepRecentTokens: 1 } }, ctx);
				const before = (await c.context(ctx)).head?.id;
				const summaries = seen.summary;
				const durable = (await h.harness(ctx)).durable;
				await durable.waitForTask(await c.compact(undefined, ctx), ctx);
				const head = (await c.context(ctx)).head;
				check("native compaction summarizes", seen.summary > summaries && head && head.id !== before);
				return head.id;
			};
			const hostErrors = () =>
				check(
					"no harness error",
					h.errors.length === 0,
					h.errors.map((e) => String(e.error ?? e.message ?? e).slice(0, 300)).join(" | "),
				);

			// 1. Old: chapter and handoff, notebook, two cuts, one undone.
			phase = "1 old";
			await turn();
			await restart("chapter");
			await archive();
			await restart("cut");
			await call("notebook", { action: "write", content: "note-from-old" });
			const one = await makeCut("ONE");
			await makeCut("TWO");
			await undo("old", one.id);
			await turn();
			check("undone ONE is shown again, TWO stays cut", shows("ONE") && !shows("TWO"));
			hostErrors();

			// 2. New: the old records hold; new cuts, undos, chapter, handoff, historian record, stop entry, note.
			await swap("new", "quiet", "2 new");
			await turn();
			check("old undo of ONE and cut of TWO hold", shows("ONE") && !shows("TWO"));
			await hasNotes("note-from-old");
			await call("notebook", { action: "append", content: "note-from-new" });
			await restart("cut");
			const three = await makeCut("THREE");
			await makeCut("FOUR");
			const two = (await data("cut")).find((c) => c.pruned?.some((p) => p.entryId === marks.TWO.entry));
			await restart("quiet");
			await undo("new", two.id);
			await undo("new", three.id);
			await turn();
			check("TWO and THREE are shown again, FOUR stays cut", shows("TWO") && shows("THREE") && !shows("FOUR"));
			historianFailures = 1;
			await restart("chapter");
			const newHandoffs = await archive();
			const log = (await data("historian")).at(-1);
			const events = new Set(log?.events.map((e) => e.type));
			check("historian record holds a failure and a chapter", events.has("failed") && events.has("committed"), [
				...events,
			]);
			await restart("stop");
			const sent = seen.main;
			const stopped = await ask("synthetic turn that does not fit");
			const stops = await data("stop");
			check(
				"a request that does not fit is stopped with a stop entry",
				stopped.status !== "done" && seen.main === sent && stops.length === 1,
				JSON.stringify({ status: stopped.status, sent: seen.main - sent, stops: stops.length }),
			);
			await restart("quiet");
			await turn();
			await hasNotes("note-from-old", "note-from-new");
			hostErrors();
			const saved = { cuts: await cutIds(), undone: await undoneIds() };

			// 3. Old again, same history epoch.
			await swap("old", "quiet", "3 old");
			await turn();
			check(
				"cut and undo records are as the new version left them",
				JSON.stringify({ cuts: await cutIds(), undone: await undoneIds() }) === JSON.stringify(saved),
			);
			check(
				"applies the handoff the new version wrote",
				seen.request.some((m) => m.content === newHandoffs.at(-1).handoffText),
			);
			// Handoffs hide the entries the undone cuts covered; undo the new ones to see those again.
			for (const cut of newHandoffs) await undo("old", cut.id);
			await turn();
			const active = async () => {
				const undone = new Set(await undoneIds());
				const cuts = (await data("cut")).filter((c) => !undone.has(c.id));
				return new Set(cuts.flatMap((c) => c.pruned?.map((p) => p.entryId) ?? []));
			};
			const hidden = await active();
			for (const [name, { entry }] of Object.entries(marks))
				check(
					`${name} is ${hidden.has(entry) ? "cut" : "shown"} as the records say`,
					shows(name) !== hidden.has(entry),
				);
			check("undone TWO and THREE stay undone, FOUR stays cut", shows("TWO") && shows("THREE") && !shows("FOUR"));
			await readable();
			await hasNotes("note-from-old", "note-from-new");
			await call("notebook", { action: "append", content: "note-after-return" });
			await hasNotes("note-from-old", "note-from-new", "note-after-return");
			const plain = await tool("return 'PLAIN-' + 'CALL'");
			check("a new tool call works", !plain.isError && plain.text.includes("PLAIN-CALL"));
			await call("inspect", {});
			const four = (await data("cut")).find((c) => c.pruned?.some((p) => p.entryId === marks.FOUR.entry));
			await undo("old", four.id);
			await turn();
			check("old version undoes a cut of the new one", shows("FOUR"));
			hostErrors();

			// 4. Native compaction under the new version carries the notebook for the old one.
			await swap("new", "quiet", "4 new");
			await hasNotes("note-after-return");
			const head = await compact();
			await turn();
			const carried = (await rows()).findLast((r) => r.kind === "roamkit.context.notebook" && r.id > head);
			check(
				"notebook is appended again after the compaction",
				carried?.data.content.includes("note-from-old") && carried.data.content.includes("note-after-return"),
			);
			hostErrors();
			await swap("old", "quiet", "5 old");
			await turn();
			await hasNotes("note-from-old", "note-from-new", "note-after-return");
			await readable();
			await call("notebook", { action: "append", content: "note-after-compaction" });
			await hasNotes("note-from-old", "note-after-compaction");
			await call("inspect", {});
			hostErrors();

			// 6. Going back right after a compaction, before the new version handled another request.
			await swap("new", "quiet", "6 new");
			await hasNotes("note-after-compaction");
			await compact();
			await swap("old", "quiet", "7 old");
			await turn();
			const lost = !(await notes()).includes("note-from-old");
			note(`notebook right after a compaction, without a request in between: ${lost ? "empty" : "present"}`);
			hostErrors();
			await swap("new", "quiet", "8 new");
			await hasNotes("note-from-old", "note-after-compaction");
			await swap("old", "quiet", "9 old");
			await hasNotes("note-from-old", "note-after-compaction");
			hostErrors();

			phase = "end";
			check(`all ${seen.main} requests are valid`, badRequests.length === 0, badRequests.slice(0, 5).join(" | "));
			check("no Pi Context warning", warnings.length === 0, warnings.slice(0, 5).join(" | "));
			const kinds = {};
			for (const r of await rows())
				if (r.kind.startsWith("roamkit.context.")) kinds[r.kind.slice(14)] = (kinds[r.kind.slice(14)] ?? 0) + 1;
			note(`records: ${JSON.stringify(kinds)}, historian calls: ${seen.historian}`);
		} finally {
			await h.close(ctx);
		}
	} finally {
		console.warn = warn;
		await server.close(ctx);
	}
	assert.deepEqual(failures, []);
});
