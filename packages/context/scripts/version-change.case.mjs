// Run through version-change.mjs, which puts the sources next to this file as `old` and `new`.
// One session and one store throughout; the plugin's code is swapped by apply and restart.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { HeldThings } from "@earendil-works/pi-roam/v1/worker/harness";
import { accounted, invalid, keyOf, listedRules, stepsBlock, textOf } from "./request.mjs";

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
	// Finished steps are replaced from 70% of a small budget; the chapter budget keeps one chapter whole.
	steps: {
		...never,
		defaultMaxContextTokens: 40_000,
		tailTokens: 500,
		tailTurns: 1,
		historianStartRatio: 0.2,
		historianSwapRatio: 0.7,
		chapterBudgetTokens: 200,
		historian: { chunkTokens: 2_000 },
	},
};
/** Below what the originals of the replaced steps need. */
const TIGHT = 15_000;
CONFIG.tight = { ...CONFIG.steps, defaultMaxContextTokens: TIGHT };
const configure = (name) => writeFileSync(join(HOME, ".pi", "agent", "pi-context.json"), JSON.stringify(CONFIG[name]));
const skip = (path) => !/[\\/](node_modules|test|\.git)$/.test(path);
const install = (version) => {
	rmSync(ROOT, { recursive: true, force: true });
	cpSync(join(DIR, version), ROOT, { recursive: true, filter: skip });
};
it("keeps the session usable across a version change and back", async () => {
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
			const scripts = [];
			let historianFailures = 0;
			const model = (request) => {
				const system = request.messages.find((m) => m.role === "system");
				if (JSON.stringify(request).includes("You write one chapter card")) {
					seen.historian++;
					if (historianFailures > 0 && historianFailures--)
						return fauxAssistantMessage([], { stopReason: "error", errorMessage: "invalid request" });
					const card = `SYNTHETIC-CARD ${seen.historian} ${"detail ".repeat(80)}`;
					const prompt = textOf(request.messages.at(-1));
					return fauxAssistantMessage([fauxText(`${card}\n${stepsBlock(prompt)}`)]);
				}
				if (system && textOf(system).startsWith("You are a context summarization assistant")) {
					seen.summary++;
					return fauxAssistantMessage([fauxText("SYNTHETIC-SUMMARY")]);
				}
				seen.main++;
				seen.request = request.messages;
				badRequests.push(...invalid(request.messages).map((p) => `[${phase}] ${p}`));
				const code = scripts.shift();
				if (!code) return fauxAssistantMessage([fauxText("ok")]);
				return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
			};
			const ask = (content) => {
				h.respond(Array.from({ length: 20 }, () => model));
				return h.ask(content, ctx);
			};
			const turn = async (content = "synthetic turn") => assert.equal((await ask(content)).status, "done");
			const longTurn = () => turn(`synthetic turn. ${"lorem ipsum ".repeat(700)}`);
			/** Runs `code` as a codemode script of the model and returns the tool result. */
			const tool = async (code, content) => {
				scripts.push(code);
				await turn(content);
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

			/** A module of one version, from a copy apart from the one the host loads. */
			const source = async (version, file) => {
				const copy = join(DIR, `import-${version}`);
				cpSync(join(DIR, version), copy, { recursive: true, filter: skip });
				return import(pathToFileURL(join(copy, file)).href);
			};
			/** Calls a method of the Pi panel, which the faux model cannot reach. */
			const panel = async (version, method, ...args) => {
				const { Engine } = await source(version, "src/engine.ts");
				const opened = await h.harness(ctx);
				const engine = new Engine(() => opened);
				const result = await engine[method](await conv(), ...args, ctx);
				engine.close();
				return result;
			};
			const undo = (version, id) => panel(version, "undo", id);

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

			let stepNo = 0;
			/** A finished piece of work: a big tool result, then the model's mark. */
			const stepTurn = async () => {
				const name = `S${++stepNo}`;
				scripts.push(`return '${name}'+'a'.repeat(5000)+'MIDDLE-'+'${name}'+'b'.repeat(5000)`);
				const mark = await tool(
					`return await tools.roamkit__context__tools__step({title:'task ${name}',state:'completed'})`,
					`${name}: synthetic task ${name}.`,
				);
				assert.ok(!mark.isError, mark.text);
				const row = (await rows()).findLast(
					(r) => r.model?.[0]?.role === "toolResult" && textOf(r.model[0]).includes(`MIDDLE-${name}`),
				);
				marks[name] = { entry: String(row.id), call: row.model[0].toolCallId };
				return name;
			};
			const replacementOf = async (name) => {
				const entry = Number(marks[name].entry);
				return (await data("replacement")).find((c) => c.fromEntryId <= entry && c.toEntryId >= entry);
			};
			/** Work steps until three separate replacements each hide one of them. */
			const replaceSome = async () => {
				const names = [];
				for (let i = 0; i < 40; i++) {
					names.push(await stepTurn());
					await delay(100);
					const found = new Map();
					for (const name of names) {
						const replacement = !shows(name) && (await replacementOf(name));
						if (replacement) found.set(replacement.id, { name, cut: replacement.id });
					}
					if (found.size >= 3) return { names, replaced: [...found.values()] };
				}
				throw new Error("no three replacements");
			};
			/** Logged messages missing from the last request that no handoff or step text accounts for. */
			const unlabelled = async () => {
				const view = await (await conv()).context(ctx);
				const sent = new Set(seen.request.map(keyOf));
				const covers = accounted(seen.request);
				const logged = view.entries.flatMap((entry, i) => view.contributions[i].map((m) => [entry.id, m]));
				const newest = Math.max(...logged.map(([id, m]) => (sent.has(keyOf(m)) ? id : 0)));
				return logged
					.filter(([id, m]) => id < newest && m.role !== "system" && !sent.has(keyOf(m)) && !covers(id))
					.map(([id, m]) => `${m.role} ${id}`);
			};
			const allLabelled = async () => {
				const found = await unlabelled();
				check("nothing is hidden without a label", found.length === 0, found.slice(0, 5).join(", "));
			};
			const says = (start) => seen.request.some((m) => textOf(m).includes(start));
			const by = await owner(server, ctx);
			/** The Pi Context thing as the worker holds it: its switches and stored settings. */
			const held = async () => {
				const registry = await h.host.registry(HeldThings, ctx);
				const things = (value) => value?.things.get("roamkit.context.tools") ?? [];
				await until(registry, (value) => things(value)[0]?.ref.state.value.kind === "live", ctx);
				return things(registry.value)[0];
			};
			const switchInspect = async (version, on) => {
				const { ContextTools } = await source(version, "contract.ts");
				const client = await server.client(by, ctx);
				const { thing } = await held();
				await client.root(async (at) => {
					const ref = await at.get(ContextTools.contract, { workspace: h.workspace, thing });
					await until(ref.state, (state) => state.kind === "live", at);
					await ref.switchTool({ tool: "inspect", on }, at);
					if (version === "new" && !on) {
						const { provider } = (await (await conv()).agent(ctx)).model;
						await ref.setHistorianModels({ provider, models: ["faux-1"] }, at);
					}
				}, ctx);
				await until((await held()).ref.disabled, (names) => names.includes("inspect") !== on, ctx);
			};
			const storedModels = async () =>
				JSON.stringify((await held()).ref.historianModels?.value?.map((l) => l.models));
			const size = (messages = seen.request) =>
				Math.ceil(
					messages.reduce(
						(total, m) =>
							total +
							textOf(m).length +
							(Array.isArray(m.content) ? m.content : [])
								.filter((b) => b.type === "toolCall")
								.reduce((sum, b) => sum + JSON.stringify(b.arguments).length, 0),
						0,
					) / 4,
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

			// Work steps: one stays replaced, one is reopened by a correction, one replacement is undone.
			await restart("steps");
			const beforeSteps = (await handoffs()).length;
			const work = await replaceSome();
			const [finished, reopened, undone] = work.replaced;
			check(
				"replaced steps leave the request",
				!shows(finished.name) && !shows(reopened.name) && !shows(undone.name),
			);
			check("older replaced chapters are indexed", says("Archived chapters, topic only."));
			const correction = `the result of task ${reopened.name} is wrong`;
			await tool(
				`return await tools.roamkit__context__tools__step(${JSON.stringify({ title: `task ${reopened.name}`, state: "open", correction })})`,
				`Correction: ${correction}.`,
			);
			await undo("new", undone.cut);
			await turn();
			check(
				"reopened and undone steps are shown again, the finished one stays replaced",
				shows(reopened.name) && shows(undone.name) && !shows(finished.name),
				JSON.stringify([shows(finished.name), shows(reopened.name), shows(undone.name)]),
			);
			await allLabelled();
			note(
				`${(await data("replacement")).length} replacements, ${(await handoffs()).length - beforeSteps} handoffs while replacing`,
			);

			// Standing rules: one the model keeps, one edited in the panel.
			await restart("quiet");
			await turn("Standing rule for this test: never use cloud services.");
			await call("rules", { source: "never use cloud services", text: "Use no cloud services." });
			const edited = await panel("new", "userRules", { add: "Answer in German." });
			assert.equal(edited.rejected, undefined);
			await turn();
			const rules = listedRules(seen.request);
			check("both rules are listed", rules.length === 2, JSON.stringify(rules));

			// Switches and settings.
			await switchInspect("new", false);
			const off = await tool("return await tools.roamkit__context__tools__inspect({})");
			check("a switched off tool is refused", off.isError, off.text.slice(0, 200));
			check("the model list is stored", (await storedModels()) === '[["faux-1"]]', await storedModels());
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
			const { replaced, names } = work;
			check(
				"shows the originals of all replaced steps",
				names.every((name) => shows(name) || accounted(seen.request)(Number(marks[name].entry))),
				names.filter((name) => !shows(name)).join(),
			);
			note(
				`steps shown in full: ${names.filter(shows).length} of ${names.length} (${replaced.length} had been replaced)`,
			);
			await allLabelled();
			check("has no rules list", !listedRules(seen.request).length);
			const off01 = await tool("return await tools.roamkit__context__tools__inspect({})");
			check("the stored switch holds: inspect is off", off01.isError, off01.text.slice(0, 200));
			await switchInspect("old", true);
			check(
				"the switches still work",
				!(await tool("return await tools.roamkit__context__tools__inspect({})")).isError,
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
			await turn();
			const [kept4, reopened4, undone4] = work.replaced;
			check(
				"rules are listed again",
				JSON.stringify(listedRules(seen.request)) === JSON.stringify(rules),
				JSON.stringify(listedRules(seen.request)),
			);
			check(
				"the replacement holds again, the reopened and undone steps stay shown",
				!shows(kept4.name) && shows(reopened4.name) && shows(undone4.name),
				JSON.stringify([shows(kept4.name), shows(reopened4.name), shows(undone4.name)]),
			);
			check("replacement texts are back", says("[pi-context step]"));
			// The chapter budget decides what is indexed, so this needs the settings that indexed it.
			await restart("steps");
			await turn();
			check("the chapter index is back", says("Archived chapters, topic only."));
			await restart("quiet");
			await turn();
			check("the model list survived", (await storedModels()) === '[["faux-1"]]', await storedModels());
			await allLabelled();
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

			// 10. A session that only replacements keep under its budget, continued by 0.1.0 with the same settings.
			await swap("new", "steps", "10 new");
			const more = await replaceSome();
			await turn();
			const small = size();
			const cutsBefore = (await data("cut")).length;
			const logged = size((await (await conv()).context(ctx)).messages);
			await swap("old", "tight", "11 old at its limits");
			const sizes = [];
			for (let i = 0; i < 3; i++) {
				await turn();
				sizes.push(size());
				await delay(200);
			}
			const added = (await data("cut")).slice(cutsBefore);
			note(
				`the log holds ${logged} estimated tokens, 0.2.0 sent ${small}; with a budget of ${TIGHT} 0.1.0 sends ${sizes.join(", ")}; 0.1.0 wrote cuts [${added.map((c) => c.trigger)}]; steps shown ${more.names.filter(shows).length} of ${more.names.length}`,
			);
			check(
				"0.1.0 stays under its budget by cutting",
				added.length > 0 && sizes.every((n) => n <= TIGHT),
				sizes.join(),
			);
			await allLabelled();
			await restart("stop");
			const sentBefore = seen.main;
			await turn();
			note(
				`at a limit of 50 tokens, 0.1.0 sends ${seen.main - sentBefore} request(s) of ${size()} estimated tokens`,
			);
			await allLabelled();
			hostErrors();
			await swap("new", "quiet", "12 new");
			await turn();
			check("rules are still listed", JSON.stringify(listedRules(seen.request)) === JSON.stringify(rules));
			await hasNotes("note-from-old", "note-after-compaction");
			await allLabelled();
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
