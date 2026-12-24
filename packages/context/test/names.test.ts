import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { contextPlugin } from "../plugin.ts";
import { Engine } from "../src/engine.ts";
import { artifacts } from "../src/log.ts";
import { kindName, kindOf, ownTool, setFormerIds } from "../src/names.ts";
import { loadLog } from "../src/record.ts";

afterEach(() => setFormerIds(undefined));

const row = (id: number, kind: string, data: object) =>
	({ id, kind, data: { version: 2, ...data } }) as unknown as EntryRecord;
const rows = [
	row(1, "old.context.chapter", { id: "c1" }),
	row(2, "old.context.notebook", { timestamp: 1, content: "old note" }),
	row(3, "old.context.cut", { id: "cut-1" }),
	row(4, "old.context.undo", { undoneCutId: "cut-1" }),
	row(5, "other.context.notebook", { timestamp: 9, content: "foreign" }),
];

test("the declared ID is the one stored entries use", () => {
	assert.equal(contextPlugin.name, "roamkit.context");
	assert.equal(kindName("cut"), `${contextPlugin.name}.cut`);
});

test("entries under a former ID are read only if the settings name it", () => {
	assert.equal(artifacts(rows).chapters.length, 0);
	setFormerIds(["old.context"]);
	const found = artifacts(rows);
	assert.equal(found.chapters.length, 1);
	assert.equal(found.notebook.content, "old note");
	assert.deepEqual([...found.undone], ["cut-1"]);
	assert.equal(found.rebuiltAt, 4);
	// A longer name that only starts alike is another plugin's.
	assert.equal(kindOf({ kind: "old.contextual.cut" }), "old.contextual.cut");
	assert.equal(ownTool("old__context__tools__history_read"), "history_read");
	assert.equal(ownTool("other__context__tools__history_read"), "other__context__tools__history_read");
});

test("the historian keeps its pause and usage across the change of ID", async () => {
	const budget = { version: 1, attempts: 3, inputTokens: 5, outputTokens: 6, failures: 3, retryAt: 7, aborted: 0 };
	const saved = row(1, "old.context.historian", {
		budget,
		events: [],
		candidates: 2,
		candidate: "",
		used: 0,
		usedIds: [],
	});
	const conv = { entries: async () => ({ items: [saved] }) } as never;
	assert.equal(await loadLog(conv, undefined as never), undefined);
	setFormerIds(["old.context"]);
	const read = await loadLog(conv, undefined as never);
	assert.deepEqual([read?.log.candidates, read?.budget?.failures], [2, 3]);
});

test("former IDs come from the settings file", () => {
	const home = mkdtempSync(join(tmpdir(), "context-names-"));
	const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
	Object.assign(process.env, { HOME: home, USERPROFILE: home });
	try {
		mkdirSync(join(home, ".pi", "agent"), { recursive: true });
		writeFileSync(join(home, ".pi", "agent", "pi-context.json"), '{"formerPluginIds":["old.context"]}');
		new Engine(() => undefined);
		assert.equal(kindOf({ kind: "old.context.cut" }), "roamkit.context.cut");
	} finally {
		for (const [key, value] of Object.entries(before))
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		rmSync(home, { recursive: true, force: true });
	}
});
