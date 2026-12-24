// Old chapters leave the request for a bounded index that accounts for every archived range.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { buildHandoffCut, renderReplacements } from "../src/historian.ts";
import { createCalibration, estimateTokens, resolveConfig } from "../src/policy.ts";
import type { ChapterCard, ReplacementCut, StepMarkRecord } from "../src/types.ts";
import { advance, loadScope, render } from "../src/view.ts";
import { contextOf } from "./fixtures.ts";

const model = { id: "claude-test", provider: "opaque-roam-key", contextWindow: 400_000 };
const config = resolveConfig({ tailTokens: 500, tailTurns: 1 });
const tokensOf = (lines: readonly string[]) => estimateTokens(lines.join("\n").length, createCalibration());
/** A chapter of 1,800 tokens over one entry. */
const card = (n: number, from = n, to = n): ChapterCard => ({
	version: 2,
	id: `id-${n}`,
	fromEntryId: String(from),
	toEntryId: String(to),
	text: `topic ${n} of the work\n${"d".repeat(6_300)}`,
	tokens: 1_800,
	modelKey: "p/m",
	timestamp: 1,
	steps: [{ title: `topic ${n}`, state: "completed", fromEntryId: String(from), toEntryId: String(to) }],
});

/** The handoff over `count` chapters of one entry each, and which entry ranges it shows whole, indexes or merges. */
function handoff(count: number, maxContext: number) {
	const messages: Message[] = [
		...Array.from({ length: count }, (_, i): Message => ({ role: "user", timestamp: i, content: `request ${i}` })),
		{ role: "user", timestamp: count, content: "last" },
	];
	const scope = loadScope(contextOf(messages), messages, model, config, false);
	const cut = buildHandoffCut({
		...scope,
		maxContext,
		chapters: Array.from({ length: count }, (_, i) => card(i + 1)),
		notebook: "",
		fileLists: { readFiles: [], modifiedFiles: [] },
		protectedTailIds: new Set([String(count + 1)]),
		trigger: "swap-handoff",
		tokensBefore: 1,
	});
	const text = cut?.handoffText ?? "";
	const lines = text.split("\n");
	const full = [...text.matchAll(/^## Chapter (\d+) to \d+ /gm)].map((m) => Number(m[1]));
	const indexed = lines
		.flatMap((line) => /^- (id-\d+), entries (\d+) to \2: topic \2$/.exec(line)?.[2] ?? [])
		.map(Number);
	const merged = /^- entries 1 to (\d+): (\d+) older chapters, not listed; history_search/m.exec(text);
	const index = lines.filter((line) => /^- (id-|entries )/.test(line));
	return { text, full, indexed, merged: Number(merged?.[1] ?? 0), index };
}
const from = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

it("shows the newest of 50 chapters within the budget and indexes each older one", () => {
	const { text, full, indexed, merged, index } = handoff(50, 380_000);
	assert.deepEqual(full, from(43, 50));
	assert.deepEqual(indexed, from(1, 42));
	assert.equal(merged, 0);
	assert.ok(tokensOf(index) <= 4_000);
	assert.doesNotMatch(text, /not summarized here/);
});

it("merges the oldest index lines past the limit and still accounts for every range", () => {
	const { full, indexed, merged, index } = handoff(500, 380_000);
	assert.deepEqual(full, from(493, 500));
	assert.ok(merged > 1);
	assert.deepEqual(indexed, from(merged + 1, 492));
	assert.ok(tokensOf(index) <= 4_000);
	// No more lines were merged than the limit needs.
	assert.ok(tokensOf(index) > 3_900, String(tokensOf(index)));
});

it("scales the chapter budget and the index for a small window", () => {
	const { full, indexed, merged, index } = handoff(100, 32_000);
	assert.deepEqual(full, from(99, 100));
	assert.deepEqual(indexed, from(merged + 1, 98));
	assert.ok(tokensOf(index) <= 1_000);
});

it("applies the same budget to chapters that replaced finished steps", () => {
	const bulk = "w".repeat(Math.round(7_000 / 0.28));
	const messages: Message[] = [
		{ role: "user", timestamp: 0, content: "goal" },
		...(Array.from({ length: 50 }, (_, i) => ({
			role: "assistant" as const,
			timestamp: i + 1,
			content: [{ type: "text" as const, text: bulk }],
		})) as Message[]),
		{ role: "user", timestamp: 60, content: "next" },
	];
	const chapters = Array.from({ length: 50 }, (_, i) => card(i + 1, i + 2, i + 2));
	const scope = { ...loadScope(contextOf(messages), messages, model, config, false), chapters, marks: [] };
	const { view, added } = advance(scope, 1);
	assert.equal(added.length, 50);
	const sent = render(messages, view)
		.map((m) => (typeof m.content === "string" ? m.content : ""))
		.join("\n");
	assert.equal([...sent.matchAll(/^## Chapter /gm)].length, 8);
	for (let n = 1; n <= 42; n++)
		assert.ok(sent.includes(`- id-${n}, entries ${n + 1} to ${n + 1}: topic ${n}\n`), String(n));
});

it("names an open step in its index line and after lines merge, until a later mark closes it", () => {
	const count = 500;
	// Four entries per chapter, so that its steps do not overlap.
	const messages: Message[] = Array.from({ length: 4 * count + 1 }, (_, i) => ({
		role: "user",
		timestamp: i,
		content: `request ${i}`,
	}));
	const step = (title: string, state: "open" | "completed", n: number) => ({
		title,
		state,
		fromEntryId: String(n),
		toEntryId: String(n),
	});
	const chapters = Array.from({ length: count }, (_, i) => {
		const title = i === 0 ? "MIGRATION" : i === 480 ? "UPGRADE" : undefined;
		const first = 4 * i + 1;
		const plain = card(i + 1, first, first + 3);
		if (!title) return plain;
		const finished = [..."abc"].map((s, n) => step(s, "completed", first + n));
		return { ...plain, steps: [...finished, step(title, "open", first + 3)] };
	});
	const text = (marks: StepMarkRecord[]) => {
		const scope = loadScope(contextOf(messages), messages, model, config, false);
		const cut = buildHandoffCut({
			...scope,
			marks,
			chapters,
			notebook: "",
			fileLists: { readFiles: [], modifiedFiles: [] },
			protectedTailIds: new Set([String(4 * count + 1)]),
			trigger: "swap-handoff",
			tokensBefore: 1,
		});
		return cut?.handoffText ?? "";
	};
	const open = text([]);
	assert.match(open, /^- entries 1 to \d+: \d+ older chapters, not listed; [^\n]* Open steps there: MIGRATION\.$/m);
	assert.match(open, /^- id-481, entries 1921 to 1924: UPGRADE \(open\); a; b; 1 more finished$/m);
	const closed = text([
		{ version: 2, timestamp: 1, fromEntryId: "1924", toEntryId: "1925", state: "completed", source: "model" },
	]);
	assert.match(closed, /^- id-481, entries 1921 to 1924: a; b; c; 1 more finished$/m);
});

it("says the fixed wording once, however many replacements there are", () => {
	const bulk = "w".repeat(Math.round(2_500 / 0.28));
	const messages: Message[] = [
		{ role: "user", timestamp: 0, content: "goal" },
		...(Array.from({ length: 300 }, (_, i) => ({
			role: "assistant" as const,
			timestamp: i + 1,
			content: [{ type: "text" as const, text: bulk }],
		})) as Message[]),
		{ role: "user", timestamp: 400, content: "next" },
	];
	const chapters = Array.from({ length: 300 }, (_, i) => card(i + 1, i + 2, i + 2));
	const scope = { ...loadScope(contextOf(messages), messages, model, config, false), chapters };
	const { view } = advance(scope, 1);
	const added = render(messages, view)
		.flatMap((m) => (typeof m.content === "string" ? [m.content] : []))
		.filter((text) => text.startsWith("[pi-context step]"));
	const all = added.join("\n");
	assert.equal(all.split("Archived chapters, topic only").length - 1, 1);
	assert.equal(all.split("User messages stay").length - 1, 1);
	const chapterText = all
		.split("\n")
		.filter((line) => line.startsWith("ddd"))
		.join("\n");
	assert.ok(tokensOf([all]) - tokensOf([chapterText]) <= 4_600, String(tokensOf([all]) - tokensOf([chapterText])));
});

it("says in a merged index line that released work is not known to be finished", () => {
	const messages: Message[] = Array.from({ length: 501 }, (_, i) => ({
		role: "user",
		timestamp: i,
		content: `request ${i}`,
	}));
	const scope = loadScope(contextOf(messages), messages, model, config, false);
	const chapters = Array.from({ length: 500 }, (_, i) => card(i + 1));
	const merged = (trigger: ReplacementCut["trigger"]) => {
		const cut = {
			trigger,
			chapterIds: chapters.map(({ id }) => id),
			snapshotEntryId: "501",
		} as unknown as ReplacementCut;
		const own = chapters.map((_, i) => i);
		const [text] = [...renderReplacements({ ...scope, chapters }, new Map([[cut, own]])).values()];
		return /^- entries 1 to .*$/m.exec(text?.text ?? "")?.[0] ?? "";
	};
	assert.match(merged("step-release"), /older chapters, not listed, some work not known to be finished;/);
	assert.match(merged("step-replace"), /older chapters, not listed; /);
});
