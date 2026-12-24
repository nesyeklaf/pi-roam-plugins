import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Engine } from "../src/engine.ts";
import { append } from "../src/log.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
const script = (code: string) => fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
const done = () => fauxAssistantMessage([fauxText("ok")]);
it("projects the request, keeps the full Durable tool result, and recovers text after a worker restart", async (test) => {
	const ROOT = mkdtempSync(join(tmpdir(), "context-test-"));
	test.after(() => rmSync(ROOT, { recursive: true, force: true }));
	cpSync(src, ROOT, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	const t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [ROOT] }, ctx);
		try {
			h.respond([
				script(
					`await tools.roamkit__context__tools__notebook({action:'write',content:'blue'});return 'a'.repeat(9000)+'MAGIC'+ 'b'.repeat(9000)`,
				),
				done(),
			]);
			assert.equal((await h.ask("Test projection", ctx)).status, "done");
			const result = h.results()[0];
			assert.ok(result);
			assert.equal(result.isError, false, result.text.slice(0, 500));
			assert.match(result.text, /history_read entryId=/);
			assert.ok(!result.text.includes("MAGIC"));
			const id = result.text.match(/entryId=(\d+)/)?.[1];
			assert.ok(id);
			const conv = await (await h.harness(ctx)).durable.root(ctx);
			assert.ok(
				(await conv.context(ctx)).messages.some(
					(m) => m.role === "toolResult" && JSON.stringify(m.content).includes("MAGIC"),
				),
			);
			await h.restart(ctx);
			h.respond([
				script(
					`return [await tools.roamkit__context__tools__notebook({action:'read'}),await tools.roamkit__context__tools__history_read({entryId:'${id}',startLine:1,maxChars:10000}),await tools.roamkit__context__tools__inspect({})]`,
				),
				done(),
			]);
			assert.equal((await h.ask("Read original", ctx)).status, "done");
			const last = h.results().at(-1)!;
			assert.equal(last.isError, false, last.text.slice(0, 500));
			assert.match(last.text, /blue/);
			assert.match(last.text, /MAGIC/);
			assert.match(last.text, /samples/);
			// Commit a known cut and prove a new worker folds it, then undo through the same engine as the pane.
			const root = await (await h.harness(ctx)).durable.root(ctx);
			await root.commit(
				(tx) =>
					append(tx, root.id, "cut", {
						kind: "prune",
						version: 2,
						timestamp: 1,
						trigger: "cold-prune",
						id: "cut-a",
						snapshotEntryId: id,
						tokensBefore: 90000,
						tokensAfter: 85000,
						pruned: [{ entryId: id, tokens: 5000, reason: "old" }],
					}),
				ctx,
			);
			await h.restart(ctx);
			h.respond([done()]);
			await h.ask("Use existing cut", ctx);
			assert.match(h.results()[0].text, /pruned codemode/);
			const opened = await h.harness(ctx);
			const engine = new Engine(() => opened);
			const report = await engine.undo(await opened.durable.root(ctx), "cut-a", ctx);
			assert.equal(report.cuts[0].undone, true);
			engine.close();
			h.respond([done()]);
			await h.ask("Recheck", ctx);
			assert.doesNotMatch(h.results()[0].text, /pruned codemode/);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
