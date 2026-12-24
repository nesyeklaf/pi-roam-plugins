import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { type Conversation, type EntryRecord, fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { Engine } from "../src/engine.ts";
import { append, contextWithNotebook } from "../src/log.ts";

/** Frozen copy of how 0.1.0 reads its records: only those after the newest head marker. */
function read01(rows: readonly EntryRecord[], head = 0) {
	const data = (key: string) =>
		rows
			.filter((r) => r.kind === `roamkit.context.${key}` && r.id > head)
			.map((r) => r.data as { version: number; content: string; id: string; undoneCutId: string })
			.filter((d) => d.version === 2);
	return {
		notebook: data("notebook").at(-1)?.content ?? "",
		cuts: data("cut").map((c) => c.id),
		undone: data("undo").map((u) => u.undoneCutId),
	};
}
const open01 = async (conv: Conversation) => {
	const c = await conv.context(ctx);
	return read01(c.entries, c.head?.id);
};
const open02 = async (conv: Conversation) => {
	const c = await contextWithNotebook(conv, ctx);
	return read01(c.entries, c.head?.id);
};
const note = (conv: Conversation, content: string) =>
	conv.commit((tx) => append(tx, conv.id, "notebook", { version: 2, timestamp: 1, content }), ctx);
const cut = (conv: Conversation, id: string) =>
	conv.commit(
		(tx) =>
			append(tx, conv.id, "cut", {
				kind: "prune",
				version: 2,
				timestamp: 1,
				trigger: "cold-prune",
				id,
				snapshotEntryId: "1",
				tokensBefore: 2,
				tokensAfter: 1,
				pruned: [],
			}),
		ctx,
	);
const undo = (conv: Conversation, id: string) =>
	conv.commit((tx) => append(tx, conv.id, "undo", { version: 2, timestamp: 1, undoneCutId: id }), ctx);
const count = async (conv: Conversation) => (await conv.entries({}, 1000, undefined, ctx)).items.length;

it("keeps the notebook across native compaction but not reset, through 0.1 -> 0.2 -> 0.1", async () => {
	const t = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [] }, ctx);
		try {
			const root = async () => (await h.harness(ctx)).durable.root(ctx);
			const turn = async () => {
				h.respond([fauxAssistantMessage([fauxText("ok")])]);
				assert.equal((await h.ask("x".repeat(100_000), ctx)).status, "done");
			};
			const compact = async () => {
				await turn();
				await turn();
				const conv = await root();
				const before = (await conv.context(ctx)).head?.id;
				h.respond([fauxAssistantMessage([fauxText("summary")]), fauxAssistantMessage([fauxText("summary")])]);
				await conv.compact(undefined, ctx);
				for (let i = 0; i < 500; i++) {
					const head = (await conv.context(ctx)).head;
					if (head && head.id !== before) return assert.notEqual(head.head, head.id);
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				assert.fail("no native compaction");
			};
			// 0.1: notebook, cut, undo, then a native compaction hides all three.
			await turn();
			let conv = await root();
			await note(conv, "blue");
			await cut(conv, "old");
			await undo(conv, "old");
			assert.deepEqual(await open01(conv), { notebook: "blue", cuts: ["old"], undone: ["old"] });
			await compact();
			assert.equal((await open01(conv)).notebook, "");
			// 0.2: carried once; cuts and undo keep their v2 scope.
			assert.deepEqual(await open02(conv), { notebook: "blue", cuts: [], undone: [] });
			const size = await count(conv);
			await open02(conv);
			assert.equal(await count(conv), size);
			await cut(conv, "new");
			await undo(conv, "new");
			await h.restart(ctx);
			conv = await root();
			// 0.1 again reads everything 0.2 left, and writes on.
			assert.deepEqual(await open01(conv), { notebook: "blue", cuts: ["new"], undone: ["new"] });
			await note(conv, "green");
			await compact();
			assert.equal((await open02(conv)).notebook, "green");
			// A clear stays cleared.
			await note(conv, "");
			await compact();
			assert.equal((await open02(conv)).notebook, "");
			// Explicit reset, plain or with handoff text, cuts the notebook off, also after a later compaction.
			for (const handoff of [undefined, "handoff"]) {
				await note(conv, "secret");
				await conv.reset(handoff, ctx);
				const n = await count(conv);
				assert.equal((await open02(conv)).notebook, "");
				assert.equal(await count(conv), n);
				await compact();
				assert.equal((await open02(conv)).notebook, "");
				assert.equal((await open01(conv)).notebook, "");
			}
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});

// Task 2.2: the notebook tool (`Engine.notebook`), the inspect tool and the Inspector (`Engine.report`) after
// repeated native compaction and a restart.
it("reads, writes and inspects one current note across native compactions, a restart and a reset", async () => {
	const t = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [] }, ctx);
		try {
			let opened = await h.harness(ctx);
			let engine = new Engine(() => opened);
			const root = () => opened.durable.root(ctx);
			const compact = async () => {
				for (let i = 0; i < 2; i++) {
					h.respond([fauxAssistantMessage([fauxText("ok")])]);
					assert.equal((await h.ask("x".repeat(100_000), ctx)).status, "done");
				}
				const conv = await root();
				const before = (await conv.context(ctx)).head?.id;
				h.respond([fauxAssistantMessage([fauxText("summary")]), fauxAssistantMessage([fauxText("summary")])]);
				await conv.compact(undefined, ctx);
				for (let i = 0; i < 500; i++) {
					const head = (await conv.context(ctx)).head;
					if (head && head.id !== before) return assert.notEqual(head.head, head.id);
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				assert.fail("no native compaction");
			};
			const note = async (action: "read" | "write" | "append", content?: string) =>
				engine.notebook(await root(), { action, content }, ctx);
			const agrees = async (content: string) => {
				assert.equal((await engine.report(await root(), ctx)).bytes, Buffer.byteLength(content));
				assert.equal(await note("read"), content || "(notebook is empty)");
			};
			await note("write", "blue");
			await compact();
			// Inspect first: it must not depend on a read having carried the note.
			await agrees("blue");
			await compact();
			await note("append", "green");
			await compact();
			await compact();
			await h.restart(ctx);
			opened = await h.harness(ctx);
			engine = new Engine(() => opened);
			await agrees("blue\ngreen");
			await (await root()).reset(undefined, ctx);
			await agrees("");
			await compact();
			await agrees("");
			await note("append", "red");
			await compact();
			await agrees("red");
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
