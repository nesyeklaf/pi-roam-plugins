import assert from "node:assert/strict";
import { it } from "node:test";
import { resolveConfig } from "../src/policy.ts";
import { HISTORY_PAGE_MAX, projectToolResult } from "../src/read.ts";
import { historyRead } from "../src/tools.ts";
import type { LogEntry } from "../src/types.ts";

const config = resolveConfig();
const HISTORY = "roamkit__context__tools__history_read";
const result = (id: string, text: string, extra: Partial<LogEntry> = {}): LogEntry => ({
	id,
	parentId: null,
	timestamp: 0,
	kind: "tool-result",
	toolName: "bash",
	text,
	...extra,
});
const script = (text: string): LogEntry =>
	result("9", text, {
		toolName: "codemode",
		nestedCalls: [{ toolCallId: "n", toolName: HISTORY, status: "ok" }],
	});
const project = (entry: LogEntry, cfg = config): string => projectToolResult(entry, [entry], cfg);
/** Exactly `length` UTF-16 units. */
const fill = (unit: string, length: number): string =>
	`${unit.repeat(Math.ceil(length / unit.length)).slice(0, length - 1)}.`;

/** Follows the Continue hints and joins the pages the way the hints describe them. */
function readAll(text: string, params: { maxChars?: number; endLine?: number } = {}) {
	const entries = [result("1", text)];
	let next: { startLine?: number; startColumn?: number; endLine?: number } = {};
	let joined = "";
	for (let pages = 1; pages <= 20_000; pages++) {
		const page = historyRead(entries, { entryId: "1", ...params, ...next });
		if (pages > 1) joined += next.startColumn ? "" : "\n";
		joined += page.content;
		assert.ok(page.content.length <= HISTORY_PAGE_MAX);
		assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(page.content), "no half surrogate pairs");
		// A page is never filtered again, neither direct nor returned by a script.
		const direct = result("2", page.text, { toolName: HISTORY });
		assert.equal(project(direct), page.text);
		const hint = page.text
			.slice(page.text.indexOf(page.content) + page.content.length)
			.match(/Continue: history_read entryId=1 startLine=(\d+)(?: startColumn=(\d+))?(?: endLine=(\d+))?\]$/);
		if (!hint) return { joined, pages };
		assert.ok(Number(hint[1]) <= (params.endLine ?? Number.POSITIVE_INFINITY), "continuation stays in the range");
		next = {
			startLine: Number(hint[1]),
			...(hint[2] ? { startColumn: Number(hint[2]) } : {}),
			...(hint[3] ? { endLine: Number(hint[3]) } : {}),
		};
	}
	throw new Error("pagination does not progress");
}

it("rebuilds 22589 characters exactly from 16k and 22k requests, one long line, lines and Unicode", () => {
	const texts = [
		fill("x", 22589),
		fill("line of output\n", 22589),
		fill('Grüße 😀 𝒳 "q" \\n\t\n\n', 22589),
		fill("😀", 22589),
		`\n\n${fill("y", 15000)}\n\n${fill("z", 7585)}`,
		fill("crlf line 😀\r\n", 22589),
		fill("\r\n", 22589),
		`${"a".repeat(14_999)}\r\n${"b".repeat(7588)}`,
	];
	for (const text of texts)
		for (const maxChars of [16_000, 22_000, 8_000, 4_999]) {
			const { joined, pages } = readAll(text, { maxChars });
			assert.equal(joined, text);
			assert.ok(pages >= Math.ceil(text.length / Math.min(maxChars, HISTORY_PAGE_MAX)));
		}
	assert.equal(readAll(texts[0], { maxChars: 22_000 }).pages, 2);
});

it("makes progress with tiny pages and keeps a requested range across continuations", () => {
	const text = "ab\n\n😀😀\n\n\ncd\n";
	for (const maxChars of [1, 4, 5, 6]) assert.equal(readAll(text, { maxChars }).joined, text);
	const lines = Array.from({ length: 3000 }, (_, i) => `line ${i + 1}`);
	const range = readAll(lines.join("\n"), { endLine: 2000, maxChars: 3000 });
	assert.equal(range.joined, lines.slice(0, 2000).join("\n"));
});

it("ends a range that starts inside a line without naming a continuation", () => {
	const lines = Array.from({ length: 50 }, (_, i) => `line ${i + 1} ${"x".repeat(100)}`);
	const entries = [result("1", lines.join("\n"))];
	let next: { startLine: number; startColumn?: number } = { startLine: 3, startColumn: 6 };
	let joined = "";
	for (let pages = 0; pages < 20; pages++) {
		const read = historyRead(entries, { entryId: "1", endLine: 20, maxChars: 700, ...next });
		joined += (pages && !next.startColumn ? "\n" : "") + read.content;
		const hint = read.text.match(/Continue: history_read entryId=1 startLine=(\d+)(?: startColumn=(\d+))?/);
		if (!hint) {
			assert.equal(joined, lines.slice(2, 20).join("\n").slice(5));
			assert.ok(!read.text.includes("Continue"), read.text.slice(-200));
			return;
		}
		assert.ok(Number(hint[1]) <= 20, `continuation outside the range: ${hint[0]}`);
		next = { startLine: Number(hint[1]), ...(hint[2] ? { startColumn: Number(hint[2]) } : {}) };
	}
	assert.fail("pagination does not progress");
});

const page = (id: string, text: string, maxChars = 22_000): string =>
	historyRead([result(id, text)], { entryId: id, maxChars }).text;

it("keeps a history page a script returned, as text or JSON, and still filters the other output", () => {
	const kept = page("1", fill("original\n", 22589));
	const noise = fill("noise line\n", 40_000);
	for (const [shown, wrapped] of [
		[kept, kept],
		[JSON.stringify(kept), JSON.stringify([kept, "other"])],
	]) {
		for (const text of [`${wrapped}\n${noise}`, `${noise}\n${wrapped}`, `${noise}\n${wrapped}\n${noise}`]) {
			const out = project(script(text));
			assert.ok(out.includes(shown), "page stays whole");
			assert.match(out, /\[omitted lines \d+-\d+ of \d+/);
			assert.ok(out.length < shown.length + config.outputFilterMaxChars + 1500);
		}
		assert.equal(project(script(wrapped)), wrapped);
	}
});

it("bounds bundled pages, and each omitted part can be read without being filtered again", () => {
	const pages = [1, 2, 3].map((n) => page(String(n), fill(`entry ${n}\n`, 22589)));
	const bundle = script(pages.join("\n"));
	const out = project(bundle);
	assert.ok(out.includes(pages[0]));
	assert.ok(!out.includes(pages[1]));
	assert.ok(out.length < HISTORY_PAGE_MAX + config.outputFilterMaxChars + 1500);
	const [, line] = out.match(/history_read entryId=9 startLine=(\d+)/) ?? [];
	assert.ok(line);
	const again = historyRead([bundle], { entryId: "9", startLine: Number(line), maxChars: 22_000 }).text;
	assert.equal(project(script(again)), again);
	assert.equal(project(result("3", again, { toolName: HISTORY })), again);
});

it("does not exempt output by its looks or by a history call alone", () => {
	const noise = fill("noise line\n", 40_000);
	const fake = `[entry 1, bash, lines 1-1 of 1, 14000 chars]\n${noise}`;
	assert.ok(project(result("5", fake)).length < 10_000);
	// A script that did read history but prints an imitation, also one built on a genuine header.
	assert.ok(project(script(fake)).length < 10_000, "a history call does not vouch for an imitation");
	const genuine = page("1", fill("original\n", 22589));
	const header = genuine.slice(0, genuine.indexOf("\n") + 1);
	for (const forged of [header + noise, JSON.stringify(header + noise), genuine.replace("original", "0riginal")])
		assert.ok(project(script(`${forged}\n${noise}`)).length < 10_000, "changed content is not a page");
	// Another server's tool of the same name is not Pi Context's.
	const foreign = { toolName: "mcp__other__history_read" };
	assert.ok(project(result("6", genuine + noise, foreign)).length < 10_000);
	assert.ok(project(script(noise)).length < 10_000);
	const low = resolveConfig({ outputFilterThresholdChars: 2000, outputFilterMaxChars: 1000 });
	const whole = page("1", fill("a\n", 22589));
	assert.equal(project(result("2", whole, { toolName: HISTORY }), low), whole);
});
