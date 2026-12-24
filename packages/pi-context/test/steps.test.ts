// Reduction by completed work step: what counts as finished, what is replaced at 90% and released at 95%.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { stepRange, stepTitle } from "../src/engine.ts";
import { resolveConfig } from "../src/policy.ts";
import { hiddenBy, stepState } from "../src/steps.ts";
import type { ChapterCard, CutRecord, ReplacementCut, StepMarkRecord, WorkStep } from "../src/types.ts";
import { advance, loadScope, project, projections, render } from "../src/view.ts";
import { contextOf } from "./fixtures.ts";

const claude = { id: "claude-test", provider: "opaque-roam-key", contextWindow: 400_000 };
const gpt = { id: "gpt-test", provider: "opaque-roam-key", contextWindow: 272_000 };
const config = resolveConfig({ tailTokens: 500, tailTurns: 1 });
const BUDGET = new Map([
	[claude, 380_000],
	[gpt, 252_000],
]);

let clock = 0;
const user = (content: string): Message => ({ role: "user", timestamp: ++clock, content });
const say = (text: string): Message =>
	({ role: "assistant", timestamp: ++clock, content: [{ type: "text", text }] }) as Message;
/** One tool round. The bulk is assistant text, which tool output pruning cannot take. */
function round(id: string, tokens: number, output = `output of ${id}`, tool = "bash"): Message[] {
	const text = `work on ${id} ${"w".repeat(Math.round(tokens / 0.28))}`;
	const call = { type: "toolCall", id, name: tool, arguments: { command: `run ${id}` } };
	return [
		{ role: "assistant", timestamp: ++clock, content: [{ type: "text", text }, call] } as Message,
		{
			role: "toolResult",
			timestamp: ++clock,
			toolCallId: id,
			toolName: tool,
			content: [{ type: "text", text: output }],
			isError: false,
		},
	];
}
const step = (title: string, state: WorkStep["state"], from: number, to: number): WorkStep => ({
	title,
	state,
	fromEntryId: String(from),
	toEntryId: String(to),
});
const card = (from: number, to: number, steps: WorkStep[], text = `summary ${from}-${to}`): ChapterCard => ({
	version: 2,
	id: `chapter-${from}`,
	fromEntryId: String(from),
	toEntryId: String(to),
	text,
	tokens: 100,
	modelKey: "p/m",
	timestamp: 1,
	steps,
});
const mark = (from: number, to: number, state: StepMarkRecord["state"], source: StepMarkRecord["source"] = "model") =>
	({ version: 2, timestamp: 1, fromEntryId: String(from), toEntryId: String(to), state, source }) as const;

function scopeOf(messages: Message[], model: typeof claude, chapters: ChapterCard[], marks: StepMarkRecord[] = []) {
	return { ...loadScope(contextOf(messages), messages, model, config, false), chapters, marks };
}
const steps = (cuts: readonly CutRecord[]) =>
	cuts.map((cut) => (cut.kind === "replacement" ? `${cut.trigger} ${cut.fromEntryId}-${cut.toEntryId}` : cut.trigger));
function assertPaired(messages: readonly Message[]) {
	const open = new Set<string>();
	for (const m of messages) {
		if (m.role === "assistant") for (const b of m.content) if (b.type === "toolCall") open.add(b.id);
		if (m.role === "toolResult") assert.ok(open.delete(m.toolCallId), `orphan result ${m.toolCallId}`);
	}
	assert.equal(open.size, 0, `calls without result: ${[...open]}`);
}
/** Larger than the tail budget, so that the protected tail starts at the last request. */
const tail = `on it ${"w".repeat(2_500)}`;
/** The request as one string, without the bulk. */
const textOf = (messages: readonly Message[]) => JSON.stringify(messages).replace(/w{20,}/g, "w");

describe("finished steps", () => {
	const entries = scopeOf([user("goal"), ...round("a", 1), ...round("b", 1), ...round("c", 1)], claude, []).entries;
	const done = (chapters: ChapterCard[], marks: StepMarkRecord[] = []) =>
		[...stepState(entries, chapters, marks).done].sort((a, b) => a - b).map((i) => Number(entries[i]?.id));

	it("takes the word of the historian or the model and treats missing and invalid state as unfinished", () => {
		assert.deepEqual(done([card(2, 5, [step("a", "completed", 2, 3)])]), [2, 3]);
		assert.deepEqual(done([], [mark(4, 5, "completed")]), [4, 5]);
		assert.deepEqual(done([card(2, 5, [])], []), []);
		// Unknown entry, reversed range, and a chapter from another branch.
		assert.deepEqual(done([], [mark(4, 99, "completed"), mark(5, 4, "completed")]), []);
		assert.deepEqual(done([card(2, 99, [step("a", "completed", 2, 3)])]), []);
	});

	it("treats a contradiction as unfinished", () => {
		const completed = card(2, 7, [step("a", "completed", 2, 3), step("b", "open", 4, 5)]);
		assert.deepEqual(done([completed], [mark(2, 3, "open")]), []);
		assert.deepEqual(done([completed], [mark(4, 5, "completed")]), [2, 3]);
		// A part that one source calls open reopens the whole step, not only that part.
		assert.deepEqual(done([], [mark(2, 5, "completed"), mark(4, 5, "open")]), []);
	});

	it("reopens on a later correction and takes a completion that follows it", () => {
		const chapters = [card(2, 3, [step("a", "completed", 2, 3)])];
		const corrected = [mark(2, 3, "completed"), mark(2, 3, "open", "user")];
		assert.deepEqual(done(chapters, corrected), []);
		assert.deepEqual(done(chapters, [...corrected, mark(2, 3, "completed")]), [2, 3]);
	});

	it("keeps completed parts of an unfinished task and finds the current investigation", () => {
		const task = [mark(2, 2, "open"), mark(4, 5, "completed")];
		assert.deepEqual(done([], task), [4, 5]);
		const current = (chapters: ChapterCard[], marks: StepMarkRecord[] = []) =>
			entries[stepState(entries, chapters, marks).currentFrom]?.id;
		// After the last finished step, or the last request without one.
		assert.equal(current([card(2, 3, [step("a", "completed", 2, 3)])]), "4");
		assert.equal(current([]), "1");
		// An open step that the finished one lies in keeps its start current.
		assert.equal(current([card(2, 7, [step("task", "open", 2, 7), step("part", "completed", 4, 5)])]), "2");
		// One that ended before later finished work does not.
		assert.equal(current([card(2, 7, [step("b", "open", 2, 3), step("c", "completed", 4, 7)])]), undefined);
	});
});

describe("ranges inferred for a step report", () => {
	/** A conversation as the tool sees it: each report is one more call, after the work done so far. */
	function session(chapters: ChapterCard[] = []) {
		const messages: Message[] = [user("goal")];
		const marks: StepMarkRecord[] = [];
		const entries = () => scopeOf(messages, claude, []).entries;
		const idOf = (id: string) => entries().find((e) => JSON.stringify(e.toolCalls ?? []).includes(`"${id}"`))?.id;
		let reports = 0;
		return {
			marks,
			entries,
			work: (...ids: string[]) => messages.push(...ids.flatMap((id) => round(id, 1))),
			ask: (text: string) => messages.push(user(text)),
			/** The calls of one message share it, as two reports of one script do. */
			report(title: string, state: WorkStep["state"], sameCall = false) {
				if (!sameCall) messages.push(...round(`report${++reports}`, 1, "ok", "step"));
				const range = stepRange(entries(), marks, chapters, { title, state });
				if (typeof range === "string") return range;
				marks.push({ ...mark(0, 0, state), ...range, title });
				return [range.fromEntryId, range.toEntryId];
			},
			/** The work whose originals a replacement may take. */
			done() {
				const all = entries();
				const { done } = stepState(all, chapters, marks);
				const calls = [...done].flatMap((i) => all[i]?.toolCalls?.map((c) => c.toolCallId) ?? []);
				return calls.filter((id) => !id.startsWith("report")).sort();
			},
			call: (id: string) => idOf(id),
		};
	}

	it("starts after the report of another step, so a completion closes no open one", () => {
		const s = session();
		s.work("b1", "b2");
		s.report("B", "open");
		s.work("c1");
		s.report("C", "completed");
		assert.ok(Number(s.marks[1]?.fromEntryId) > Number(s.marks[0]?.toEntryId));
		assert.deepEqual(s.done(), ["c1"]);
	});

	it("gives each step its own work, and an open one all of it", () => {
		const s = session();
		for (const title of ["one", "two", "three"]) {
			s.work(title);
			s.report(title, "completed");
		}
		s.work("r1", "r2", "r3", "r4");
		assert.deepEqual(s.report("four", "open"), [s.call("report3"), s.call("report4")]);
		assert.deepEqual(s.done(), ["one", "three", "two"]);
		// Completed without another report in between, it takes that work with it.
		s.report("four", "completed");
		assert.deepEqual(s.done(), ["one", "r1", "r2", "r3", "r4", "three", "two"]);
	});

	it("does not give a step the work that another one, still open, may have done", () => {
		const s = session();
		s.work("a1");
		s.report("A", "open");
		s.work("b1");
		s.report("B", "open");
		s.work("b2");
		s.report("B", "completed");
		assert.deepEqual(s.done(), ["b2"]);
	});

	it("starts after an open step of the historian, unless it has the same title", () => {
		const open = () => session([card(2, 3, [step("A", "open", 2, 3)])]);
		const other = open();
		other.work("a1", "c1");
		other.report("C", "completed");
		assert.deepEqual(other.done(), ["c1"]);
		const same = open();
		same.work("a1", "a2");
		same.report("a", "completed");
		assert.deepEqual(same.done(), ["a1", "a2"]);
	});

	it("records no completion without work of its own, and an open step on the message that announces it", () => {
		const s = session();
		s.work("a1");
		s.report("A", "completed");
		assert.match(s.report("B", "completed", true) as string, /give from and to/);
		assert.deepEqual(s.report("C", "open", true), [s.call("report1"), s.call("report1")]);
	});

	it("does not give a later step the rework of a reopened one", () => {
		const s = session();
		s.work("a1");
		s.report("A", "completed");
		s.ask("A is wrong");
		s.report("A", "open");
		s.work("a2");
		s.work("c1");
		assert.match(s.report("C", "completed") as string, /step "A" is still open/);
		assert.deepEqual(s.done(), []);
		// Completed again, it takes its rework, and the next step is recorded as before.
		s.report("A", "completed");
		s.work("d1");
		s.report("D", "completed");
		assert.deepEqual(s.done(), ["a1", "a2", "c1", "d1"]);
	});

	it("does not give a later step the work of one announced before it", () => {
		const s = session();
		s.work("x1");
		s.report("X", "completed");
		// Announced right after another report, which is no work of A.
		s.report("A", "open");
		s.work("a1", "c1");
		assert.match(s.report("C", "completed") as string, /step "A" is still open/);
		assert.deepEqual(s.done(), ["x1"]);
	});

	it("does not give a step with an open mark the rework of one reopened since", () => {
		const s = session();
		s.work("a1");
		s.report("A", "completed");
		s.work("b1");
		s.report("B", "open");
		s.report("A", "open");
		s.work("a2");
		assert.match(s.report("B", "completed") as string, /step "A" is still open/);
		assert.ok(!s.done().includes("a2"));
	});

	it("completes a step reported open with its own work, although another one is reopened", () => {
		const s = session();
		s.work("a1");
		s.report("A", "completed");
		s.report("A", "open");
		s.work("a2", "b1");
		s.report("B", "open");
		s.work("b2");
		assert.ok(Array.isArray(s.report("B", "completed")));
		assert.deepEqual(s.done(), ["b2"]);
	});

	it("keeps the message that reports an open step out of the next one", () => {
		const s = session();
		s.work("b1");
		s.report("B", "open");
		s.work("c1");
		s.report("C", "completed");
		assert.ok(Number(s.marks[1]?.fromEntryId) > Number(s.call("report1")));
		assert.deepEqual(s.done(), ["c1"]);
	});

	it("does not make more current than the last request by an open mark", () => {
		const s = session();
		s.work("old1", "old2");
		s.ask("another thing");
		s.work("new1");
		s.report("X", "open");
		const all = s.entries();
		const asked = all.findLastIndex((e) => e.kind === "user");
		assert.equal(stepState(all, [], s.marks).currentFrom, asked);
		assert.equal(s.marks[0]?.fromEntryId, all[asked]?.id);
	});

	it("shortens a long title the same way each time", () => {
		assert.equal(stepTitle("x".repeat(120)).length, 120);
		assert.equal(stepTitle(`${"x".repeat(200)} `), `${"x".repeat(119)}…`);
		assert.equal(stepTitle(stepTitle("y".repeat(200))), stepTitle("y".repeat(200)));
	});
});

for (const model of [claude, gpt]) {
	const budget = BUDGET.get(model) ?? 0;
	describe(`replacement for ${model.id}`, () => {
		/** Finished A, unfinished B and finished C, each a third of `share` of the budget. */
		const three = (share: number) => {
			const third = Math.round((share * budget) / 3);
			return [
				user("goal"),
				...round("a", third),
				...round("b", third),
				...round("c", third),
				user("next"),
				say(tail),
			];
		};
		const chapters = () => [
			card(2, 5, [step("A", "completed", 2, 3), step("B", "open", 4, 5)], "A: done. B: still failing."),
			card(6, 7, [step("C", "completed", 6, 7)], "C: done."),
		];

		it("replaces nothing below 90%", () => {
			const { added } = advance(scopeOf(three(0.88), model, chapters()), 1);
			assert.deepEqual(added, []);
		});

		it("from 90% replaces both finished steps in one pass and keeps the older unfinished one", () => {
			const messages = three(0.92);
			const { view, added } = advance(scopeOf(messages, model, chapters()), 1);
			assert.deepEqual(steps(added), ["step-replace 2-3", "step-replace 6-7"]);
			const out = render(messages, view);
			assertPaired(out);
			const sent = textOf(out);
			assert.match(sent, /A: done\. B: still failing\./);
			assert.match(sent, /C: done\./);
			assert.match(sent, /work on b /);
			assert.match(sent, /output of b/);
			assert.doesNotMatch(sent, /work on a |output of a|work on c |output of c/);
			// The chapter also covers the open step, whose originals stay the authority.
			assert.match(sent, /originals still shown count/);
			assert.ok(view.tokens.total < 0.9 * budget);
			assert.equal(out.filter((m) => m.role === "user" && m.content === "next").length, 1);
		});

		it("undoes one replacement and leaves the other", () => {
			const messages = three(0.92);
			const scope = scopeOf(messages, model, chapters());
			const [first, second] = advance(scope, 1).added as ReplacementCut[];
			const view = project({ ...scope, cuts: [first!, second!], undone: new Set([first!.id]) });
			const out = render(messages, view);
			assertPaired(out);
			const sent = textOf(out);
			assert.match(sent, /work on a /);
			assert.doesNotMatch(sent, /work on c /);
			// Later, without the hold on new cuts, the undone step still stays: only the other one is replaced.
			const held = { ...first!, tokensBefore: 1 };
			const again = advance({ ...scope, cuts: [held], undone: new Set([held.id]) }, 2);
			assert.deepEqual(steps(again.added), ["step-replace 6-7"]);
		});

		it("at 95% releases the oldest uncertain span with a label, and only for real pressure", () => {
			const size = Math.round(0.97 * budget);
			const messages = [
				user("goal"),
				...round("a", 1_000),
				...round("b", size),
				...round("c", 1_000),
				user("next"),
				say(tail),
			];
			const cards = [
				card(2, 5, [step("A", "completed", 2, 3), step("B", "open", 4, 5)], "A: done. B: still failing."),
				card(6, 7, [step("C", "completed", 6, 7)], "C: done."),
			];
			const scope = scopeOf(messages, model, cards);
			const { view, added } = advance(scope, 1);
			assert.deepEqual(steps(added), ["step-replace 2-3", "step-replace 6-7", "step-release 4-5"]);
			const out = render(messages, view);
			assertPaired(out);
			assert.match(textOf(out), /Entries 4 to 5: this work is not known to be finished/);
			assert.match(textOf(out), /history_read/);
			assert.doesNotMatch(textOf(out), /work on b /);
			// A budget lowered to make the request fit gives up no open step.
			const forced = advance({ ...scope, maxContext: budget - 1, realPressure: 0.5 }, 1);
			assert.ok(!steps(forced.added).some((s) => s.startsWith("step-release")), String(steps(forced.added)));
		});

		it("keeps the current investigation and five ruled-out causes in a long debugging task", () => {
			const size = Math.round((0.92 * budget) / 6);
			const causes = [1, 2, 3, 4, 5, 6].map((n) => round(`cause${n}`, size));
			const messages = [user("find the crash"), ...causes.flat(), user("keep going"), say(tail)];
			const ruledOut = (n: number) => `Cause ${n} ruled out because of reason ${n}.`;
			const spanOfCause = (n: number) => [2 * n, 2 * n + 1] as const;
			const cause = (n: number) => step(`cause ${n}`, n < 6 ? "completed" : "open", ...spanOfCause(n));
			const cards = [
				card(2, 7, [1, 2, 3].map(cause), [1, 2, 3].map(ruledOut).join(" ")),
				card(8, 13, [4, 5, 6].map(cause), `${[4, 5].map(ruledOut).join(" ")} Cause 6 is under test.`),
			];
			const { view, added } = advance(scopeOf(messages, model, cards), 1);
			assert.deepEqual(steps(added), ["step-replace 2-7", "step-replace 8-11"]);
			const out = render(messages, view);
			assertPaired(out);
			const sent = textOf(out);
			for (const n of [1, 2, 3, 4, 5]) assert.ok(sent.includes(ruledOut(n)), `cause ${n}`);
			assert.match(sent, /work on cause6 /);
			assert.match(sent, /output of cause6/);
			assert.doesNotMatch(sent, /work on cause5 /);

			// Also when the investigation alone is over the fallback limit, nothing releases it.
			const huge = [...causes.slice(0, 5).flat(), ...round("cause6", Math.round(0.97 * budget))];
			const after = [user("find the crash"), ...huge, user("keep going"), say(tail)];
			const second = advance(scopeOf(after, model, cards), 1);
			assert.ok(!steps(second.added).some((s) => s.startsWith("step-release")), String(steps(second.added)));
		});
	});
}

it("releases work without a chapter with grounded excerpts and keeps the notebook it held", () => {
	const messages = [
		user("goal"),
		...round("n", 200_000, "notebook saved", "notebook"),
		say("the parser is the next suspect"),
		...round("e", 170_000),
		user("continue"),
		say(tail),
	];
	const scope = {
		// One known step: without any, the handoff of the whole prefix applies instead.
		...scopeOf(messages, claude, [], [mark(5, 6, "completed")]),
		notebook: { content: "note: the port is 8", bytes: 20, updatedAt: 1 },
	};
	const { view, added } = advance(scope, 1);
	assert.deepEqual(steps(added), ["step-release 2-6"]);
	const sent = textOf(render(messages, view));
	assert.match(sent, /## Notebook\\nnote: the port is 8/);
	assert.match(sent, /Not summarized here, by entryId\\n2 to 6: /);
	assert.match(sent, /the parser is the next suspect/);
	assert.deepEqual(steps(advance({ ...scope, marks: [] }, 1).added), ["fallback-cut"]);
});

it("never splits a call from its result when a chapter ends between them", () => {
	const messages = [user("goal"), ...round("a", 200_000), ...round("b", 150_000), user("next"), say(tail)];
	const cards = [
		card(2, 4, [step("a", "completed", 2, 3), step("b", "completed", 4, 4)]),
		card(5, 5, [step("b", "open", 5, 5)]),
	];
	const { view, added } = advance(scopeOf(messages, claude, cards), 1);
	assert.deepEqual(steps(added), ["step-replace 2-3"]);
	assertPaired(render(messages, view));
});

describe("review of the step reduction", () => {
	const budget = 380_000;
	const entries = scopeOf([user("goal"), ...round("a", 1), ...round("b", 1), ...round("c", 1)], claude, []).entries;
	const done = (chapters: ChapterCard[], marks: StepMarkRecord[] = []) =>
		[...stepState(entries, chapters, marks).done].sort((a, b) => a - b).map((i) => Number(entries[i]?.id));
	/** Steps A, B and C of one round each, as shares of the budget, then a new request. */
	const abc = (a: number, b: number, c: number) => [
		user("goal"),
		...round("a", Math.round(a * budget)),
		...round("b", Math.round(b * budget)),
		...round("c", Math.round(c * budget)),
		user("next"),
		say(tail),
	];

	it("takes a finished part of an open task from the historian only", () => {
		const open = card(2, 4, [step("task", "open", 2, 4)]);
		assert.deepEqual(done([open], [mark(2, 3, "completed")]), []);
		assert.deepEqual(done([card(2, 4, [step("task", "open", 2, 4), step("part", "completed", 2, 3)])]), [2, 3]);
	});

	it("lets a completed mark that ends later close a step open at the end of a chapter", () => {
		const chapters = [card(2, 5, [step("task", "open", 2, 5)])];
		assert.deepEqual(done(chapters, [mark(2, 7, "completed")]), [2, 3, 4, 5, 6, 7]);
		// Not one that ends with it, and not one that was reopened.
		assert.deepEqual(done(chapters, [mark(2, 5, "completed")]), []);
		assert.deepEqual(done(chapters, [mark(2, 7, "completed"), mark(4, 5, "open")]), []);
	});

	it("keeps the cached prefix when finished steps would save less than a tenth of the budget", () => {
		const messages = abc(0.03, 0.88, 0);
		const chapters = [card(2, 3, [step("A", "completed", 2, 3)])];
		assert.deepEqual(advance(scopeOf(messages, claude, chapters), 1).added, []);
	});

	it("releases down to three quarters of the budget, oldest first, and only from the fallback limit", () => {
		const many = (share: number) => [
			user("goal"),
			...Array.from({ length: 10 }, (_, i) => round(`r${i}`, Math.round((share * budget) / 10))).flat(),
			user("next"),
			say(tail),
		];
		const chapters = Array.from({ length: 10 }, (_, i) =>
			card(2 * i + 2, 2 * i + 3, [step(`S${i}`, "open", 2 * i + 2, 2 * i + 3)]),
		);
		assert.deepEqual(advance(scopeOf(many(0.93), claude, chapters), 1).added, []);
		const newest = [mark(20, 21, "open")];
		const { view, added } = advance(scopeOf(many(1), claude, chapters, newest), 1);
		assert.deepEqual(steps(added), ["step-release 2-3", "step-release 4-5", "step-release 6-7"]);
		assert.ok(view.tokens.total <= 0.75 * budget, String(view.tokens.total));
		// A forced pass under real pressure releases only what its lowered budget needs.
		const forced = { ...scopeOf(many(0.5), claude, chapters, newest), maxContext: budget, realPressure: 0.99 };
		assert.deepEqual(advance(forced, 1).added, []);
	});

	it("keeps only the own entries of a range that the newest mark reopened", () => {
		const marks = [mark(6, 7, "completed"), mark(4, 5, "open")];
		const { currentFrom, reopened } = stepState(entries, [], marks);
		assert.equal(currentFrom, entries.length);
		assert.deepEqual([...reopened], [3, 4]);
	});

	it("keeps what follows current for an open step, not for one that had left the view", () => {
		const messages = [user("goal"), ...round("a", 1), user("next"), ...round("b", 1)];
		const { entries } = scopeOf(messages, claude, []);
		const from = (left: number[]) => stepState(entries, [], [mark(2, 3, "open")], new Set(left)).currentFrom;
		assert.equal(from([]), 1);
		assert.equal(from([1, 2]), 3);
	});

	it("does not move the current investigation when a finished step is reopened", () => {
		const messages = [user("goal"), ...round("a", 1), ...round("b", 1), user("next"), say("on it")];
		const { entries } = scopeOf(messages, claude, []);
		const chapters = [card(2, 3, [step("A", "completed", 2, 3)])];
		const current = (marks: StepMarkRecord[]) => stepState(entries, chapters, marks).currentFrom;
		assert.equal(current([mark(2, 3, "open")]), current([]));
	});

	it("releases what follows a step that had left the view and was reopened", () => {
		const messages = [
			user("goal"),
			...round("a", 0.3 * budget),
			...round("b", 0.97 * budget),
			user("next"),
			say(tail),
		];
		const released = {
			kind: "replacement",
			trigger: "step-release",
			id: "r",
			timestamp: 1,
			fromEntryId: "2",
			toEntryId: "3",
			chapterIds: ["chapter-2"],
			snapshotEntryId: "7",
			tokensBefore: 1,
			tokensAfter: 1,
		} as unknown as ReplacementCut;
		const marks = [{ ...mark(2, 3, "open"), timestamp: 1_000_000 }];
		const scope = scopeOf(messages, claude, [card(2, 3, []), card(4, 5, [])], marks);
		const { added } = advance({ ...scope, cuts: [released] }, 1_000_001);
		assert.deepEqual(steps(added), ["step-release 2-3", "step-release 4-5"]);
	});

	it("hides whole tool rounds only", () => {
		const cut = { fromEntryId: "3", toEntryId: "6" } as ReplacementCut;
		const hidden = [...hiddenBy(entries, [cut]).values()].flat().map((i) => entries[i]?.id);
		assert.deepEqual(hidden, ["4", "5"]);
	});

	it("shows a chapter once when two replacements share it", () => {
		const messages = abc(0.31, 0.31, 0.31);
		const chapters = [
			card(
				2,
				7,
				[step("A", "completed", 2, 3), step("B", "open", 4, 5), step("C", "completed", 6, 7)],
				"ONE SUMMARY",
			),
		];
		const { view, added } = advance(scopeOf(messages, claude, chapters), 1);
		assert.deepEqual(steps(added), ["step-replace 2-3", "step-replace 6-7"]);
		assert.equal(textOf(render(messages, view)).split("ONE SUMMARY").length - 1, 1);
	});

	it("rejects a replacement that would grow the request", () => {
		const messages = abc(0.0001, 0.97, 0);
		const chapters = [
			card(2, 3, [step("A", "completed", 2, 3)], "long card ".repeat(2_000)),
			card(4, 5, [step("B", "open", 4, 5)]),
		];
		const marks = [mark(6, 7, "completed")];
		const { added } = advance(scopeOf(messages, claude, chapters, marks), 1);
		assert.deepEqual(steps(added), ["step-release 4-5"]);
	});

	it("quotes an unresolved tool error of released work without a chapter", () => {
		const messages = abc(0.6, 0.5, 0.01);
		const failed = messages[2] as Extract<Message, { role: "toolResult" }>;
		failed.isError = true;
		failed.content = [{ type: "text", text: "connection refused on port 8" }];
		const { view, added } = advance(scopeOf(messages, claude, [], [mark(6, 7, "completed")]), 1);
		assert.match(steps(added).join(), /step-release 2-/);
		assert.match(
			textOf(render(messages, view)),
			/## Tool errors not seen resolved, excerpts[\s\S]*connection refused/,
		);
	});

	it("renders a replacement for the real budget also when a pass lowered it", () => {
		const small = { id: "claude-test", provider: "opaque-roam-key", contextWindow: 64_000 };
		const messages = [user("goal"), ...["a", "b", "c"].flatMap((id) => round(id, 14_000)), user("next"), say(tail)];
		const chapters = [2, 4, 6].map((from) => ({
			...card(from, from + 1, [step(`S${from}`, "completed", from, from + 1)], `card ${from} ${"d".repeat(6_000)}`),
			tokens: 1_800,
		}));
		const scope = scopeOf(messages, small, chapters);
		const { added } = advance(scope, 1);
		assert.equal(added.length, 3);
		const lowered = project({ ...scope, cuts: added, maxContext: 20_000 });
		assert.deepEqual(render(messages, lowered), render(messages, project({ ...scope, cuts: added })));
	});
});

describe("a reopened step", () => {
	const budget = 380_000;
	/** Steps A, B and C, one round each, as shares of the budget, then a new request. */
	const abc = (a: number, b: number, c: number) => [
		user("goal"),
		...round("a", Math.round(a * budget)),
		...round("b", Math.round(b * budget)),
		...round("c", Math.round(c * budget)),
		user("next"),
		say(tail),
	];
	const aBc = () => [
		card(2, 5, [step("A", "completed", 2, 3), step("B", "open", 4, 5)], "A: done. B: still failing."),
		card(6, 7, [step("C", "completed", 6, 7)], "C: done."),
	];
	/** Later than every message of these tests: marks and reductions after them. */
	const at = (n: number) => 1_000_000 + n;
	const reopen = (from: number, to: number, timestamp = at(10)) => ({ ...mark(from, to, "open", "user"), timestamp });
	/** The model has worked on, as rounds that are shares of the budget, and answered since the reopening. */
	const answered = (messages: Message[], ...shares: number[]) => [
		...messages,
		...shares.flatMap((share, i) => round(`d${i}`, Math.round(share * budget))),
		{ ...say("still open"), timestamp: at(15) },
	];

	it("returns a released step", () => {
		const messages = abc(0.1, 0.96, 0.05);
		const scope = scopeOf(messages, claude, aBc());
		const released = advance(scope, 1).added;
		assert.deepEqual(steps(released), ["step-replace 2-3", "step-replace 6-7", "step-release 4-5"]);
		// The same conversation with less in B, so that its originals fit.
		const smaller = abc(0.1, 0.5, 0.05);
		const after = { ...scopeOf(smaller, claude, aBc(), [reopen(4, 5)]), cuts: released };
		const { view, added } = advance(after, at(11));
		assert.deepEqual(added, []);
		assert.match(textOf(render(smaller, view)), /work on b /);
		assert.doesNotMatch(textOf(render(smaller, view)), /Entries 4 to 5/);
		// Without the reopening it stays released, also with room.
		assert.doesNotMatch(textOf(render(smaller, project({ ...after, marks: [] }))), /work on b /);
	});

	it("keeps its chapter, labelled, if the originals do not fit, and triggers nothing", () => {
		const messages = abc(0.3, 0.68, 0.01);
		const scope = scopeOf(messages, claude, aBc());
		const first = advance(scope, 1).added;
		assert.deepEqual(steps(first), ["step-replace 2-3", "step-replace 6-7"]);
		const marks = [reopen(2, 3)];
		const second = advance({ ...scope, cuts: first, marks }, at(11));
		assert.deepEqual(steps(second.added), ["step-release 2-3"]);
		const sent = textOf(render(messages, second.view));
		assert.match(sent, /Entries 2 to 3: this work was reopened and is not finished\. Its originals do not fit/);
		assert.match(sent, /A: done\. B: still failing\./);
		assert.doesNotMatch(sent, /work on a |Entries 2 to 3: finished|pi-context handoff/);
		// The same request again, and a later one where much else has left: the decision stays.
		const cuts = [...first, ...second.added];
		const third = advance({ ...scope, cuts, marks }, at(12));
		assert.deepEqual(third.added, []);
		assert.deepEqual(render(messages, third.view), render(messages, second.view));
		const small = abc(0.3, 0.1, 0.01);
		assert.doesNotMatch(
			textOf(render(small, project({ ...scopeOf(small, claude, aBc(), marks), cuts }))),
			/work on a /,
		);
		// Only a new reopening asks again.
		const later = { ...scopeOf(small, claude, aBc(), [...marks, reopen(2, 3, at(1_000))]), cuts };
		assert.match(textOf(render(small, project(later))), /work on a /);
		// What the user undoes returns, whether it fits or not.
		const undone = project({ ...scope, cuts, marks, undone: new Set([second.added[0]!.id]) });
		assert.match(textOf(render(messages, undone)), /work on a /);
	});

	it("stays once it has returned, older open work leaves first, and it leaves last", () => {
		const messages = abc(0.3, 0.55, 0.1);
		const scope = scopeOf(messages, claude, aBc());
		const first = advance(scope, 1).added;
		const marks = [reopen(2, 3)];
		const shown = advance({ ...scope, cuts: first, marks }, at(11));
		assert.deepEqual(shown.added, []);
		assert.match(textOf(render(messages, shown.view)), /work on a /);

		// Growth: the older unfinished B gives way, not the reopened A, and no handoff follows.
		const long = answered(messages, 0.2);
		const grown = advance({ ...scopeOf(long, claude, aBc(), marks), cuts: first }, at(20));
		assert.deepEqual(steps(grown.added), ["step-release 4-5"]);
		const sent = textOf(render(long, grown.view));
		assert.match(sent, /work on a /);
		assert.doesNotMatch(sent, /work on b /);

		// More than B can make room for: A follows, labelled, and stays out.
		const longer = answered(messages, 0.4, 0.3);
		const full = advance({ ...scopeOf(longer, claude, aBc(), marks), cuts: first }, at(20));
		assert.deepEqual(steps(full.added), ["step-release 4-5", "step-release 2-3"]);
		assert.match(textOf(render(longer, full.view)), /Entries 2 to 3: this work was reopened and is not finished/);
		const back = { ...scopeOf(messages, claude, aBc(), marks), cuts: [...first, ...full.added] };
		assert.doesNotMatch(textOf(render(messages, project(back))), /work on a /);
	});

	it("hides for a forced pass without recording it", () => {
		const messages = abc(0.3, 0.35, 0.1);
		const scope = scopeOf(messages, claude, aBc());
		const first = advance(scopeOf(abc(0.3, 0.62, 0.01), claude, aBc()), 1).added;
		const forced = { ...scope, cuts: first, marks: [reopen(2, 3)], maxContext: 200_000, realPressure: 0.5 };
		const { view, added } = advance(forced, at(21));
		assert.ok(!steps(added).includes("step-release 2-3"), String(steps(added)));
		assert.doesNotMatch(textOf(render(messages, view)), /work on a /);
	});

	it("returns alone from the middle of a replacement, its neighbours stay replaced", () => {
		const messages = abc(0.46, 0.04, 0.46);
		const all = [step("A", "completed", 2, 3), step("B", "completed", 4, 5), step("C", "completed", 6, 7)];
		const scope = scopeOf(messages, claude, [card(2, 7, all, "A, B and C: done.")]);
		const first = advance(scope, 1).added;
		assert.deepEqual(steps(first), ["step-replace 2-7"]);
		const { view, added } = advance({ ...scope, cuts: first, marks: [reopen(4, 5)] }, at(11));
		assert.deepEqual(added, []);
		const sent = textOf(render(messages, view));
		assert.match(sent, /work on b /);
		assert.doesNotMatch(sent, /work on a |work on c /);
		assert.match(sent, /Entries 2 to 3 and 6 to 7: finished work left this view/);
		assert.match(sent, /originals still shown count/);
	});

	it("comes back newest first when only one of two fits", () => {
		const messages = abc(0.45, 0.45, 0.06);
		const chapters = [
			card(2, 3, [step("A", "completed", 2, 3)], "A: done."),
			card(4, 5, [step("B", "completed", 4, 5)], "B: done."),
		];
		const scope = scopeOf(messages, claude, chapters);
		const first = advance(scope, 1).added;
		assert.deepEqual(steps(first), ["step-replace 2-3", "step-replace 4-5"]);
		const marks = [reopen(2, 3, at(10)), reopen(4, 5, at(11))];
		const { view, added } = advance({ ...scope, cuts: first, marks }, at(12));
		assert.deepEqual(steps(added), ["step-release 2-3"]);
		const sent = textOf(render(messages, view));
		assert.match(sent, /work on b /);
		assert.doesNotMatch(sent, /work on a /);
	});
});

/** `count` steps of one round and one chapter each. */
function many(count: number, share: number, state: (i: number) => WorkStep["state"]) {
	const messages = [
		user("goal"),
		...Array.from({ length: count }, (_, i) => round(`r${i}`, Math.round((share * 380_000) / count))).flat(),
		user("next"),
		say(tail),
	];
	const chapters = Array.from({ length: count }, (_, i) =>
		card(2 * i + 2, 2 * i + 3, [step(`S${i}`, state(i), 2 * i + 2, 2 * i + 3)]),
	);
	return scopeOf(messages, claude, chapters);
}

it("needs a few projections for a reduction, not one per replaced run", () => {
	const scope = many(100, 2.2, (i) => (i % 2 ? "open" : "completed"));
	const before = projections;
	const { view, added } = advance(scope, 1);
	assert.ok(added.length > 60, String(added.length));
	assert.ok(view.tokens.total <= 0.75 * 380_000, String(view.tokens.total));
	assert.ok(projections - before <= 14, String(projections - before));
});

it("releases nothing when the finished steps alone get below the fallback limit", () => {
	const scope = many(10, 1, (i) => (i === 8 ? "completed" : "open"));
	const { view, added } = advance(scope, 1);
	assert.deepEqual(steps(added), ["step-replace 18-19"]);
	assert.ok(view.tokens.total > 0.75 * 380_000 && view.tokens.total < 0.95 * 380_000, String(view.tokens.total));
});

describe("unfinished work between a finished step and the furthest open one", () => {
	/** A as reported, B and C open, then more work: one round per request. `between` comes after A. */
	function run(reported: WorkStep["state"], replaced: boolean, reopened: boolean, between: Message[] = []) {
		const messages = [
			user("goal"),
			...round("a", 10_000),
			...between,
			...round("b", 100_000),
			...round("c", 130_000),
			...(reported === "open" && !reopened ? [] : [user("next"), ...round("t", 12_000)]),
		];
		const shift = between.length;
		const chapters = [
			card(2, 3, [step("A", reported, 2, 3)]),
			card(4 + shift, 5 + shift, [step("B", "open", 4 + shift, 5 + shift)]),
			card(6 + shift, 7 + shift, [step("C", "open", 6 + shift, 7 + shift)]),
		];
		const before = clock + 0.1;
		if (reopened) messages.push(user("A is wrong, look again"));
		const marks = reopened ? [{ ...mark(2, 3, "open", "user"), timestamp: clock + 0.1 }] : [];
		const replacement = {
			kind: "replacement",
			trigger: "step-replace",
			id: "r",
			timestamp: before,
			fromEntryId: "2",
			toEntryId: "3",
			chapterIds: ["chapter-2"],
			snapshotEntryId: "9",
			tokensBefore: 1,
			tokensAfter: 0,
		} as unknown as ReplacementCut;
		let cuts: CutRecord[] = replaced ? [replacement] : [];
		const added: string[] = [];
		let sent = "";
		for (let k = 0; k < 14; k++) {
			messages.push(...round(`u${k}`, 11_000));
			const scope = { ...loadScope(contextOf(messages), messages, claude, resolveConfig(), false), chapters, marks };
			const next = advance({ ...scope, cuts }, clock + 0.2);
			cuts = [...cuts, ...next.added];
			added.push(...steps(next.added));
			sent = textOf(render(messages, next.view));
		}
		return { added, sent };
	}
	for (const [name, reported, replaced, reopened] of [
		["replaced and reopened", "completed", true, true],
		["replaced", "completed", true, false],
		["finished and shown", "completed", false, false],
		["open and reopened", "open", false, true],
	] as const)
		it(`leaves before the current investigation and before a handoff: A ${name}`, () => {
			const { added, sent } = run(reported, replaced, reopened);
			assert.ok(!added.some((cut) => cut.includes("handoff") || cut === "fallback-cut"), String(added));
			assert.ok(added.includes("step-release 4-5"), String(added));
			// The furthest open step and everything after it stay.
			for (const id of ["c", "t", "u0", "u13"]) assert.ok(sent.includes(`work on ${id} `), id);
			assert.doesNotMatch(sent, /work on b /);
		});

	for (const [name, between] of [
		["one request", [] as Message[]],
		["a request between A and B", [user("and now B")]],
	] as const)
		it(`leaves the furthest open step when no step was ever finished: ${name}`, () => {
			const { added, sent } = run("open", false, false, [...between]);
			assert.ok(!added.some((cut) => cut.includes("handoff") || cut === "fallback-cut"), String(added));
			assert.deepEqual(
				added.map((cut) => cut.split(" ")[0]),
				["step-release", "step-release"],
			);
			assert.doesNotMatch(sent, /work on [ab] /);
			for (const id of ["c", "u0", "u13"]) assert.ok(sent.includes(`work on ${id} `), id);
		});

	it("takes the outer of two open steps that reach equally far", () => {
		const { entries } = scopeOf([user("goal"), ...round("a", 1), ...round("b", 1), ...round("c", 1)], claude, []);
		const chapters = [
			card(2, 7, [step("A", "completed", 2, 3), step("part", "open", 6, 7), step("task", "open", 4, 7)]),
		];
		assert.equal(entries[stepState(entries, chapters, []).currentFrom]?.id, "4");
	});
});
