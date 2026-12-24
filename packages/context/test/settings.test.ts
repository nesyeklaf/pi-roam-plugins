import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as ctx,
	type PiRoamPrincipal,
	type ThingId,
	until,
	viewer,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { HeldThings, type Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import { ContextTools } from "../contract.ts";
import { withStoredModels } from "../settings-worker.ts";
import { DEFAULT_CONFIG, resolveConfig } from "../src/policy.ts";

const src = fileURLToPath(new URL("../", import.meta.url));

/** The plugin, loaded from a copy, with a home of its own for pi-context.json. */
function install(test: TestContext, file?: object) {
	const root = mkdtempSync(join(tmpdir(), "context-settings-"));
	const home = mkdtempSync(join(tmpdir(), "context-home-"));
	const { HOME, USERPROFILE } = process.env;
	Object.assign(process.env, { HOME: home, USERPROFILE: home });
	if (file) {
		mkdirSync(join(home, ".pi", "agent"), { recursive: true });
		writeFileSync(join(home, ".pi", "agent", "pi-context.json"), JSON.stringify(file));
	}
	test.after(() => {
		for (const [key, value] of Object.entries({ HOME, USERPROFILE })) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		for (const dir of [root, home]) rmSync(dir, { recursive: true, force: true });
	});
	cpSync(src, root, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	return root;
}

async function withHarness(test: TestContext, root: string, body: (t: TestServer, h: TestHarness) => Promise<void>) {
	const t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	test.after(() => t.close(ctx));
	const h = await testHarness(t, { plugins: [root] }, ctx);
	try {
		await body(t, h);
		assert.deepEqual(h.errors, []);
	} finally {
		await h.close(ctx);
	}
}

/** The Pi Context things the session's worker holds, nearest last. */
async function holding(h: TestHarness) {
	const registry = await h.host.registry(HeldThings, ctx);
	const slot = (value: Holding | undefined | null) => value?.things.get(ContextTools.name) ?? [];
	await until(registry, (value) => slot(value).length > 0, ctx);
	return { registry, things: slot(registry.value) };
}

type Args = { provider: string; models: string[] };
/** `setHistorianModels` on a Pi Context thing, as `principal`'s page calls it. */
async function save(t: TestServer, principal: PiRoamPrincipal, at: WorkspaceId, thing: ThingId, args: Args) {
	const client = await t.client(principal, ctx);
	return client.root(async (call) => {
		const ref = await call.get(ContextTools.contract, { workspace: at, thing: thing as never });
		await until(ref.state, (state) => state.kind !== "loading", call);
		assert.ok(ref.setHistorianModels, "no setter for this caller");
		return ref.setHistorianModels(args, call);
	}, ctx);
}

/** A second Pi Context thing, at the session's own place. */
async function makeHere(t: TestServer, principal: PiRoamPrincipal, at: WorkspaceId): Promise<ThingId> {
	const client = await t.client(principal, ctx);
	return client.root(async (call) => {
		const place = await call.get(Workspace, { workspace: at });
		await until(place.state, () => place.makeThing !== undefined, call);
		const input = { disabled: [] };
		return (await place.makeThing!({ kind: ContextTools.name, name: "Here", input }, call)).thing;
	}, ctx) as Promise<ThingId>;
}

/** What the worker would summarize with now, per provider. */
const lists = (registry: { readonly value: Holding | undefined | null }) =>
	withStoredModels(DEFAULT_CONFIG, registry.value).historian.modelByProvider;

/** Waits until the worker holds the stored value: no restart, the holding follows the thing. */
async function sees(registry: { readonly value: Holding | undefined | null }, expected: object) {
	for (let left = 200; left > 0; left--) {
		try {
			return assert.deepEqual(lists(registry), expected);
		} catch (error) {
			if (left === 1) throw error;
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	}
}

it("saves an ordered list that the worker reads without a restart, and only a person who may edit can", async (test) => {
	await withHarness(test, install(test), async (t, h) => {
		const by = await owner(t, ctx);
		const { registry, things } = await holding(h);
		const pi = things[0]!.thing;
		const set = (provider: string, models: string[], as: PiRoamPrincipal = by) =>
			save(t, as, h.workspace, pi, { provider, models });
		assert.deepEqual(lists(registry), {}, "no list: the session's model");

		await set("p1", ["b", "a", "b"]);
		await set("p2", ["c"]);
		await sees(registry, { p1: ["b", "a"], p2: ["c"] });
		await set("p1", ["a", "b"]);
		await set("p2", []);
		await sees(registry, { p1: ["a", "b"] });

		await assert.rejects(set("p1", ["a", "b", "c", "d"]), /models/);
		await assert.rejects(set("p1", [""]), /models/);
		const bob = await person(t, { name: "Bob", in: [h.workspace], role: viewer }, ctx);
		await assert.rejects(set("p1", ["x"], bob), /no setter|not|forbidden/i);
		// Even agents a person made Admin of a Pi Context thing, so that they hold Edit, are refused.
		const agents = { kind: "worker", session: h.session } as PiRoamPrincipal;
		const near = await makeHere(t, by, h.workspace);
		await (await t.client(by, ctx)).root(async (call) => {
			const place = await call.get(Workspace, { workspace: h.workspace });
			await until(place.state, () => place.setRole !== undefined, call);
			await place.setRole!({ party: { kind: "agent", session: h.session }, role: "admin", thing: near }, call);
		}, ctx);
		await assert.rejects(
			save(t, agents, h.workspace, near, { provider: "p1", models: ["x"] }),
			/Only a person may set/,
		);
		await sees(registry, { p1: ["a", "b"] });

		await h.restart(ctx);
		await sees((await holding(h)).registry, { p1: ["a", "b"] });
	});
});

it("lets a nearer Pi Context thing replace one provider's list and keep the others from above", async (test) => {
	await withHarness(test, install(test), async (t, h) => {
		const by = await owner(t, ctx);
		const { registry, things } = await holding(h);
		const pi = things[0]!.thing;
		await save(t, by, h.workspace, pi, { provider: "p1", models: ["a"] });
		await save(t, by, h.workspace, pi, { provider: "p2", models: ["b"] });
		const near = await makeHere(t, by, h.workspace);
		await sees(registry, { p1: ["a"], p2: ["b"] });
		await save(t, by, h.workspace, near, { provider: "p1", models: ["n"] });
		await sees(registry, { p1: ["n"], p2: ["b"] });
	});
});

it("keeps the list across a server restart", async (test) => {
	const root = install(test);
	const first = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	let t = first;
	test.after(() => t.close(ctx));
	const h = await testHarness(t, { plugins: [root] }, ctx);
	const { things } = await holding(h);
	const { thing } = things[0]!;
	const at = h.workspace;
	const by = await owner(t, ctx);
	await save(t, by, at, thing, { provider: "p1", models: ["a", "b"] });
	await h.close(ctx);
	t = await t.restart(ctx);
	const client = await t.client(await owner(t, ctx), ctx);
	const stored = await client.root(async (call) => {
		const ref = await call.get(ContextTools.contract, { workspace: at, thing: thing as never });
		await until(ref.state, (state) => state.kind === "live", call);
		return structuredClone(ref.historianModels!.value);
	}, ctx);
	assert.deepEqual(stored, [{ provider: "p1", models: ["a", "b"] }]);
});

it("turns the historian off for a list it cannot read or follow", () => {
	const thing = (kind: string, value: unknown, granted = ["read"]) => ({
		ref: { state: { value: { kind } }, granted: new Set(granted), historianModels: { value } },
	});
	const held = (...things: unknown[]) => ({ things: new Map([[ContextTools.name, things]]) }) as unknown as Holding;
	const enabled = (value: Holding | undefined | null) => withStoredModels(DEFAULT_CONFIG, value).historian.enabled;
	const list = (models: unknown) => thing("live", [{ provider: "p", models }]);
	assert.equal(enabled(held(list(["a"]))), true);
	assert.equal(enabled(held()), true, "no Pi Context thing: the file's lists");
	for (const value of [
		undefined,
		null,
		held(thing("loading", [])),
		held(thing("live", [], [])),
		held(list(["a", "b", "c", "d"])),
		held(list([])),
		held(list([""])),
		held(list(["a"]), thing("unavailable", [])),
	])
		assert.equal(enabled(value), false, JSON.stringify([...(value?.things.values() ?? [])]));
	// pi-context.json stays the fallback, and a disabled historian stays disabled.
	const file = resolveConfig({ historian: { modelByProvider: { p: "file", q: "other" } } });
	assert.deepEqual(withStoredModels(file, held(list(["a"]))).historian.modelByProvider, { p: ["a"], q: ["other"] });
	const off = resolveConfig({ historian: { enabled: false } });
	assert.equal(withStoredModels(off, held(list(["a"]))).historian.enabled, false);
});

it("summarizes with the stored models only, skipping one that is not offered", async (test) => {
	// A tiny budget, so that the second input already starts the historian.
	const file = {
		maxContextTokens: 30_000,
		reserveTokens: 1_000,
		tailTokens: 500,
		tailTurns: 1,
		historian: { chunkTokens: 4_000 },
	};
	const root = install(test, file);
	await withHarness(test, root, async (t, h) => {
		const by = await owner(t, ctx);
		const { registry, things } = await holding(h);
		const conv = await (await h.harness(ctx)).durable.root(ctx);
		const provider = (await conv.agent(ctx)).model!.provider;
		await save(t, by, h.workspace, things[0]!.thing, { provider, models: ["gone-model", "faux-thinking"] });
		await sees(registry, { [provider]: ["gone-model", "faux-thinking"] });

		const called: string[] = [];
		const answer = (_c: unknown, _o: unknown, _s: unknown, model: { id: string }) => {
			called.push(model.id);
			return fauxAssistantMessage([fauxText("- summary")]);
		};
		h.respond(Array(30).fill(answer));
		for (let turn = 0; turn < 4 && !called.includes("faux-thinking"); turn++) {
			assert.equal((await h.ask(`${turn} ${"words ".repeat(5_000)}`, ctx)).status, "done");
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		assert.ok(called.includes("faux-thinking"), called.join());
		assert.ok(
			called.every((id) => id === "faux-1" || id === "faux-thinking"),
			called.join(),
		);
	});
});
