import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT,
	isChordError,
	sessionOf,
	uuidv7,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { Edits } from "../plugin.ts";

it("previews without a write and refuses a different author, a non-prompt and a stale edit", async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(60000), BACKGROUND_CONTEXT);
	const server = await testServer(
		{ leaveOut: ["ssh"], idleMs: 120_000, plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER] },
		ctx,
	);
	try {
		const by = await owner(server, ctx);
		const workspace = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
		const provider = await testModelProvider(server, { by, workspace, script: ["One", "Two"] }, ctx);
		const other = await person(server, { name: "Other", in: [workspace] }, ctx);
		await server.host.root(async (root) => {
			const made = await makeWorkspace(
				await root.get(Things, {}),
				SessionWorkspace,
				{
					workspace,
					name: "Review",
					by: { kind: "person", person: by.person },
					input: { shared: true, model: { provider, model: ids.model("faux-thinking"), thinking: "high" } },
				},
				root,
			);
			const session = sessionOf(made.workspace);
			const source = { session, conversation: ROOT_MAIN };
			const control = await root.get(SessionControl, { session });
			async function send(text: string, count: number) {
				await control.send({ text, requestId: uuidv7(), author: by }, root);
				for (;;) {
					const result = await control.answer({ entries: 30 }, root);
					if (result.state === "idle" && result.answers.length === count) return;
					await delay(30, undefined, { signal: ctx.abortSignal });
				}
			}
			await send("First", 1);
			await server.host.root(
				async (user) => {
					const service = withTicks(await user.get(Edits, source), "configure")!;
					const chat = withTicks(await user.get(AgentConversation, source), "read")!;
					const read = async () => (await chat.entries({ limit: 30 }, user)).items as EntryRecord[];
					const initial = await read();
					const entry = initial.find((r) => r.kind === INPUT_ENTRY)!.id;
					const answer = initial.find((r) => r.model?.[0]?.role === "assistant")!.id;
					const { parts, tail } = await service.preview({ entry }, user);
					assert.deepEqual(parts, ["First"]);
					assert.deepEqual(await read(), initial);
					await assert.rejects(service.preview({ entry: answer }, user), (error) =>
						isChordError(error, "forbidden"),
					);
					await assert.rejects(
						server.host.root(
							async (visitor) => {
								const edits = withTicks(await visitor.get(Edits, source), "configure");
								assert.ok(edits);
								return edits.preview({ entry }, visitor);
							},
							ctx,
							{ principal: other },
						),
						(error) => isChordError(error, "forbidden"),
					);
					await send("Someone continued", 2);
					await assert.rejects(service.branch({ entry, tail }, user), (error) => isChordError(error, "invalid"));
					const after = await control.answer({ entries: 30 }, root);
					assert.deepEqual(
						after.answers.map((a) => a.text),
						["One", "Two"],
					);
				},
				ctx,
				{ principal: by },
			);
		}, ctx);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(BACKGROUND_CONTEXT);
	}
});
