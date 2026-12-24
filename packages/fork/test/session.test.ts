import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
	AssistantEntry,
	BACKGROUND_CONTEXT,
	CompactionEntry,
	isChordError,
	ResetEntry,
	sessionOf,
	UserEntry,
	uuidv7,
	Workspace,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { Forks, History } from "../plugin.ts";

it("copies committed history privately and continues with independent model context", async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(60000), BACKGROUND_CONTEXT);
	const server = await testServer(
		{ leaveOut: ["ssh"], idleMs: 120_000, plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER] },
		ctx,
	);
	try {
		const by = await owner(server, ctx);
		const workspace = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
		const provider = await testModelProvider(
			server,
			{ by, workspace, script: ["First answer", "Next answer", "Third answer"] },
			ctx,
		);
		const model = { provider, model: ids.model("faux-thinking"), thinking: "high" } as const;
		const editor = await person(server, { name: "Editor", in: [workspace] }, ctx);
		await assert.rejects(
			server.host.root((root) => root.get(Forks, {}), ctx, { principal: editor }),
			(error) => isChordError(error, "forbidden"),
		);
		await server.host.root(async (root) => {
			const made = await makeWorkspace(
				await root.get(Things, {}),
				SessionWorkspace,
				{
					workspace,
					name: "Original",
					by: { kind: "person", person: by.person },
					input: { model, shared: true },
				},
				root,
			);
			const session = sessionOf(made.workspace);
			const original = await root.get(SessionControl, { session });
			async function send(control: typeof original, text: string, count: number) {
				await control.send({ text, requestId: uuidv7(), author: by }, root);
				for (;;) {
					const result = await control.answer({ entries: 50 }, root);
					if (result.state === "idle" && result.answers.length >= count) return result.answers.map((a) => a.text);
					await delay(30, undefined, { signal: ctx.abortSignal });
				}
			}
			assert.deepEqual(await send(original, "Original question", 1), ["First answer"]);
			await assert.rejects(
				server.host.root((user) => user.get(History, { session }), ctx, { principal: by }),
				(error) => isChordError(error, "forbidden"),
			);
			const read = async (id: typeof session) => (await root.get(History, { session: id })).snapshot({}, root);
			const initial = await read(session);
			const turns = initial.entries as EntryRecord[];
			const prompt = turns.find((row) => row.model?.[0]?.role === "user")!;
			const answer = turns.find((row) => row.model?.[0]?.role === "assistant")!;
			await send(original, "Later question", 2);
			const before = await read(session);
			const branch = (entry: number) =>
				server.host.root(
					async (user) =>
						(await user.get(Forks, {})).make({ session, through: { conversation: ROOT_MAIN, entry } }, user),
					ctx,
					{ principal: by },
				);
			await assert.rejects(branch(999999));
			const atPrompt = await branch(prompt.id);
			const promptControl = await root.get(SessionControl, { session: atPrompt });
			const idle = await promptControl.answer({ entries: 50 }, root);
			assert.equal(idle.state, "idle");
			assert.equal(idle.answers.length, 0);
			const promptHistory = (await read(atPrompt)).entries as EntryRecord[];
			assert.deepEqual(
				promptHistory.map((r) => r.model),
				turns.slice(0, turns.indexOf(prompt) + 1).map((r) => r.model),
			);
			assert.deepEqual(await send(promptControl, "Clarification", 1), ["First answer"]);
			const copy = await branch(answer.id);
			assert.notEqual(copy, session);
			const info = (await root.get(Workspace, { workspace: copy })).info.value;
			assert.equal(info.name, "Fork of Original");
			assert.equal(info.parent, workspace);
			assert.ok(info.present && info.private);
			const copied = await read(copy);
			assert.deepEqual(
				(copied.entries as EntryRecord[]).map((r) => r.model),
				turns.slice(0, turns.indexOf(answer) + 1).map((r) => r.model),
			);
			assert.deepEqual(copied.model, model);
			assert.deepEqual(copied.location, before.location);
			// The scripted provider chooses its answer by counting prior assistant messages in its actual request.
			const next = await root.get(SessionControl, { session: copy });
			assert.deepEqual(await send(next, "Only in copy", 2), ["First answer", "Next answer"]);
			assert.deepEqual(await read(session), before);
		}, ctx);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(BACKGROUND_CONTEXT);
	}
});

it("rebases context edits, handoff and compaction boundaries across history pages", async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(60000), BACKGROUND_CONTEXT);
	const server = await testServer({ leaveOut: ["ssh"], idleMs: 120_000, plugins: [`${import.meta.dirname}/..`] }, ctx);
	try {
		const by = await owner(server, ctx);
		await server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{
					workspace: await things.pi({}, root),
					name: "Long",
					by: { kind: "person", person: by.person },
					input: {},
				},
				root,
			);
			const session = sessionOf(made.workspace);
			const history = await root.get(History, { session });
			const entries = Array.from({ length: 103 }, (_, i) => ({
				id: 1000 + i * 2,
				kind: UserEntry.kind,
				model: [{ role: "user", timestamp: Date.now(), content: [{ type: "text", text: `Question ${i}` }] }],
			}));
			entries[1]!.kind = ResetEntry.kind;
			entries[101]!.kind = CompactionEntry.kind;
			await history.seed(
				{
					entries: [
						...entries.map((entry, i) => ({
							...entry,
							...(i === 1 && { head: entry.id }),
							...(i === 100 && { edits: [{ target: entries[3]!.id, action: "omit" }] }),
							...(i === 101 && { head: entries[2]!.id, data: { reason: "manual" } }),
						})),
						...["aborted", "length", "error"].map((stopReason, i) => ({
							id: 2000 + i,
							kind: AssistantEntry.kind,
							model: [
								{
									role: "assistant",
									stopReason,
									timestamp: Date.now(),
									content: [{ type: "text", text: "Incomplete" }],
								},
							],
						})),
					],
				},
				root,
			);
			await assert.rejects(history.seed({ entries }, root), (error) => isChordError(error, "invalid"));
			const saved = (await history.snapshot({}, root)).entries as EntryRecord[];
			assert.equal(saved.length, 106);
			for (const partial of saved.slice(103)) {
				await assert.rejects(
					history.snapshot({ through: { conversation: ROOT_MAIN, entry: partial.id } }, root),
					(error) => isChordError(error, "invalid"),
				);
			}
			const copy = await server.host.root(
				async (user) =>
					(await user.get(Forks, {})).make(
						{ session, through: { conversation: ROOT_MAIN, entry: saved[102]!.id } },
						user,
					),
				ctx,
				{ principal: by },
			);
			const result = await (await root.get(History, { session: copy })).snapshot({}, root);
			const rows = result.entries as EntryRecord[];
			assert.equal(rows.length, 103);
			assert.equal(rows[1]!.head, rows[1]!.id);
			assert.equal(rows[100]!.edits?.[0]?.target, rows[3]!.id);
			assert.equal(rows[101]!.head, rows[2]!.id);
		}, ctx);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(BACKGROUND_CONTEXT);
	}
});
