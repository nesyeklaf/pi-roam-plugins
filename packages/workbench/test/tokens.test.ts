import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { it } from "node:test";

const css = readFileSync(`${import.meta.dirname}/../tokens.css`, "utf8");
const fonts = readFileSync(`${import.meta.dirname}/../fonts.css`, "utf8");

const rules = [...css.matchAll(/\{([^{}]*)\}/g)].map(([, body = ""]) => body);
const tokens = new Map(
	[...(rules[0] ?? "").matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [name, value]),
);

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
function luminance(hex: string) {
	assert.match(hex, /^#[0-9a-f]{6}$/);
	const [r = 0, g = 0, b = 0] = rgb(hex).map((v) =>
		v <= 10.31475 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
	);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
	const [x, y] = [luminance(a), luminance(b)];
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

it("has one rule, for every colour scheme", () => {
	assert.equal(rules.length, 1);
	assert.match(rules[0] ?? "", /^\s*color-scheme: dark;/);
	assert.doesNotMatch(css, /prefers-color-scheme|data-color-scheme/);
});

it("keeps text at 4.5:1 and controls at 3:1", () => {
	const color = (token: string) => tokens.get(`--semantic-color-${token}`) ?? assert.fail(`no ${token}`);
	const pane = tokens.get("--workbench-pane") ?? assert.fail();
	const grounds = {
		pane,
		window: color("background-canvas"),
		surface: color("background-surface"),
		card: color("background-fill-secondary"),
		popup: tokens.get("--workbench-popup") ?? assert.fail(),
		"popup card": tokens.get("--workbench-popup-fill") ?? assert.fail(),
	};
	const check = (what: string, front: string, back: string, least: number) => {
		const ratio = contrast(front, back);
		assert.ok(ratio >= least, `${what} is ${ratio.toFixed(2)}:1, not ${least}:1`);
	};
	for (const [ground, back] of Object.entries(grounds)) {
		for (const text of ["primary", "secondary", "code", "link", "information", "positive", "warning", "negative"])
			check(`${text} text on the ${ground}`, color(`text-${text}`), back, 4.5);
		for (const line of ["focus-ring", "focus-ring-negative", "border-primary", "background-switch"])
			check(`${line} on the ${ground}`, color(line), back, 3);
	}
	// The hover fill is see-through: what is read is its colour over the ground it lies on.
	const [r = 0, g = 0, b = 0, alpha = 0] = [...color("background-fill-ghost-neutral-hover").matchAll(/[\d.]+/g)].map(
		Number,
	);
	const hovered = (back: string) =>
		`#${rgb(back)
			.map((v, i) => Math.round(v * (1 - alpha) + ([r, g, b][i] ?? 0) * alpha))
			.map((v) => v.toString(16).padStart(2, "0"))
			.join("")}`;
	const popup = tokens.get("--workbench-popup-secondary") ?? assert.fail();
	check("a hovered row's secondary text in the window", color("text-secondary"), hovered(grounds.window), 4.5);
	check("a hovered row's secondary text in a pane", color("text-secondary"), hovered(pane), 4.5);
	check("a hovered row's secondary text in a popup", popup, hovered(grounds.popup), 4.5);
	check("a hovered card's secondary text in a popup", popup, hovered(grounds["popup card"]), 4.5);
	for (const state of ["information", "positive", "warning", "negative"])
		for (const step of ["", "-hover", "-active"]) {
			const fill = `background-fill-secondary-${state}${step}`;
			check(`text on ${fill}`, color(`text-on-secondary-fill-${state}`), color(fill), 4.5);
			check(`primary text on ${fill}`, color("text-primary"), color(fill), 4.5);
		}
	for (const step of ["", "-hover", "-active"]) {
		check(`a primary button${step}`, color("text-on-primary-fill"), color(`background-fill-primary${step}`), 4.5);
		check(
			`strong secondary text on its fill${step}`,
			color("text-on-secondary-fill"),
			color(`background-fill-secondary${step}`),
			4.5,
		);
		for (const state of ["information", "positive", "warning", "negative"])
			check(
				`a ${state} button${step}`,
				color("text-on-primary-fill"),
				color(`background-fill-primary-${state}${step}`),
				4.5,
			);
	}
	check("a checked box's mark", color("icon-on-selected-fill"), color("background-fill-selected"), 3);
	const own = (token: string) => tokens.get(`--workbench-${token}`) ?? assert.fail(`no ${token}`);
	check("the open row's secondary text", color("text-secondary"), own("row"), 4.5);
	check("an agent's prose", own("prose"), pane, 4.5);
	check("an agent's prose on a card", own("prose"), grounds.card, 4.5);
	check("a waiting count", tokens.get("--workbench-on-asks") ?? "", tokens.get("--workbench-asks") ?? "", 4.5);
	check("the working ring", tokens.get("--workbench-working") ?? "", pane, 3);
});

it("loads each font from its own folder, with its licence", () => {
	const named = [...fonts.matchAll(/url\("([^"]+)"\)/g)].map(([, url]) => url);
	const files = readdirSync(`${import.meta.dirname}/../fonts`);
	assert.deepEqual(
		named.toSorted(),
		files
			.filter((file) => file.endsWith(".woff2"))
			.map((file) => `./fonts/${file}`)
			.toSorted(),
	);
	for (const licence of ["OFL-sans.txt", "OFL-mono.txt"])
		assert.match(
			readFileSync(`${import.meta.dirname}/../fonts/${licence}`, "utf8"),
			/SIL Open Font License, Version 1\.1/,
		);
	assert.doesNotMatch(css + fonts + readFileSync(`${import.meta.dirname}/../styles.css`, "utf8"), /https?:|@import/);
});
