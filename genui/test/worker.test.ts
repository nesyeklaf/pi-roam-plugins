// The agents' side through a real worker on a faux model: the prompt section, the guide and the check, and their switch.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, withTicks } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type GenuiToolsId, GenuiToolsKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer(
		{ plugins: [ROOT, TEST_MODEL_PROVIDER], leaveOut: process.platform === "win32" ? ["ssh"] : [] },
		context,
	);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** Runs `code` as the agent's script; what it returned. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Go.", context)).status, "done");
	return h.results().at(-1)!.text;
}

const sections = () => JSON.stringify([...h.sections()]);

it("tells the agent when to use components, gives the guide and checks a block", async () => {
	const answer = await script(`
		const { text } = await tools.superdao__genui__tools__guide({ components: ["table"] });
		const good = await tools.superdao__genui__tools__validate({ spec: '{"items":[{"type":"text","content":"x"}]}' });
		const cut = await tools.superdao__genui__tools__validate({ spec: '{"items":[{"type":"text","content":"x"},' });
		const bad = await tools.superdao__genui__tools__validate({ spec: { items: [{ type: "nope" }] } });
		return JSON.stringify([text.includes("columns (required)"), good, cut, bad.next, bad.json === undefined]);
	`);
	assert.ok(
		answer.includes(
			'[true,{"valid":"yes","next":"emit_fence","json":"{\\"items\\":[{\\"type\\":\\"text\\",\\"content\\":\\"x\\"}]}"',
		),
		answer,
	);
	assert.ok(answer.includes('"valid":"repaired","next":"emit_repaired_fence"'), answer);
	assert.ok(answer.endsWith('"fix_and_revalidate",true]'), answer);
	assert.ok(sections().includes("superdao__genui__tools__guide"), sections().slice(0, 2000));
	assert.ok(sections().includes("superdao__genui__tools__validate"));
	assert.match(sections(), /editable draft/);
	assert.doesNotMatch(sections(), /genui-action/);
});

it("says nothing once the guide is switched off", async () => {
	await script("return 1;");
	assert.ok(sections().includes("dsh-ui"));
	const owner = await machineOwner(t, context);
	await (await t.client(owner, context)).root(async (ctx) => {
		const { thing } = await t.host.root((root) => root.get(OneThing, { kind: GenuiToolsKind.name }), context);
		const tools = await ctx.get(GenuiToolsKind.contract, {
			workspace: h.workspace,
			thing: thing.value as GenuiToolsId,
		});
		await withTicks(tools, "edit")!.switchTool({ tool: "guide", on: false }, ctx);
	}, context);
	await waitUntil(async () => {
		await script("return 1;");
		return !sections().includes("dsh-ui");
	});
});

/** Asks `done` again until it holds: a switch reaches the worker a moment after its call. */
async function waitUntil(done: () => Promise<boolean>): Promise<void> {
	for (let tries = 0; tries < 20; tries += 1) {
		if (await done()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.fail("the section stayed");
}
