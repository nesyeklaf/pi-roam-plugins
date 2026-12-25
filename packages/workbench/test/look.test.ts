import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type Context, sessionOf, uuidv7, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const WORKBENCH = resolve(import.meta.dirname, "..");
const DARK = {
	window: "rgb(29, 30, 34)",
	pane: "rgb(23, 24, 27)",
	card: "rgb(38, 39, 44)",
	text: "rgb(236, 237, 239)",
};
const LIGHT = { window: "rgb(233, 234, 238)", pane: "rgb(251, 251, 252)" };
const options = { skip: BROWSER_SKIP, timeout: 85_000 };

/** A page on a session with one prompt and its answer. */
async function workbench(plugins: readonly string[], ctx: Context, phone = false) {
	const page = await openPage(
		{
			leaveOut: ["ssh"],
			idleMs: 120_000,
			plugins: [...plugins, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: phone ? { width: 390, height: 844, phone } : { width: 1440, height: 900, phone },
			colorScheme: "dark",
		},
		ctx,
	);
	const { server, as: by } = page;
	const workspace = await server.host.root(async (r) => (await r.get(Things, {})).pi({}, r), ctx);
	const provider = await testModelProvider(server, { by, workspace, script: ["Done. `npm test` passes."] }, ctx);
	const session = await server.host.root(async (root) => {
		const made = await makeWorkspace(
			await root.get(Things, {}),
			SessionWorkspace,
			{
				workspace,
				name: "Login redesign",
				by: { kind: "person", person: by.person },
				input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			},
			root,
		);
		const author = { kind: "person", person: by.person, name: by.name } as const;
		const control = await root.get(SessionControl, { session: sessionOf(made.workspace) });
		await control.send({ text: "Match the design.", requestId: uuidv7(), author }, root);
		return made.workspace;
	}, ctx);
	const show = async () => {
		await page.open(`/at/w/${session}?from=pi.coding.app`);
		await page.browser.wait("document.querySelector('[data-transcript-answer-foot] button')");
	};
	return { ...page, show };
}

/** What the page draws, as computed styles; a part that isn't there reads `null`. */
const LOOK = `(() => {
	const root = getComputedStyle(document.documentElement);
	const of = (selector, ...names) => {
		const element = document.querySelector(selector);
		return element && Object.fromEntries(names.map((name) => [name, getComputedStyle(element)[name]]));
	};
	return {
		tokens: Object.fromEntries([...root].filter((name) => name.startsWith("--semantic-")).map((name) => [name, root.getPropertyValue(name)])),
		window: of("[data-frame]", "backgroundColor", "color"),
		sidebar: of("[data-coding-sidebar]", "backgroundColor", "borderInlineEndColor"),
		tabs: of("[data-pane-tabs]", "backgroundColor"),
		pane: of("[data-pane-body]", "backgroundColor", "borderRadius", "margin"),
		card: of("[data-composer-field]", "backgroundColor", "color", "fontFamily", "fontSize"),
		control: of("[data-coding-new]", "borderRadius", "fontFamily", "fontSize"),
		answer: of("[data-transcript-markdown] p", "fontFamily", "fontSize", "color"),
		code: of("[data-transcript-markdown] code", "fontFamily"),
	};
})()`;
type Look = Record<
	"window" | "sidebar" | "tabs" | "pane" | "card" | "control" | "answer" | "code",
	Record<string, string> | null
> & {
	tokens: Record<string, string>;
};

it("draws the design's values, from this server alone", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, server, origin, show, close } = await workbench([WORKBENCH], ctx);
	try {
		// Every frame of a load is read, the first included: none may show the look the page had before.
		await browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `window.canvases = new Set(); (function frame() {
				const root = document.documentElement;
				if (root) canvases.add(getComputedStyle(root).getPropertyValue("--semantic-color-background-canvas"));
				requestAnimationFrame(frame);
			})()`,
		});
		await show();
		await browser.reload();
		await browser.wait("document.querySelector('[data-transcript-answer-foot] button')");
		assert.deepEqual(await browser.evaluate("[...canvases].filter(Boolean)"), ["#1d1e22"]);

		const look = (await browser.evaluate(LOOK)) as Look;
		assert.deepEqual(look.window, { backgroundColor: DARK.window, color: DARK.text });
		assert.equal(look.sidebar?.backgroundColor, DARK.window);
		assert.equal(look.tabs?.backgroundColor, DARK.window);
		assert.deepEqual(look.pane, { backgroundColor: DARK.pane, borderRadius: "12px", margin: "0px 4px 8px" });
		assert.equal(look.control?.borderRadius, "8px");
		assert.equal(look.control?.fontSize, "13px");
		assert.equal(look.answer?.fontSize, "15px");
		assert.match(look.control?.fontFamily ?? "", /^"IBM Plex Sans"/);
		assert.match(look.answer?.fontFamily ?? "", /^"IBM Plex Sans"/);
		assert.match(look.code?.fontFamily ?? "", /^"IBM Plex Mono"/);
		const card = `(() => { for (let e = document.querySelector("[data-composer-field]"); e; e = e.parentElement) {
			const { backgroundColor, borderRadius } = getComputedStyle(e);
			if (backgroundColor !== "rgba(0, 0, 0, 0)") return { backgroundColor, borderRadius };
		} })()`;
		assert.deepEqual(await browser.evaluate(card), { backgroundColor: DARK.card, borderRadius: "8px" });

		await browser.wait(`["IBM Plex Sans", "IBM Plex Mono"].every((family) =>
			[...document.fonts].some((font) => font.family.includes(family) && font.status === "loaded"))`);
		const hosts = await browser.evaluate(
			"[...new Set(performance.getEntriesByType('resource').map(({ name }) => new URL(name).origin))]",
		);
		assert.deepEqual(hosts, [origin]);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await close(BACKGROUND_CONTEXT);
	}
});

it("follows light, dark and system, and lets Themes win", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, show, close } = await workbench([WORKBENCH], ctx);
	const drawn = async () => {
		const { window, pane, tabs } = (await browser.evaluate(LOOK)) as Look;
		return { window: window?.backgroundColor, pane: pane?.backgroundColor, gap: tabs?.backgroundColor };
	};
	const root = (script: string) => browser.evaluate(`(() => { const root = document.documentElement; ${script} })()`);
	const dark = { window: DARK.window, pane: DARK.pane, gap: DARK.window };
	const light = { window: LIGHT.window, pane: LIGHT.pane, gap: LIGHT.window };
	try {
		await show();
		assert.deepEqual(await drawn(), dark);
		await browser.colorScheme("light");
		assert.deepEqual(await drawn(), light);
		await root(`root.dataset.colorScheme = "dark"`);
		assert.deepEqual(await drawn(), dark);
		await browser.colorScheme("dark");
		await root(`root.dataset.colorScheme = "light"`);
		assert.deepEqual(await drawn(), light);
		await root("delete root.dataset.colorScheme");

		// What the Themes plugin does to the page for a palette, then for an accent tint of its Default palette.
		await root(`root.dataset.piTheme = "nord";
			root.style.setProperty("--semantic-color-background-canvas", "#2e3440");
			root.style.setProperty("--semantic-color-background-surface", "#3b4252");`);
		assert.deepEqual(await drawn(), { window: "rgb(46, 52, 64)", pane: "rgb(46, 52, 64)", gap: "rgb(59, 66, 82)" });
		await root(`root.removeAttribute("style"); delete root.dataset.piTheme; root.dataset.piTint = "#469b6e";
			root.style.setProperty("--semantic-color-text-information", "#469b6e");
			root.style.setProperty("--semantic-color-background-fill-primary", "#469b6e");`);
		assert.deepEqual(await drawn(), dark);
		assert.equal(
			await browser.evaluate("getComputedStyle(document.querySelector('[data-account]')).color"),
			"rgb(70, 155, 110)",
		);
		assert.deepEqual(browser.errors, []);
	} finally {
		await close(BACKGROUND_CONTEXT);
	}
});

it("fits a phone", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, show, close } = await workbench([WORKBENCH], ctx, true);
	try {
		await show();
		const pane = "getComputedStyle(document.querySelector('[data-coding-strip-body]')).backgroundColor";
		assert.equal(await browser.evaluate(pane), DARK.pane);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth"), 390);
		// iOS zooms into a field with smaller text.
		const field = "Number.parseFloat(getComputedStyle(document.querySelector('[data-composer-field]')).fontSize)";
		assert.ok(((await browser.evaluate(field)) as number) >= 16);
		assert.deepEqual(browser.errors, []);
	} finally {
		await close(BACKGROUND_CONTEXT);
	}
});

it("leaves no trace once it is off", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, server, show, close } = await workbench([], ctx);
	const folder = join(server.userRoot, "workbench");
	const look = async () => {
		await show();
		return (await browser.evaluate(LOOK)) as Look;
	};
	try {
		const before = await look();
		cpSync(WORKBENCH, folder, {
			recursive: true,
			filter: (path) => !/[\\/](node_modules|test|assets)$/.test(path.slice(WORKBENCH.length)),
		});
		await server.apply(ctx);
		const on = await look();
		assert.equal(on.window?.backgroundColor, DARK.window);
		assert.notDeepEqual(on, before);
		rmSync(folder, { recursive: true });
		await server.apply(ctx);
		assert.deepEqual(await look(), before);
	} finally {
		await close(BACKGROUND_CONTEXT);
	}
});
