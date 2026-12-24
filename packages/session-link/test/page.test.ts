import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, Workspace, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

it(
	"copies only on explicit selection and opens the clicked session, not the current one",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async () => {
		const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
		const page = await openPage(
			{ leaveOut: ["ssh"], idleMs: 120_000, plugins: [`${import.meta.dirname}/..`], as: owner, viewport: DESKTOP },
			ctx,
		);
		const { server, as, browser } = page;
		const folder = await mkdtemp(join(tmpdir(), "session-link-"));
		try {
			const { a, b, project } = await server.host.root(async (root) => {
				const things = await root.get(Things, {});
				const workspace = await things.pi({}, root);
				const by = { kind: "person", person: as.person } as const;
				const project = await makeWorkspace(
					things,
					Project,
					{ workspace, name: "Atlas", by, input: { folder } },
					root,
				);
				const a = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace, name: "Release notes", by, input: { shared: false } },
					root,
				);
				const b = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: project.workspace, name: "Saved searches", by, input: { shared: false } },
					root,
				);
				return { a: a.workspace, b: b.workspace, project: project.workspace };
			}, ctx);
			const access = () =>
				server.host.root(async (root) => (await root.get(Workspace, { workspace: b })).info.value, ctx);
			const initial = await access();
			assert.ok(initial.present && initial.private);
			await page.open("/?app=pi.coding.app");
			const row = (id: string) => `[data-coding-row="${id}"]`;
			const active = (id: string) => `document.querySelector('${row(id)}[aria-current="page"]')`;
			const item = '[data-coding-action="roamkit.session-link.copy"]';
			const menu = "[data-coding-context-menu]";
			const composer = "[data-main-foot] [data-message]";
			await browser.click(row(a));
			await browser.wait(`${active(a)} && document.querySelector('${composer}')`);
			if (!(await browser.evaluate(`!!document.querySelector('${row(b)}')`)))
				await browser.click(`[data-coding-fold="${project}"]`);
			await browser.wait(`document.querySelector('${row(b)}')`);
			// Use an isolated clipboard to avoid touching the developer's desktop clipboard.
			await browser.evaluate(`(()=>{
   window.writes=[];
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{if(window.deny)throw new DOMException('Denied','NotAllowedError');window.writes.push(text)}}});
   history.replaceState(history.state,'',location.pathname+'?app=pi.coding.app&secret=never-copy#private');
  })()`);
			const activeUrl = await browser.evaluate<string>("location.href");
			async function rightClick(selector: string) {
				const box = await browser.box(selector);
				const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
				await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
				for (const type of ["mousePressed", "mouseReleased"])
					await browser.call("Input.dispatchMouseEvent", {
						type,
						...point,
						button: "right",
						buttons: type === "mousePressed" ? 2 : 0,
						clickCount: 1,
					});
				await browser.wait(`document.querySelector('${menu} [data-coding-action]')`);
			}
			await rightClick(row(project));
			assert.equal(await browser.evaluate(`!!document.querySelector('${item}')`), false);
			await browser.escape();
			await browser.wait(`!document.querySelector('${menu}')`);
			await rightClick(row(b));
			const action = `${menu} ${item}`;
			await browser.wait(`document.querySelector('${action}')`);
			assert.match(
				await browser.evaluate<string>(`document.querySelector('${action}').innerText`),
				/Copy session link|Session-Link kopieren/,
			);
			assert.deepEqual(await browser.evaluate("window.writes"), []);
			await browser.click(action);
			await browser.wait(
				`document.querySelector('[data-session-link-copied]') && !document.querySelector('${menu}')`,
			);
			const [copied] = await browser.evaluate<string[]>("window.writes");
			assert.equal(copied, `${new URL(activeUrl).origin}/at/w/${b}?app=pi.coding.app`);
			assert.equal(await browser.evaluate("location.href"), activeUrl);
			assert.equal(await browser.evaluate(`!!${active(a)}`), true);
			// Paste the captured link into the other session's draft. Do not send it to a model.
			await browser.click(composer);
			await browser.call("Input.insertText", { text: copied });
			await browser.wait(`document.querySelector('${composer}')?.textContent === window.writes[0]`);
			await browser.evaluate("window.deny=true");
			const more = `:has(> ${row(b)}) [data-coding-more]`;
			await browser.click(more);
			if (process.env.PI_ROAM_SCREENSHOTS === "1") {
				await browser.settled("[data-coding-menu]");
				const box = await browser.box(`[data-coding-menu] ${item}`);
				await browser.call("Input.dispatchMouseEvent", {
					type: "mouseMoved",
					x: box.x + box.width / 2,
					y: box.y + box.height / 2,
				});
				await browser.settled(`[data-coding-menu] ${item}`);
				const top = (await browser.box(row(a))).y - 16;
				const popup = await browser.box("[data-coding-menu]");
				const clip = {
					x: 0,
					y: top,
					width: popup.x + popup.width + 14,
					height: popup.y + popup.height - top + 24,
					scale: 2,
				};
				const { data } = (await browser.call("Page.captureScreenshot", { format: "png", clip })) as {
					data: string;
				};
				const assets = join(import.meta.dirname, "../assets");
				await mkdir(assets, { recursive: true });
				await writeFile(join(assets, "screenshot.png"), Buffer.from(data, "base64"));
			}
			await browser.click(`[data-coding-menu] ${item}`);
			const manual = "[data-session-link-manual] input";
			await browser.wait(`document.querySelector('${manual}')?.value===window.writes[0]`);
			await browser.click(manual);
			assert.equal(await browser.evaluate(`document.querySelector('${manual}').selectionEnd`), copied.length);
			await browser.click("[data-session-link-manual] button");
			assert.deepEqual(await browser.evaluate("window.writes"), [copied]);
			assert.equal(await browser.evaluate("location.href"), activeUrl);
			assert.deepEqual(await access(), initial);
			await browser.open(copied);
			await browser.wait(`${active(b)} && location.pathname.endsWith('/${b}')`);
			assert.deepEqual(await access(), initial);
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} finally {
			await page.close(BACKGROUND_CONTEXT);
			await rm(folder, { recursive: true, force: true });
		}
	},
);
