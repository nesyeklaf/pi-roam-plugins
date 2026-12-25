import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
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

it("forks from both authors without touching the original", { skip: BROWSER_SKIP }, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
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
	const folder = await mkdtemp(join(tmpdir(), "fork-"));
	try {
		const question = "How should we store saved searches?";
		const answer = "Start with a local list. Add sync when people need it across devices.";
		const { project, session } = await server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const workspace = await things.pi({}, root);
			const provider = await testModelProvider(server, { by: as, workspace, script: [answer] }, ctx);
			const by = { kind: "person", person: as.person } as const;
			const project = await makeWorkspace(
				things,
				Project,
				{ workspace, name: "Project", by, input: { folder } },
				root,
			);
			const session = await makeWorkspace(
				things,
				SessionWorkspace,
				{
					workspace: project.workspace,
					name: "My session",
					by,
					input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
				},
				root,
			);
			return { project: project.workspace, session: session.workspace };
		}, ctx);
		await page.open("/?app=pi.coding.app");
		const row = `[data-coding-row="${session}"]`;
		await browser.wait(`document.querySelector('[data-coding-fold="${project}"]')`);
		if (!(await browser.evaluate(`!!document.querySelector('${row}')`)))
			await browser.click(`[data-coding-fold="${project}"]`);
		await browser.click(row);
		await browser.type("[data-main-foot] [data-message]", question);
		await browser.click("[data-main-foot] [data-composer-send]");
		const transcript = 'document.querySelector("[data-transcript]")?.innerText';
		await browser.wait(`${transcript}?.includes('${answer}')`);
		const reply = "[data-transcript-answer-foot] [data-fork-entry]:not([data-disabled])";
		const prompt = '[data-transcript-user="own"] [data-fork-entry]:not([data-disabled])';
		await browser.wait(`document.querySelector('${reply}') && !!document.querySelector('${prompt}')`);
		// Match the native quote action, including the hover background and tooltip trigger.
		for (const selector of [reply, prompt]) {
			assert.ok(
				await browser.evaluate(`(() => {
				const quote = document.querySelector('[data-transcript-quote]');
				const fork = document.querySelector('${selector}');
				return fork.dataset.density === quote.dataset.density &&
					fork.offsetWidth === quote.offsetWidth && fork.offsetHeight === quote.offsetHeight &&
					fork.hasAttribute('data-base-ui-tooltip-trigger');
			})()`),
				selector,
			);
		}
		const bubble = await browser.box('[data-transcript-user="own"] > :first-child');
		const split = await browser.box(prompt);
		assert.ok(split.y >= bubble.y + bubble.height);
		assert.ok(Math.abs(split.x + split.width - bubble.x - bubble.width) < 1);
		await browser.click(reply);
		await browser.wait(
			`document.querySelector('[data-coding-row][aria-current="page"]')?.innerText.includes('Fork of My session')`,
		);
		await browser.wait(`${transcript}?.includes('${question}') && ${transcript}?.includes('${answer}')`);
		await browser.click(row);
		await browser.wait(
			`document.querySelector('${row}[aria-current="page"]') && !!document.querySelector('${prompt}')`,
		);
		await browser.click(prompt);
		await browser.wait(
			`document.querySelector('[data-coding-row][aria-current="page"]')?.innerText.includes('Fork of My session')`,
		);
		await browser.wait(`${transcript}?.includes('${question}') && !${transcript}?.includes('${answer}')`);
		assert.ok(await browser.evaluate(`!!document.querySelector('${row}')`));
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} catch (error) {
		console.log(await browser.evaluate("document.body.innerText"), browser.errors, server.errors);
		throw error;
	} finally {
		await page.close(BACKGROUND_CONTEXT);
		await rm(folder, { recursive: true, force: true });
	}
});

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
	const folder = await mkdtemp(join(tmpdir(), "fork-busy-"));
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
		const button = `document.querySelector('[data-transcript-user="own"] [data-fork-entry]')`;
		await browser.wait(`${button}?.matches('[data-disabled]')`);
		assert.deepEqual(
			await browser.evaluate(
				`[${button}.ariaDisabled, ${button}.getAttribute("aria-description"), Number(getComputedStyle(${button}).opacity) < 0.65]`,
			),
			["true", "Wait for Pi to finish before forking this session.", true],
		);
		await browser.evaluate(`${button}.click()`);
		await writeFile(join(folder, "go"), "");
		await browser.wait(`${button} && !${button}.matches('[data-disabled]')`);
		assert.equal(await browser.evaluate("document.querySelectorAll('[data-coding-row]').length"), 1);
		// The worker would refuse a press that got through, and the page would say so.
		assert.equal(await browser.evaluate("document.querySelectorAll('[role=alert]').length"), 0);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await page.close(BACKGROUND_CONTEXT);
		await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
	}
});
