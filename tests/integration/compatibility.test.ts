import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type FolderPath, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { repository } from "../../packages/branches/test/repository.ts";

it("edits a prompt, forks its revision and copies the original session link", { skip: BROWSER_SKIP }, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
	const packages = `${import.meta.dirname}/../../packages`;
	const page = await openPage(
		{
			leaveOut: ["ssh"],
			idleMs: 120_000,
			plugins: [
				`${packages}/edit-message`,
				`${packages}/fork`,
				`${packages}/session-link`,
				`${packages}/model-picker`,
				`${packages}/branches`,
				`${packages}/workbench`,
				TEST_MODEL_PROVIDER,
			],
			as: owner,
			viewport: DESKTOP,
		},
		ctx,
	);
	const { browser, server, as } = page;
	try {
		const original = await server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const workspace = await things.pi({}, root);
			const provider = await testModelProvider(server, { by: as, workspace, script: ["Search results"] }, ctx);
			const session = await makeWorkspace(
				things,
				SessionWorkspace,
				{
					workspace,
					name: "Search",
					by: { kind: "person", person: as.person },
					input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
				},
				root,
			);
			return session.workspace;
		}, ctx);
		await page.open("/?app=pi.coding.app");
		const row = `[data-coding-row="${original}"]`;
		await browser.click(row);
		await browser.type("[data-main-foot] [data-message]", "Find matches");
		await browser.click("[data-main-foot] [data-composer-send]");

		// Both plugins add controls to the same committed prompt, including after a branch change.
		const prompt =
			'[data-transcript-user="own"]:has([data-edit-message]:not([data-disabled])):has([data-fork-entry]:not([data-disabled]))';
		const transcript = 'document.querySelector("[data-transcript]")';
		await browser.wait(`${transcript}?.innerText.includes('Search results') && document.querySelector('${prompt}')`);
		async function checkActions() {
			await browser.settled(prompt);
			const bubble = await browser.box(`${prompt} > :first-child`);
			const fork = await browser.box(`${prompt} [data-fork-entry]`);
			const edit = await browser.box(`${prompt} [data-edit-message]`);
			assert.ok(fork.y >= bubble.y + bubble.height && fork.y < bubble.y + bubble.height + 10);
			assert.equal(fork.y, edit.y);
			assert.equal(fork.height, edit.height);
			const gap = edit.x - fork.x - fork.width;
			assert.ok(gap >= 0 && gap <= 10, `Unexpected gap: ${gap}`);
			assert.ok(Math.abs(edit.x + edit.width - bubble.x - bubble.width) < 1);
		}
		await checkActions();
		await browser.size(PHONE);
		await checkActions();
		await browser.size(DESKTOP);
		await checkActions();
		await browser.click(`${prompt} [data-edit-message]`);
		const editor = 'document.querySelector("[data-message-editor] [data-message]")';
		await browser.wait(`${editor}?.textContent === 'Find matches' && document.activeElement === ${editor}`);
		await browser.call("Input.insertText", { text: " by title" });
		await browser.click("[data-message-editor] [data-composer-send]");
		await browser.wait(
			`!${editor} && ${transcript}?.dataset.transcript !== '${ROOT_MAIN}' && document.querySelector('${prompt}')?.innerText.includes('Find matches by title')`,
		);
		await checkActions();
		await browser.click(`${prompt} [data-fork-entry]`);
		const active = "document.querySelector('[data-coding-row][aria-current=page]')";
		await browser.wait(
			`${active}?.innerText.includes('Fork of Search') && ${transcript}?.dataset.transcript === '${ROOT_MAIN}' && document.querySelector('${prompt}')`,
		);
		const fork = await browser.evaluate<string>(`${active}.dataset.codingRow`);
		assert.notEqual(fork, original);
		const history = await browser.evaluate<string>(`${transcript}.innerText`);
		assert.match(history, /Find matches by title/);
		assert.doesNotMatch(history, /Search results/);

		// Keep the real clipboard untouched, even when running against desktop Chrome.
		await browser.evaluate(`void Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: async text => { window.copied = text; } }
		})`);
		await browser.click(`:has(> ${row}) [data-coding-more]`);
		await browser.click('[data-coding-menu] [data-coding-action="roamkit.session-link.copy"]');
		await browser.wait("window.copied");
		assert.equal(await browser.evaluate("window.copied"), `${page.origin}/at/w/${original}?app=pi.coding.app`);
		assert.equal(await browser.evaluate(`${active}.dataset.codingRow`), fork);
		// The row's menu gives the focus back as it closes, which would close a picker opened before that.
		await browser.wait("!document.querySelector('[data-coding-menu]')");
		await browser.click("[data-main-foot] [data-providers-model-trigger]");
		await browser.wait("document.querySelector('[data-model-picker] [data-model=faux-1]')");
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await page.close(BACKGROUND_CONTEXT);
	}
});

it(
	"chooses a model and a worktree side by side, on the start screen and in the session",
	{
		skip: BROWSER_SKIP,
	},
	async () => {
		const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
		const packages = `${import.meta.dirname}/../../packages`;
		const repo = repository();
		const page = await openPage(
			{
				leaveOut: ["ssh"],
				idleMs: 120_000,
				plugins: [`${packages}/model-picker`, `${packages}/branches`, TEST_MODEL_PROVIDER],
				as: owner,
				viewport: DESKTOP,
			},
			ctx,
		);
		const { browser, server, as } = page;
		try {
			const project = await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				const workspace = await things.pi({}, root);
				await testModelProvider(server, { by: as, workspace, script: ["Ready."] }, ctx);
				const by = { kind: "person", person: as.person } as const;
				const input = { folder: repo.at("app") as FolderPath };
				return (await makeWorkspace(things, Project, { workspace, name: "App", by, input }, root)).workspace;
			}, ctx);
			await page.open("/?app=pi.coding.app");
			await browser.click(`[data-coding-row="${project}"]`);

			async function bothWork(at: string, branch: string) {
				const chip = `${at} [data-branches][data-branch="${branch}"]`;
				const model = `${at} [data-providers-model-trigger]`;
				await browser.wait(`document.querySelector('${chip}') && document.querySelector('${model}')`);
				await browser.settled(chip);
				const left = await browser.box(chip);
				const right = await browser.box(model);
				const gap = right.x - left.x - left.width;
				assert.ok(gap >= 0 && gap <= 24, `Unexpected gap: ${gap}`);
				await browser.click(model);
				await browser.wait("document.querySelector('[data-model-picker]')");
				await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
				await browser.wait("!document.querySelector('[data-model-picker]')");
			}
			const start = "[data-coding-start-composer]";
			await bothWork(start, "main");
			await browser.click(`${start} [data-branches]`);
			const panel = "[data-branches-panel]";
			await browser.settled(`${panel} [data-where=worktree]`);
			await browser.click(`${panel} [data-where=worktree]`);
			await browser.type(`${panel} [data-branches-search]`, "side");
			await browser.settled(`${panel} [data-branches-create]`);
			await browser.click(`${panel} [data-branches-create]`);
			await browser.wait(`document.querySelector('${start} [data-branches][data-state=chosen]')`);
			await browser.type(`${start} [data-message]`, "Go");
			await browser.click(`${start} [data-composer-send]`);
			await browser.wait("document.querySelector('[data-transcript]')?.innerText.includes('Ready.')");
			await bothWork("[data-main-foot]", "side");
			await browser.size(PHONE);
			await bothWork("[data-main-foot]", "side");
			assert.ok(await browser.evaluate("!document.querySelector('[data-composer-more]')"));
			assert.equal(repo.git("app-side", "branch", "--show-current"), "side");
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} finally {
			await page.close(BACKGROUND_CONTEXT);
			repo.remove();
		}
	},
);
