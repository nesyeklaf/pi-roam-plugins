// The ticks of the pane's remote, as the real server enforces them (the page tests admit whatever they are told).
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until } from "@earendil-works/pi-roam/v1";
import { person, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Inspector, type Rules } from "../own.ts";

const METHODS = ["rules", "addRule", "editRule", "removeRule", "report", "undo"] as const;
type Pane = { state: unknown; rules: (args: object, ctx: never) => Promise<Rules> };

it(
	"gives a viewer of the session only the rule list, and an editor all of the pane",
	{ timeout: 90_000 },
	async (t) => {
		const root = mkdtempSync(join(tmpdir(), "context-access-"));
		t.after(() => rmSync(root, { recursive: true, force: true }));
		const source = fileURLToPath(new URL("../", import.meta.url));
		cpSync(source, root, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
		const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
		t.after(() => server.close(ctx));
		const h = await testHarness(server, { plugins: [root] }, ctx);
		t.after(() => h.close(ctx));
		const conversation = String((await (await h.harness(ctx)).durable.root(ctx)).id);
		for (const [role, allowed] of [
			["viewer", ["rules"]],
			["editor", METHODS],
		] as const) {
			const member = await person(server, { name: role, in: [h.workspace], role }, ctx);
			const client = await server.client(member, ctx);
			await client.root(async (call) => {
				const ref = (await call.get(Inspector, { session: h.session })) as unknown as Pane;
				await until(ref.state as never, (state: { kind: string }) => state.kind !== "loading", call);
				assert.deepEqual((await ref.rules({ conversation }, call as never)).rules, []);
				// The server hands out only the methods the person's ticks give.
				assert.deepEqual(
					METHODS.filter((name) => typeof (ref as unknown as Record<string, unknown>)[name] === "function"),
					[...allowed],
					role,
				);
			}, ctx);
		}
	},
);
