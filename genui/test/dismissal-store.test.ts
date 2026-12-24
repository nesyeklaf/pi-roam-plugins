// Real plugin facets, server admission, links, follow notifications, and disk store. No worker required.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	ROOT_CONVERSATION,
	refused,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Dismissals } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const prompt = { conversation: ROOT_CONVERSATION, source: "a:1700000000000:0", revision: "f".repeat(64) };
const dismiss = { ...prompt, dismissed: true };
const restore = { ...prompt, dismissed: false };

it("syncs only the viewer's prompts, survives restart, follows revocation and starts no workers", async () => {
	let server = await testServer({ plugins: [ROOT], leaveOut: process.platform === "win32" ? ["ssh"] : [] }, context);
	try {
		const me = await owner(server, context);
		const things = await thingsStore(server.host, context);
		const make = async (name: string) =>
			sessionOf(
				await things.makeWorkspace(
					{
						kind: SessionWorkspace.name,
						workspace: things.pi,
						input: {},
						name,
						by: { kind: "person", person: me.person },
					},
					context,
				),
			);
		const session = await make("Original");
		const fork = await make("Fork");
		const viewer = await person(server, { name: "Viewer", in: [session], role: "viewer" }, context);
		const tab1 = await server.client(viewer, context);
		const tab2 = await server.client(viewer, context);
		const other = await server.client(me, context);
		const follow = { follow: ["dismissed"] } as const;
		const a = await tab1.get(Dismissals, { session }, context, follow);
		const b = await tab2.get(Dismissals, { session }, context, follow);
		assert.deepEqual(a.dismissed.value.rows, []);
		await b.set(dismiss, context);
		const first = await until(a.dismissed, ({ rows }) => rows.length === 1, within("second tab", context));
		assert.deepEqual(first.rows[0], { ...prompt, at: first.rows[0]!.at });
		await a.set(dismiss, context);
		assert.deepEqual(a.dismissed.value, first);
		await Promise.all([
			a.set({ ...dismiss, conversation: ids.conversation("2") }, context),
			b.set({ ...dismiss, source: "a:1700000000000:1" }, context),
			a.set({ ...dismiss, revision: "a".repeat(64) }, context),
		]);
		await until(a.dismissed, ({ rows }) => rows.length === 4, within("concurrent writes", context));
		const theirs = await other.get(Dismissals, { session }, context, follow);
		assert.deepEqual(theirs.dismissed.value.rows, []);
		await theirs.set(dismiss, context);
		assert.deepEqual((await other.get(Dismissals, { session: fork }, context, follow)).dismissed.value.rows, []);
		await a.set(restore, context);
		await a.set(restore, context);
		assert.equal(a.dismissed.value.rows.length, 3);
		assert.deepEqual(await server.workers(context), {});
		assert.deepEqual(server.errors, []);
		server = await server.restart(context);
		const client = await server.client(viewer, context);
		const mine = await client.get(Dismissals, { session }, context, follow);
		assert.equal(mine.dismissed.value.rows.length, 3);
		const store = await thingsStore(server.host, context);
		await store.unsetRole({ workspace: session, party: { kind: "person", person: viewer.person } }, context);
		await until(mine.state, (state) => state.kind !== "live", within("revoked", context));
		await refused(client.get(Dismissals, { session }, context, follow));
		const persisted = await (await server.client(me, context)).get(Dismissals, { session }, context, follow);
		assert.equal(persisted.dismissed.value.rows.length, 1);
		await persisted.set(restore, context);
		assert.equal(persisted.dismissed.value.rows.length, 0);
		assert.deepEqual(await server.workers(context), {});
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
	}
});
