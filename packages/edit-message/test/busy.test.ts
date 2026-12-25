import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

it("keeps the button in sight, dimmed, while Pi works", { skip: BROWSER_SKIP, timeout: 60_000 }, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(55_000), BACKGROUND_CONTEXT);
	const page = await openPage(
		{
			leaveOut: ["ssh"],
			idleMs: 120_000,
			plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: DESKTOP,
		},
		ctx,
	);
	const { browser, server, as } = page;
	const folder = await mkdtemp(join(tmpdir(), "edit-busy-"));
	try {
		// The command ends once the test writes this file, so "busy" is a state and not a race.
		const script = [callAnswer("bash", { command: "until [ -f go ]; do sleep 0.1; done" }), "Finished."];
		const session = await server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const workspace = await things.pi({}, root);
			const provider = await testModelProvider(server, { by: as, workspace, script }, ctx);
			const machine = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const input = {
				model: { provider, model: ids.model("faux-1"), thinking: "off" },
				location: { kind: "folder", location: { machine, folder } },
			} as const;
			const by = { kind: "person", person: as.person } as const;
			return (await makeWorkspace(things, SessionWorkspace, { workspace, name: "Busy", by, input }, root)).workspace;
		}, ctx);
		await page.open("/?app=pi.coding.app");
		await browser.click(`[data-coding-row="${session}"]`);
		await browser.type("[data-main-foot] [data-message]", "Wait for it.");
		await browser.click("[data-main-foot] [data-composer-send]");
		const button = `document.querySelector('[data-transcript-user="own"] [data-edit-message]')`;
		await browser.wait(`${button}?.matches('[data-disabled]')`);
		assert.deepEqual(
			await browser.evaluate(
				`[${button}.ariaDisabled, ${button}.title, Number(getComputedStyle(${button}).opacity) < 0.65]`,
			),
			["true", "Wait for Pi to finish before editing a message.", true],
		);
		await browser.evaluate(`${button}.click()`);
		await writeFile(join(folder, "go"), "");
		await browser.wait(`${button} && !${button}.matches('[data-disabled]')`);
		assert.equal(await browser.evaluate("document.querySelectorAll('[data-message-editor]').length"), 0);
		// The worker would refuse a press that got through, and the page would say so.
		assert.equal(await browser.evaluate("document.querySelectorAll('[role=alert]').length"), 0);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await page.close(BACKGROUND_CONTEXT);
		await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
	}
});
