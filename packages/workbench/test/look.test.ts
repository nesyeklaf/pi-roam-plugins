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
	const provider = await testModelProvider(
		server,
		{ by, workspace, script: ["## Result\n\nDone. `npm test` passes."] },
		ctx,
	);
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
		scheme: root.colorScheme,
		tokens: Object.fromEntries([...root].filter((name) => name.startsWith("--semantic-")).map((name) => [name, root.getPropertyValue(name)])),
		window: of("[data-frame]", "backgroundColor", "color"),
		sidebar: of("[data-coding-sidebar]", "backgroundColor", "borderInlineEndColor"),
		tabs: of("[data-pane-tabs]", "backgroundColor"),
		pane: of("[data-pane-body]", "backgroundColor", "borderRadius", "margin"),
		card: of("[data-composer-field]", "backgroundColor", "borderRadius", "fontFamily", "fontSize"),
		control: of("[data-coding-new]", "borderRadius", "fontFamily", "fontSize"),
		answer: of("[data-transcript-markdown] p", "fontFamily", "fontSize", "color"),
		code: of("[data-transcript-markdown] code", "fontFamily"),
	};
})()`;
type Look = Record<
	"window" | "sidebar" | "tabs" | "pane" | "card" | "control" | "answer" | "code",
	Record<string, string> | null
> & {
	scheme: string;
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
		assert.equal(look.card?.backgroundColor, DARK.card);
		assert.equal(look.card?.borderRadius, "12px");
		const draft = "getComputedStyle(document.querySelector('[data-main-foot] [data-message]')).fontSize";
		assert.equal(await browser.evaluate(draft), "15px");

		const style = (selector: string, pseudo: string, ...names: string[]) =>
			browser.evaluate(`(() => {
				const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}), ${JSON.stringify(pseudo)});
				return ${JSON.stringify(names)}.map((name) => style[name]);
			})()`);
		assert.deepEqual(
			await style(
				"[data-transcript-user] > :first-child",
				"",
				"backgroundColor",
				"borderRadius",
				"fontSize",
				"color",
			),
			[DARK.card, "12px", "15px", DARK.text],
		);
		assert.equal(look.answer?.color, "rgb(196, 198, 204)");
		assert.deepEqual(await style("[data-transcript-markdown] :is(h1, h2, h3, h4, h5, h6)", "", "color"), [DARK.text]);
		assert.deepEqual(await style("[data-pane-tab][data-active]", "::before", "backgroundColor"), [DARK.pane]);
		assert.deepEqual(await style("[data-pane-tab][data-active] [role=tab]", "", "fontWeight"), ["600"]);
		assert.deepEqual(await style('[data-coding-row][aria-current="page"]', "", "fontWeight"), ["600"]);
		const row = `(() => {
			for (let e = document.querySelector('[data-coding-row][aria-current="page"]'); e; e = e.parentElement)
				for (const pseudo of [null, "::before"]) {
					const { backgroundColor } = getComputedStyle(e, pseudo);
					if (!/, 0\\)$|\\/ 0\\)$/.test(backgroundColor)) return backgroundColor;
				}
		})()`;
		assert.equal(await browser.evaluate(row), "rgb(42, 43, 49)");
		const send = "[data-main-foot] [data-composer-send]";
		assert.deepEqual(await style(send, "", "backgroundColor", "opacity"), ["rgb(48, 49, 55)", "1"]);
		// The box turns the tile's grey under the pointer, so the tile has to change with it.
		const field = await browser.box("[data-main-foot] [data-composer-field]");
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: field.x + 40, y: field.y + 20 });
		await browser.wait(`getComputedStyle(document.querySelector("${send}")).backgroundColor === "rgb(58, 60, 67)"`);
		const [box] = (await style("[data-main-foot] [data-composer-field]", "", "backgroundColor")) as string[];
		assert.notEqual(box, "rgb(58, 60, 67)");
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 720, y: 5 });

		// Parts this answer doesn't have, and Stop, which only a working agent shows.
		const parts = await browser.evaluate(`(() => {
			const color = (element) => getComputedStyle(element).color;
			const prose = document.querySelector("[data-transcript-markdown] p").parentElement;
			const made = prose.appendChild(document.createElement("div"));
			made.innerHTML = '<strong>a</strong><a><strong>b</strong></a><table><th>c</th></table>';
			// The page's policy drops a style attribute in markup.
			made.querySelector("a").style.color = "rgb(1, 2, 3)";
			const stop = document.body.appendChild(document.createElement("button"));
			stop.dataset.composerStop = "";
			const [strong, linked] = made.querySelectorAll("strong");
			const colors = {
				strong: color(strong),
				linked: color(linked),
				head: color(made.querySelector("th")),
				stop: [getComputedStyle(stop).backgroundColor, color(stop)],
			};
			made.remove();
			stop.remove();
			return colors;
		})()`);
		assert.deepEqual(parts, {
			strong: DARK.text,
			linked: "rgb(1, 2, 3)",
			head: DARK.text,
			stop: [DARK.text, DARK.pane],
		});
		await browser.type("[data-main-foot] [data-message]", "Next");
		await browser.wait(`!document.querySelector("${send}").disabled`);
		assert.deepEqual(await style(send, "", "backgroundColor", "color"), [DARK.text, DARK.pane]);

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

/** Draws one of the host's parts by the class its stylesheet gives it: a part this page doesn't show by itself. */
const part = (rule: RegExp, attributes: Record<string, string>, pseudo: string, names: readonly string[]) => `(() => {
	const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
	const flat = (rule) => [rule.selectorText ?? "", ...[...(rule.cssRules ?? [])].flatMap(flat)];
	const found = rules.flatMap(flat).map((selector) => selector.match(${rule})).find(Boolean);
	if (!found) return null;
	const element = document.createElement("span");
	element.className = found[1];
	for (const [name, value] of Object.entries(${JSON.stringify(attributes)})) element.setAttribute(name, value);
	document.body.append(element);
	const style = getComputedStyle(element, ${JSON.stringify(pseudo)});
	const drawn = Object.fromEntries(${JSON.stringify(names)}.map((name) => [name, style[name]]));
	element.remove();
	return drawn;
})()`;

it("draws the working ring and a square checkbox in every theme", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, show, close } = await workbench([WORKBENCH], ctx);
	const mark = { "data-working": "", "aria-hidden": "true" };
	const ring = part(/\.([\w-]*mark)\[data-working\]/, mark, "", [
		"backgroundImage",
		"borderRadius",
		"borderRightColor",
	]);
	const box = part(/\.(checkbox-module_root[\w-]*)/, { role: "checkbox" }, "::before", ["borderRadius"]);
	try {
		await show();
		for (const system of ["dark", "light"] as const)
			for (const choice of ["system", "dark", "light"]) {
				await browser.colorScheme(system);
				const set = choice === "system" ? "delete root.colorScheme" : `root.colorScheme = "${choice}"`;
				await browser.evaluate(`(() => { const root = document.documentElement.dataset; ${set}; })()`);
				assert.deepEqual(
					await browser.evaluate(ring),
					{
						backgroundImage: "none",
						borderRadius: "50%",
						borderRightColor: "rgb(57, 197, 176)",
					},
					`${choice} on a ${system} device`,
				);
			}
		assert.deepEqual(await browser.evaluate(box), { borderRadius: "4px" });
	} finally {
		await close(BACKGROUND_CONTEXT);
	}
});

it("keeps selected parts readable, and tabs edged for more contrast", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, show, close } = await workbench([WORKBENCH], ctx);
	const edge = `getComputedStyle(document.querySelector("[data-pane-tab][data-active]"), "::before").borderTopWidth`;
	try {
		await show();
		const greys = await browser.evaluate(`(() => {
			const read = (element) => getComputedStyle(element).getPropertyValue("--semantic-color-text-secondary");
			const made = document.body.appendChild(document.createElement("div"));
			made.innerHTML = '<p data-current></p><section><button data-coding-inbox-row aria-current="true"></button></section>';
			const greys = {
				prompt: read(document.querySelector("[data-transcript-user]")),
				current: read(made.querySelector("p")),
				inbox: read(made.querySelector("section")),
				plain: read(made),
			};
			made.remove();
			return greys;
		})()`);
		const strong = "#c4c6cc";
		assert.deepEqual(greys, {
			prompt: strong,
			current: strong,
			inbox: strong,
			plain: "#9a9ca3",
		});
		assert.equal(await browser.evaluate(edge), "0px");
		await browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-contrast", value: "more" }] });
		assert.equal(await browser.evaluate(edge), "1px");
	} finally {
		await close(BACKGROUND_CONTEXT);
	}
});

it("stays dark whatever the device and the person ask for, and lets Themes win", options, async () => {
	const ctx = withAbortSignal(AbortSignal.timeout(80_000), BACKGROUND_CONTEXT);
	const { browser, show, close } = await workbench([WORKBENCH], ctx);
	const drawn = async () => {
		const { window, pane, tabs } = (await browser.evaluate(LOOK)) as Look;
		return { window: window?.backgroundColor, pane: pane?.backgroundColor, gap: tabs?.backgroundColor };
	};
	const root = (script: string) => browser.evaluate(`(() => { const root = document.documentElement; ${script} })()`);
	const dark = { window: DARK.window, pane: DARK.pane, gap: DARK.window };
	try {
		await show();
		assert.deepEqual(await drawn(), dark);
		const before = (await browser.evaluate(LOOK)) as Look;
		assert.equal(before.scheme, "dark");
		assert.ok(Object.keys(before.tokens).length > 100, "the page's tokens were read");
		for (const system of ["light", "dark"] as const)
			for (const choice of ["system", "light", "dark"]) {
				await browser.colorScheme(system);
				await root(
					choice === "system" ? "delete root.dataset.colorScheme" : `root.dataset.colorScheme = "${choice}"`,
				);
				assert.deepEqual(await browser.evaluate(LOOK), before, `${choice} on a ${system} device`);
			}
		await root("delete root.dataset.colorScheme");

		// Themes writes its colours inline: each of them has to win over Workbench's.
		const lost = await browser.evaluate(`(() => {
			const root = document.documentElement;
			const names = [...getComputedStyle(root)].filter((name) => name.startsWith("--semantic-color-"));
			for (const name of names) root.style.setProperty(name, "rgb(1, 2, 3)");
			const lost = names.filter((name) => getComputedStyle(root).getPropertyValue(name) !== "rgb(1, 2, 3)");
			root.removeAttribute("style");
			return names.length > 100 ? lost : ["too few tokens read: " + names.length];
		})()`);
		assert.deepEqual(lost, []);

		// Nor may a part of the page set a colour of Workbench's own: all it reads are the palette's.
		const own = await browser.evaluate(`(() => {
			const root = document.documentElement;
			const names = [...getComputedStyle(root)].filter((name) => name.startsWith("--semantic-color-"));
			root.dataset.piTheme = "nord";
			for (const name of names) root.style.setProperty(name, "rgb(1, 2, 3)");
			const made = [["role", "dialog"], ["role", "menu"], ["data-current", ""], ["data-popup-open", ""]].map(([name, value]) => {
				const element = document.body.appendChild(document.createElement("div"));
				element.setAttribute(name, value);
				return element;
			});
			const shown = ["[data-pane-body]", "[data-pane-tab][data-active]", "[data-transcript-markdown] p", "[data-coding-sidebar] li:has([aria-current=page])", "[data-composer-send]"];
			const own = [...shown.map((selector) => document.querySelector(selector)), ...made]
				.flatMap((element) => names.map((name) => [name, getComputedStyle(element).getPropertyValue(name)]))
				// Send clears the hover fills laid over its own.
				.filter(([, value]) => value !== "rgb(1, 2, 3)" && value !== "transparent");
			// The empty Send tile reads a variable of Workbench's own, so its drawn colour is what counts.
			const send = document.querySelector("[data-main-foot] [data-composer-send]");
			send.style.transition = "none";
			const tile = getComputedStyle(send).backgroundColor;
			if (tile !== "rgb(1, 2, 3)") own.push(["the Send tile", tile]);
			send.removeAttribute("style");
			for (const element of made) element.remove();
			root.removeAttribute("style");
			delete root.dataset.piTheme;
			return own;
		})()`);
		assert.deepEqual(own, []);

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
		const weight = (selector: string) =>
			browser.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).fontWeight`);
		assert.equal(
			await weight("[data-coding-chip][data-active] [role=tab], [data-coding-chip][data-active][role=tab]"),
			"600",
		);
		// The page never scrolls as a whole, so a control past the edge has to be looked for.
		const outside = `[...document.querySelectorAll("button, a, input, [role=tab], [contenteditable]")]
			.filter((control) => control.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
			.filter((control) => !control.closest("[data-coding-strip]"))
			.map((control) => [control.ariaLabel ?? control.textContent, control.getBoundingClientRect()])
			.filter(([, box]) => box.width > 1 && (box.left < 0 || box.right > innerWidth))
			.map(([name]) => name)`;
		assert.deepEqual(await browser.evaluate(outside), []);
		// iOS zooms into a field with smaller text.
		const field = "Number.parseFloat(getComputedStyle(document.querySelector('[data-composer-field]')).fontSize)";
		assert.ok(((await browser.evaluate(field)) as number) >= 16);
		await browser.click("[data-coding-rail-open]");
		const row = '[data-coding-drawer-kept] [data-coding-row][aria-current="page"]';
		await browser.wait(`document.querySelector('${row}')`);
		assert.equal(await weight(row), "600");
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
		assert.ok(Object.keys(before.tokens).length > 100, "the page's tokens were read");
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
