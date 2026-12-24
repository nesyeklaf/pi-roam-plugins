import { writeFileSync } from "node:fs";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT, sessionOf, uuidv7, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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

const PANEL = "[data-model-picker]";

for (const [name, viewport] of [
	["desktop", { ...DESKTOP, width: 1440, height: 900 }],
	["phone", PHONE],
] as const)
	it(`picks a model, level and permission on ${name}`, { skip: BROWSER_SKIP, timeout: 80_000 }, async () => {
		const ctx = withAbortSignal(AbortSignal.timeout(75_000), BACKGROUND_CONTEXT);
		const page = await openPage(
			{
				leaveOut: ["ssh"],
				plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER],
				as: owner,
				viewport,
				colorScheme: name === "desktop" ? "dark" : "light",
			},
			ctx,
		);
		const { server, browser, as: by } = page;
		const shot = async (label: string) => {
			if (!process.env.SHOTS) return;
			await delay(700);
			const { data } = (await browser.call("Page.captureScreenshot", { format: "png" })) as { data: string };
			writeFileSync(`${process.env.SHOTS}/new-${name}-${label}.png`, Buffer.from(data, "base64"));
		};
		try {
			const workspace = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
			const provider = await testModelProvider(server, { by, workspace, script: ["Done."] }, ctx);
			const session = await server.host.root(async (root) => {
				const made = await makeWorkspace(
					await root.get(Things, {}),
					SessionWorkspace,
					{
						workspace,
						name: "Login redesign",
						by: { kind: "person", person: by.person },
						input: { model: { provider, model: ids.model("faux-thinking"), thinking: "high" } },
					},
					root,
				);
				const id = sessionOf(made.workspace);
				await (await root.get(SessionControl, { session: id })).send(
					{
						text: "Make the login button match the design.",
						requestId: uuidv7(),
						author: { kind: "person", person: by.person, name: by.name },
					},
					root,
				);
				return id;
			}, ctx);

			await page.open("/?app=pi.coding.app");
			if (name === "phone") await browser.click('button[aria-label="Open the sidebar"], header button, button');
			await browser.wait(`document.querySelector('[data-coding-row="${session}"]')`);
			await browser.click(`[data-coding-row="${session}"]`);
			await browser.wait(`document.querySelector('[data-providers-model-trigger] [data-icon="full"]')`);
			await browser.click("[data-providers-model-trigger]");
			await browser.wait(`document.querySelector('${PANEL} [data-meter]')`);
			await shot("open");

			await browser.click(`${PANEL} [data-kind="ultra"]`);
			await browser.wait(`document.querySelector('${PANEL} [data-kind="ultra"]').ariaChecked === "true"`);
			await browser.wait(`document.querySelector('${PANEL} [data-meter]').ariaValueText === "Max"`);
			await delay(1400);
			await shot("ultra");

			// Lowering the level ends Ultra, which only exists at Max.
			await browser.evaluate(`document.querySelector('${PANEL} [data-meter]').focus()`);
			await browser.evaluate(
				`document.querySelector('${PANEL} [data-meter]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }))`,
			);
			await browser.wait(`document.querySelector('${PANEL} [data-kind="ultra"]').ariaChecked === "false"`);

			await browser.click(`${PANEL} [data-permission] button:first-child`);
			await browser.wait(`document.querySelector('${PANEL} [data-permission="ask"]')`);
			await shot("ask");

			await browser.reload();
			await browser.wait(`document.querySelector('[data-providers-model-trigger] [data-icon="ask"]')`);
		} finally {
			await page.close(BACKGROUND_CONTEXT);
		}
	});
