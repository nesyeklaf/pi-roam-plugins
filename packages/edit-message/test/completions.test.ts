import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

it(
	"picks native slash templates and mentions in the edit composer without replacing the draft",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async () => {
		const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
		// Keep the worker alive between input events. Roam tests otherwise stop it after 300 ms.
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
		const folder = await mkdtemp(join(server.home, "native-editor-"));
		try {
			// Give both watched template roots a real directory in the isolated test home.
			await mkdir(join(server.home, ".config", "pi", "prompts"), { recursive: true });
			await mkdir(join(folder, ".pi", "prompts"), { recursive: true });
			await writeFile(join(folder, ".pi", "prompts", "revise-example.md"), "Review $ARGUMENTS");
			const { project, session } = await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				const workspace = await things.pi({}, root);
				const provider = await testModelProvider(server, { by: as, workspace, script: ["Original answer"] }, ctx);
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
			const question = "Draft a release note for the new search filters.";
			await browser.type("[data-main-foot] [data-message]", question);
			await browser.click("[data-main-foot] [data-composer-send]");
			const transcript = 'document.querySelector("[data-transcript]")?.innerText';
			await browser.wait(`${transcript}?.includes('Original answer')`);
			const draft = "[data-main-foot] [data-message]";
			const editing = "[data-main-foot] [data-message-editor] [data-message]";
			const field = `document.querySelector('${editing}')`;
			const choice = `document.querySelector('[data-suggestion="revise-example"]')`;
			async function expectTemplate(input: string) {
				const start = Date.now();
				while (!(await browser.evaluate(`!!${choice}`))) {
					if (Date.now() - start > 10000) {
						const details = await browser.evaluate(
							`(() => {const a=[];for(let el=${input};el;el=el.parentElement){let s=getComputedStyle(el);a.push([el.tagName,el.className,el.getClientRects().length,s.visibility,s.contentVisibility,s.display,el.offsetHeight]);}return [document.activeElement?.tagName,a];})()`,
						);
						assert.fail("Missing template for " + input + ": " + JSON.stringify(details));
					}
					await new Promise((resolve) => setTimeout(resolve, 100));
				}
			}
			// Establish that this test project supplies the same template to the ordinary composer.
			await browser.type(draft, "/");
			await expectTemplate(`document.querySelector('${draft}')`);
			await browser.escape();
			await browser.wait(`!document.querySelector('[data-suggestions]')`);
			await browser.evaluate(`window.getSelection().selectAllChildren(document.querySelector('${draft}'))`);
			await browser.call("Input.insertText", { text: "Unsent draft" });
			await browser.wait(`document.querySelector('${draft}').textContent==='Unsent draft'`);
			await browser.click("[data-edit-message]");
			await browser.wait(`${field}?.textContent === '${question}' && document.activeElement===${field}`);
			if (process.env.PI_ROAM_SCREENSHOTS === "1") {
				await browser.call("Input.insertText", { text: " Include a short example." });
				await browser.settled("[data-message-editor]");
				const box = await browser.box("[data-message-editor]");
				const clip = { x: box.x - 42, y: box.y - 6, width: box.width + 84, height: box.height + 16, scale: 2 };
				const { data } = (await browser.call("Page.captureScreenshot", { format: "png", clip })) as {
					data: string;
				};
				const assets = join(import.meta.dirname, "../assets");
				await mkdir(assets, { recursive: true });
				await writeFile(join(assets, "screenshot.png"), Buffer.from(data, "base64"));
			}
			assert.equal(
				await browser.evaluate(
					`Array.from(document.querySelectorAll('${draft}')).filter(el=>el.getClientRects().length).length`,
				),
				1,
			);
			// Target the contenteditable directly: platform Select All shortcuts can select
			// the entire page during the transition from the ordinary composer.
			await browser.settled(editing);
			await browser.evaluate(
				`(() => { const editor=${field}; editor.focus(); window.getSelection().selectAllChildren(editor); })()`,
			);
			await browser.call("Input.insertText", { text: "/" });
			assert.equal(await browser.evaluate(`${field}.textContent`), "/");
			await expectTemplate(field);
			await browser.call("Input.insertText", { text: "revise-ex" });
			await browser.wait(`${field}?.textContent === '/revise-ex' && ${choice}`);
			await browser.enter();
			await browser.wait(`${field}?.textContent.startsWith('/revise-example')`);
			await browser.call("Input.insertText", { text: " @pi" });
			await browser.wait(`document.querySelector('[data-suggestion="pi"]')`);
			await browser.escape();
			await browser.wait(`!document.querySelector('[data-suggestions]')`);
			assert.equal(await browser.evaluate(`!!${field}`), true);
			await browser.call("Input.insertText", { text: " more @pi" });
			await browser.wait(`document.querySelector('[data-suggestion="pi"]')`);
			await browser.click('[data-suggestion="pi"]');
			await browser.wait(`${field}?.querySelector('[data-chip-kind="mention"]')`);
			await browser.escape();
			await browser.wait(`!${field} && document.querySelector('${draft}')?.textContent==='Unsent draft'`);
			assert.match(await browser.evaluate<string>(transcript), /Original answer/);
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} catch (error) {
			console.log(await browser.evaluate("document.body.innerText"), browser.errors, server.errors);
			throw error;
		} finally {
			await page.close(BACKGROUND_CONTEXT);
			await rm(folder, { recursive: true, force: true });
		}
	},
);
