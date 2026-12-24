import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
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
		const reply = "[data-transcript-answer-foot] [data-fork-entry]";
		const prompt = '[data-transcript-user="own"] [data-fork-entry]';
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
		if (process.env.PI_ROAM_SCREENSHOTS === "1") {
			// Hover the prompt so the native tooltip does not cover the reply.
			await browser.settled("[data-transcript-answer-foot]");
			const box = await browser.box(prompt);
			await browser.call("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: box.x + box.width / 2,
				y: box.y + box.height / 2,
			});
			await browser.wait(`(() => {
				const trigger = document.querySelector('${prompt}[data-popup-open]');
				const tooltip = document.querySelector('[data-base-ui-portal] [data-side][data-open]');
				return trigger && tooltip && tooltip.innerText === trigger.ariaLabel &&
                    !tooltip.closest("[data-starting-style]") && !tooltip.querySelector("[data-starting-style]") &&
                    getComputedStyle(tooltip).opacity === "1" &&
					!tooltip.getAnimations({subtree: true}).some(a => a.playState === 'running');
			})()`);
			await browser.evaluate(
				`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
			);
			const user = await browser.box('[data-transcript-user="own"]');
			const foot = await browser.box("[data-transcript-answer-foot]");
			const clip = {
				x: user.x - 68,
				y: user.y - 60,
				width: user.width + 136,
				height: foot.y + foot.height - user.y + 88,
				scale: 2,
			};
			const { data } = (await browser.call("Page.captureScreenshot", { format: "png", clip })) as { data: string };
			const assets = join(import.meta.dirname, "../assets");
			await mkdir(assets, { recursive: true });
			await writeFile(join(assets, "screenshot.png"), Buffer.from(data, "base64"));
		}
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
