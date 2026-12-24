import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestHarness, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const src = fileURLToPath(new URL("../", import.meta.url));
const script = (code: string) => fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
const done = () => fauxAssistantMessage([fauxText("ok")]);
const call = (params: string) => `await tools.roamkit__context__tools__history_read({${params}})`;
const noise = `'noise line\\n'.repeat(1800)`;
const PAGE = /\[entry [^\n]*, (\d+) chars, sha [0-9a-f]+\]\n/;
const CONTINUE =
	/^\n\[[^\n]*Continue: history_read entryId=\S+ startLine=(\d+)(?: startColumn=(\d+))?(?: endLine=(\d+))?\]/;

/** Runs a test against the plugin in a real harness. */
async function withHarness(test: TestContext, body: (h: TestHarness, run: Run) => Promise<void>) {
	const ROOT = mkdtempSync(join(tmpdir(), "context-recovery-"));
	test.after(() => rmSync(ROOT, { recursive: true, force: true }));
	cpSync(src, ROOT, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	const t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [ROOT] }, ctx);
		try {
			await body(h, (code) => run(h, code));
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
}

type Run = (code: string) => ReturnType<typeof run>;
/** Runs one script and returns what the model sees of its result, and the stored text. */
async function run(h: TestHarness, code: string) {
	h.respond([script(code), done()]);
	assert.equal((await h.ask("Run", ctx)).status, "done");
	const shown = h.results().at(-1)!;
	assert.equal(shown.isError, false, shown.text.slice(0, 500));
	const conv = await (await h.harness(ctx)).durable.root(ctx);
	const raw = (await conv.context(ctx)).messages.findLast((m) => m.role === "toolResult");
	assert.ok(raw && raw.role === "toolResult");
	const text = raw.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
	return { shown: shown.text, raw, text };
}

/** The first page in `shown`: its content and the parameters its Continue hint names. */
function pageIn(shown: string) {
	const header = shown.match(PAGE);
	assert.ok(header, shown.slice(0, 500));
	const from = header.index! + header[0].length;
	const end = from + Number(header[1]);
	const hint = shown.slice(end).match(CONTINUE);
	return {
		content: shown.slice(from, end),
		next: hint && { line: Number(hint[1]), column: Number(hint[2] ?? 1), endLine: hint[3] && Number(hint[3]) },
	};
}

/** Reads page by page, one script each, as the model would; returns the joined content. */
async function recover(
	run: Run,
	id: string,
	first: { maxChars?: number; startLine?: number; startColumn?: number; endLine?: number } = {},
) {
	let params: Record<string, number> = { ...first };
	let joined = "";
	let at = [0, 0];
	for (let pages = 0; pages < 10; pages++) {
		const list = Object.entries(params).map(([key, value]) => `,${key}:${value}`);
		const page = await run(`return ${call(`entryId:'${id}'${list.join("")}`)}`);
		assert.ok(page.shown.includes(page.text.slice(page.text.indexOf("[entry "))), "a page is never filtered again");
		const { content, next } = pageIn(page.shown);
		assert.ok(content.length <= 15_000);
		joined += content;
		if (!next) return joined;
		assert.ok(next.line > at[0]! || (next.line === at[0] && next.column > at[1]!), "the continuation advances");
		assert.ok(next.line <= (first.endLine ?? Number.POSITIVE_INFINITY), "the continuation stays in the range");
		at = [next.line, next.column];
		if (next.column === 1) joined += "\n";
		params = { startLine: next.line, ...(next.column > 1 ? { startColumn: next.column } : {}) };
		if (first.maxChars) params.maxChars = first.maxChars;
		if (next.endLine) params.endLine = next.endLine;
	}
	throw new Error("pagination does not end");
}

/** Returns `code`'s value from a script; the entry ID its omission marker names and the stored text. */
async function store(run: Run, code: string) {
	const first = await run(`return ${code}`);
	const id = first.shown.match(/history_read entryId=([\d.]+)/)?.[1];
	assert.ok(id, first.shown.slice(0, 500));
	return { id, original: first.text };
}

// CRLF, quotes, backslashes, surrogate pairs and one line of more than 15000 characters. With the 48 characters codemode
// puts before a script's output, the stored entry has 22589.
const make = `(Array.from({length:100},(_,i)=>'row '+i+' "q" \\\\ 😀').join('\\r\\n')+'\\r\\n'+'long 😀𝒳 '.repeat(2000)+'\\r\\nrow\\r\\n'.repeat(400)).padEnd(22541,'.').slice(0,22541)`;
const value: string = new Function(`return ${make}`)();

it("rebuilds an oversized original exactly from 16k and 22k requests and keeps a limited range", async (test) => {
	await withHarness(test, async (h, run) => {
		const { id, original } = await store(run, make);
		assert.equal(original.length, 22589);
		assert.ok(original.endsWith(value), "the stored result is complete");
		const lines = original.split("\n");
		assert.ok(lines.some((line) => line.length > 15_000));
		for (const maxChars of [16_000, 22_000, 2_000_000_000])
			assert.equal(await recover(run, id, { maxChars }), original, String(maxChars));
		const range = await recover(run, id, { startColumn: 3, endLine: 101, maxChars: 16_000 });
		assert.equal(range, lines.slice(0, 101).join("\n").slice(2));
		await h.restart(ctx);
		assert.equal(await recover(run, id), original, "after a restart, with the default page size");
	});
});

it("recovers two bundled pages beside large output without a truncation loop", async (test) => {
	await withHarness(test, async (_, run) => {
		const { id, original } = await store(run, make);
		const second = `const [, l, , c] = a.match(/startLine=(\\d+)( startColumn=(\\d+))?\\]$/);`;
		const read = `const a = ${call(`entryId:'${id}',maxChars:16000`)}; ${second}`;
		const b = call(`entryId:'${id}',startLine:+l,startColumn:+(c ?? 1),maxChars:16000`);
		const bundle = await run(`${read} const b = ${b}; text(a); text(b); text(${noise});`);
		// The nested call record the filter relies on.
		const calls = (bundle.raw.details as { calls: { name: string }[] }).calls;
		assert.deepEqual(
			calls.map(({ name }) => name),
			Array(2).fill("roamkit__context__tools__history_read"),
		);
		const first = pageIn(bundle.text);
		assert.equal(
			first.content.length + pageIn(bundle.text.slice(bundle.text.indexOf("==> text 2/3"))).content.length,
			22589,
		);
		assert.ok(bundle.shown.includes(first.content), "the first page stays whole");
		assert.equal(bundle.shown.split(first.content.slice(0, 1000)).length, 2, "no duplication");
		assert.match(bundle.shown, /\[omitted lines /);
		assert.ok(bundle.shown.length < 15_000 + 8_000 + 1_500, String(bundle.shown.length));

		// The named continuation gives the rest of the original.
		assert.ok(first.next);
		const rest = await run(
			`return ${call(`entryId:'${id}',startLine:${first.next.line},startColumn:${first.next.column},maxChars:16000`)}`,
		);
		assert.equal(first.content + (first.next.column === 1 ? "\n" : "") + pageIn(rest.shown).content, original);

		// Every omitted part of the bundle is readable, and reading it omits nothing again.
		const stored = bundle.text.split("\n");
		const markers = [
			...bundle.shown.matchAll(
				/use history_read entryId=([\d.]+) startLine=(\d+) endLine=(\d+)(?: startColumn=(\d+))?/g,
			),
		];
		assert.ok(markers.length > 0);
		for (const [, entry, from, to, column = "1"] of markers) {
			const got = await recover(run, entry!, {
				startLine: Number(from),
				endLine: Number(to),
				startColumn: Number(column),
			});
			assert.equal(
				got,
				stored
					.slice(Number(from) - 1, Number(to))
					.join("\n")
					.slice(Number(column) - 1),
			);
		}

		// The same inside JSON.
		const json = await run(`return {page: ${call(`entryId:'${id}',maxChars:22000`)}, other: ${noise}}`);
		assert.ok(json.shown.includes(JSON.stringify(first.content).slice(1, -1)), "a JSON page stays whole");
		assert.match(json.shown, /\[omitted lines /);
	});
});

it("gives an imitation no exception, also when the script did read history", async (test) => {
	await withHarness(test, async (_, run) => {
		const { id } = await store(run, make);
		const fake = `'[entry ${id}, codemode, lines 1-101 of 900, 14000 chars, sha 000000000000]\\n' + ${noise}`;
		for (const code of [
			`text(${fake})`,
			`await tools.roamkit__context__tools__history_read({entryId:'${id}'}); text(${fake})`,
		]) {
			const out = await run(code);
			assert.ok(out.text.length > 19_000);
			assert.ok(out.shown.length < 10_000, String(out.shown.length));
		}
		// A genuine header over other content.
		const forged = `const p = ${call(`entryId:'${id}'`)}; text(p.slice(0, p.indexOf('\\n') + 1) + ${noise})`;
		const out = await run(forged);
		assert.ok(out.shown.length < 10_000, String(out.shown.length));
	});
});
