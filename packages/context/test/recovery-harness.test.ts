import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const src = fileURLToPath(new URL("../", import.meta.url));
const script = (code: string) => fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
const done = () => fauxAssistantMessage([fauxText("ok")]);

it("keeps pages a script returns beside large output, and recovers the original exactly", async (test) => {
	const ROOT = mkdtempSync(join(tmpdir(), "context-recovery-"));
	test.after(() => rmSync(ROOT, { recursive: true, force: true }));
	cpSync(src, ROOT, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	const t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [ROOT] }, ctx);
		try {
			// 22589 characters in lines, with quotes, backslashes and surrogate pairs.
			const make = `Array.from({length:1200},(_,i)=>'row '+i+' "q" \\\\ 😀').join('\\n').padEnd(22589,'.')`;
			const original: string = new Function(`return ${make}`)();
			assert.equal(original.length, 22589);
			/** Runs one script and returns what the model sees of its result, and the stored message. */
			const run = async (code: string) => {
				h.respond([script(code), done()]);
				assert.equal((await h.ask("Run", ctx)).status, "done");
				const shown = h.results().at(-1)!;
				assert.equal(shown.isError, false, shown.text.slice(0, 500));
				const conv = await (await h.harness(ctx)).durable.root(ctx);
				const raw = (await conv.context(ctx)).messages.findLast((m) => m.role === "toolResult");
				assert.ok(raw && raw.role === "toolResult");
				const text = raw.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
				return { shown: shown.text, raw, text };
			};

			const first = await run(`return ${make}`);
			const id = first.shown.match(/history_read entryId=([\d.]+)/)?.[1];
			assert.ok(id, first.shown.slice(0, 500));
			assert.ok(first.text.includes(original), "the stored result is complete");

			const read = `tools.roamkit__context__tools__history_read({entryId:'${id}',maxChars:22000`;
			const noise = `'noise line\\n'.repeat(1800)`;

			// Page as its own text item next to 19800 characters of other output.
			const mixed = await run(`const page = await ${read}}); text(page); text(${noise});`);
			// The nested call record the filter relies on.
			const calls = (mixed.raw as { nestedCalls?: { calls: { name: string }[] } }).nestedCalls?.calls;
			const shownCalls = (mixed.raw.details as { calls: { name: string }[] }).calls;
			assert.deepEqual(
				(calls ?? shownCalls).map((c) => c.name),
				["roamkit__context__tools__history_read"],
			);
			const header = mixed.text.match(/\[entry [^\n]*, (\d+) chars\]\n/)!;
			// One less than the cap when the cut would split a surrogate pair.
			const size = Number(header[1]);
			assert.ok(size >= 14998 && size <= 15000, String(size));
			const pageText = first.text.slice(0, size);
			assert.ok(mixed.shown.includes(pageText), "page stays whole");
			assert.match(mixed.shown, /Continue: history_read/);
			assert.match(mixed.shown, /\[omitted lines /);
			assert.ok(mixed.shown.length < 15000 + 8000 + 1500, String(mixed.shown.length));
			assert.equal(mixed.shown.split(first.text.slice(0, 1000)).length, 2, "no duplication");

			// The same inside JSON.
			const json = await run(`return {page: await ${read}}), other: ${noise}}`);
			assert.ok(json.shown.includes(JSON.stringify(pageText).slice(1, -1)), "JSON page stays whole");
			assert.match(json.shown, /\[omitted lines /);
			assert.ok(json.shown.length < json.text.length);

			// Raw recovery after a restart, page by page, as the Continue hints say.
			await h.restart(ctx);
			let recovered = "";
			let params = "";
			for (let pages = 1; pages <= 2; pages++) {
				const page = await run(`return await ${read}${params}})`);
				const at = page.text.indexOf("[entry ");
				assert.ok(page.shown.includes(page.text.slice(at)), "a page is never filtered again");
				const body = page.shown.slice(page.shown.indexOf("[entry ")).match(/^\[entry [^\n]*, (\d+) chars\]\n/)!;
				const from = page.shown.indexOf("[entry ") + body[0].length;
				const column = params.includes("startColumn");
				recovered += (pages > 1 && !column ? "\n" : "") + page.shown.slice(from, from + Number(body[1]));
				const hint = page.shown.match(/startLine=(\d+)(?: startColumn=(\d+))?\]$/);
				if (!hint) break;
				params = `,startLine:${hint[1]}${hint[2] ? `,startColumn:${hint[2]}` : ""}`;
			}
			assert.equal(recovered, first.text);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
