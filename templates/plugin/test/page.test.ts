import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

it("loads __title__ without other community plugins", { skip: BROWSER_SKIP }, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
	const page = await openPage(
		{ leaveOut: ["ssh"], idleMs: 120_000, plugins: [`${import.meta.dirname}/..`], as: owner, viewport: DESKTOP },
		ctx,
	);
	try {
		await page.open("/?app=pi.coding.app");
		await page.browser.wait("document.querySelector('[data-coding-rail]')");
		// Add a user interaction and assert its result here.
		assert.deepEqual(page.browser.errors, []);
		assert.deepEqual(page.server.errors, []);
	} finally {
		await page.close(BACKGROUND_CONTEXT);
	}
});
