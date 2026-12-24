// Opt in with PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN. Real test server, browser, packaged renderer and faux model.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const spec = {
	items: [
		{
			type: "choices",
			prompt: "Where?",
			items: [{ label: "Paris" }, { label: "Rome" }],
			submit: "Choose",
			action: "place_id",
		},
	],
};
const answer = `\`\`\`dsh-ui\n${JSON.stringify(spec)}\n\`\`\``;
for (const viewport of [DESKTOP, PHONE])
	it(
		`an actual choice drafts a reply; only Send delivers the edit (${viewport.width}px)`,
		{ skip: BROWSER_SKIP, timeout: 60000 },
		async () => {
			let path = "";
			const page = await openPage(
				{
					plugins: [ROOT, TEST_MODEL_PROVIDER],
					viewport,
					leaveOut: process.platform === "win32" ? ["ssh"] : [],
					as: async (server, ctx) => {
						const by = await owner(server, ctx);
						const store = await thingsStore(server.host, ctx);
						const provider = await testModelProvider(
							server,
							{ workspace: store.pi, by, script: [answer, "Received the edit."] },
							ctx,
						);
						const model = { provider, model: ids.model("faux-1"), thinking: "off" };
						const session = await store.makeWorkspace(
							{
								kind: SessionWorkspace.name,
								workspace: store.pi,
								name: "Draft",
								input: { model },
								by: { kind: "person", person: by.person },
							},
							ctx,
						);
						path = `/w/${store.pi}/${session}?view=pi.transcript.session`;
						return by;
					},
				},
				context,
			);
			try {
				const b = page.browser;
				await page.open(path);
				await b.wait(`document.querySelector('[data-message]') !== null`);
				await b.type("[data-message]", "Ask me");
				await b.click("[data-composer-send]");
				await b.wait(`document.querySelector('[data-genui-choices] input') !== null`);
				await b.type("[data-message]", "Existing draft");
				await b.wait(`document.querySelector('[data-genui-dismiss="dismiss"]') !== null`);
				await b.click('[data-genui-dismiss="dismiss"]');
				await b.wait(`document.querySelector('[data-genui-dismiss="restore"]') !== null`);
				await b.reload();
				await b.wait(`document.querySelector('[data-genui-dismiss="restore"]') !== null`);
				await b.click('[data-genui-dismiss="restore"]');
				await b.wait(`document.querySelector('[data-genui-dismiss="dismiss"]') !== null`);
				assert.equal(await b.evaluate(`document.querySelector('[data-message]').textContent`), "Existing draft");
				await b.click("[data-genui-choices] label");
				const action = "[data-genui-choices] button";
				if (viewport.phone) {
					await b.wait(`document.querySelector('${action}')?.disabled === false`);
					const { x, y, width, height } = await b.box(action);
					await b.call("Input.dispatchTouchEvent", {
						type: "touchStart",
						touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
					});
					await b.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				} else await b.click(action);
				await b.wait(`document.querySelector('[data-message]')?.textContent.includes('Where? Paris')`);
				assert.match(
					await b.evaluate<string>(`document.querySelector('[data-message]').textContent`),
					/^Existing draft\s+Where\? Paris/,
				);
				assert.equal(await b.evaluate(`document.querySelectorAll('[data-transcript-answer]').length`), 1);
				await b.reload();
				await b.wait(`document.querySelector('[data-message]')?.textContent.includes('Where? Paris')`);
				await b.wait(`document.querySelector('[data-transcript-answer]') !== null`);
				assert.equal(await b.evaluate(`document.querySelectorAll('[data-transcript-user]').length`), 1);
				await b.type("[data-message]", "edited");
				await b.click("[data-composer-send]");
				await b.wait(`document.body.innerText.includes('Received the edit.')`);
				assert.equal(await b.evaluate(`document.querySelectorAll('[data-transcript-answer]').length`), 2);
				const inputs = await b.evaluate<string[]>(
					`Array.from(document.querySelectorAll('[data-transcript-user]'), row=>row.innerText)`,
				);
				assert.equal(inputs.length, 2);
				assert.match(inputs[1]!, /edited/);
				assert.doesNotMatch(inputs[1]!, /place_id|genui-action/);
				assert.deepEqual(b.errors, []);
				assert.deepEqual(page.server.errors, []);
			} finally {
				await page.close(context);
			}
		},
	);
