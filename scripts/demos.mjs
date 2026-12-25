import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { repository } from "../packages/branches/test/repository.ts";
import { demoProviders } from "./demo-models.mjs";

const viewport = { width: 1090, height: 550, phone: false };
const slugs = ["fork", "edit-message", "session-link", "model-picker", "branches"];
const ctx = withAbortSignal(AbortSignal.timeout(180000), BACKGROUND_CONTEXT);
const providers = demoProviders();
process.on("exit", providers.remove);
const repo = repository();
const page = await openPage(
	{
		plugins: [
			...slugs.map((slug) => resolve("packages", slug)),
			...providers.plugins.map(({ dir }) => dir),
			TEST_MODEL_PROVIDER,
		],
		as: owner,
		leaveOut: ["ssh"],
		idleMs: 120_000,
		viewport,
	},
	ctx,
);
const { server, browser, as } = page;
const prompt = '[data-transcript-user="own"]';
const split = `${prompt} [data-fork-entry]`;
const pencil = `${prompt} [data-edit-message]`;
const draft = "[data-main-foot] [data-message]";
// CDP captures omit the pointer. Draw it at the same coordinates as the real mouse events.
let frames = [];
let clip;
let pointer;
async function start(x, y, width, height, px, py) {
	clip = { x, y, width, height, scale: 1 };
	pointer = { x: px, y: py };
	await move(px, py, 1);
	await hold(7);
}
async function hold(count) {
	const { data } = await browser.call("Page.captureScreenshot", { format: "png", clip });
	const frame = Buffer.from(data, "base64");
	for (let i = 0; i < count; i++) frames.push(frame);
}
async function move(x, y, steps = 9) {
	const from = pointer;
	for (let i = 1; i <= steps; i++) {
		const t = (1 - Math.cos((Math.PI * i) / steps)) / 2;
		pointer = { x: Math.round(from.x + (x - from.x) * t), y: Math.round(from.y + (y - from.y) * t) };
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...pointer });
		await browser.evaluate(
			`document.getElementById('demo-pointer').style.transform='translate(${pointer.x - 3}px,${pointer.y - 2}px)'`,
		);
		await hold(1);
	}
}
async function pointAt(selector) {
	const box = await browser.box(selector);
	await move(box.x + box.width / 2, box.y + box.height / 2);
}
async function click(button = "left") {
	for (const type of ["mousePressed", "mouseReleased"]) {
		await browser.call("Input.dispatchMouseEvent", {
			type,
			...pointer,
			button,
			buttons: type === "mousePressed" ? (button === "left" ? 1 : 2) : 0,
			clickCount: 1,
		});
		if (type === "mousePressed") await hold(2);
	}
}
function save(slug) {
	const path = `packages/${slug}/assets/demo.gif`;
	execFileSync(
		"ffmpeg",
		[
			"-hide_banner",
			"-loglevel",
			"error",
			"-y",
			"-f",
			"image2pipe",
			"-framerate",
			"12",
			"-vcodec",
			"png",
			"-i",
			"pipe:0",
			"-filter_complex",
			"split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
			"-loop",
			"0",
			path,
		],
		{ input: Buffer.concat(frames) },
	);
	console.log(`${path}: ${frames.length} frames`);
	frames = [];
}
try {
	const [notes, search] = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const provider = await testModelProvider(
			server,
			{ by: as, workspace, script: ["Start with a local list. Add sync when people need it across devices."] },
			ctx,
		);
		const make = async (name) =>
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace,
						name,
						by: { kind: "person", person: as.person },
						input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
					},
					root,
				)
			).workspace;
		return [await make("Release notes"), await make("Saved searches")];
	}, ctx);
	await page.open("/?app=pi.coding.app");
	const row = (id) => `[data-coding-row="${id}"]`;
	await browser.click(row(notes));
	await browser.evaluate(
		`Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});void 0`,
	);
	await browser.evaluate(`(()=>{
 const pointer=document.createElement('div');pointer.id='demo-pointer';
 pointer.style.cssText='position:fixed;top:0;left:0;pointer-events:none;z-index:2147483647;filter:drop-shadow(0 1px 2px #0009)';
 pointer.innerHTML='<svg width="22" height="25" viewBox="0 0 22 25"><path d="M3 2L3 20L8 15L12 23L16 21L12 13H19Z" fill="#fff" stroke="#181818" stroke-linejoin="round" stroke-width="1.5"/></svg>';
 document.body.append(pointer);
 })()`);
	// Crop below the top bar so no account name enters a frame.
	await start(0, 66, 304, 332, 37, 93);
	const source = await browser.box(row(search));
	await move(source.x + source.width - 4, source.y + source.height / 2);
	await click("right");
	const copy = '[data-coding-context-menu] [data-coding-action="roamkit.session-link.copy"]';
	await browser.settled(copy);
	await hold(5);
	await pointAt(copy);
	await hold(8);
	await click();
	await browser.wait(
		`window.copied && document.querySelector('[data-session-link-copied]') && !document.querySelector('[data-coding-context-menu]')`,
	);
	// Pan from the menu to Roam's confirmation without recording the clipboard contents.
	for (let i = 1; i <= 10; i++) {
		const t = (1 - Math.cos((Math.PI * i) / 10)) / 2;
		clip.x = Math.round(((viewport.width - clip.width) * t) / 2);
		clip.y = Math.round(66 + (viewport.height - clip.height - 66) * t);
		await hold(1);
	}
	await browser.wait("document.querySelector('[data-session-link-copied]')");
	await hold(14);
	save("session-link");
	await browser.wait("!document.querySelector('[data-session-link-copied]')");

	await browser.type(draft, "How should we store saved searches?");
	await browser.click("[data-main-foot] [data-composer-send]");
	await browser.wait(
		`document.querySelector('${split}:not([data-disabled])') && document.querySelector('${pencil}:not([data-disabled])') && document.querySelector('[data-transcript-answer-foot]')`,
	);
	await browser.settled(prompt);
	const bubble = await browser.box(prompt);
	await start(304, 106, 786, 444, 820, bubble.y + 32);
	await pointAt(pencil);
	await hold(5);
	await click();
	await browser.settled("[data-message-editor]");
	await hold(6);
	for (const text of [" Show", " a", " short", " example", "."]) {
		await browser.call("Input.insertText", { text });
		await hold(2);
	}
	await pointAt("[data-edit-abort]");
	await hold(4);
	await click();
	await browser.wait(`!document.querySelector('[data-message-editor]')`);
	await hold(12);
	save("edit-message");

	await start(0, 66, viewport.width, 224, 862, bubble.y + 20);
	await pointAt(split);
	await browser.wait(
		`document.querySelector('${split}[data-popup-open]') && document.querySelector('[data-base-ui-portal] [data-open][data-base-ui-focusable]')`,
	);
	await browser.settled("[data-base-ui-portal] [data-open][data-base-ui-focusable]");
	await hold(10);
	await click();
	await browser.wait(
		`document.querySelector('[data-coding-row][aria-current=page]')?.innerText.includes('Fork of Release notes') && document.querySelector('${split}')`,
	);
	await browser.settled(prompt);
	await move(801, bubble.y + 18, 5);
	await hold(15);
	save("fork");

	const kinds = [];
	for (const { name, dir } of providers.plugins) {
		const { FauxModelProvider } = await import(pathToFileURL(join(dir, "contract.ts")).href);
		kinds.push([name, FauxModelProvider]);
	}
	await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const by = { kind: "person", person: as.person };
		for (const [name, kind] of kinds) await makeThing(things, kind, { workspace, name, input: {}, by }, root);
	}, ctx);
	await browser.size({ width: 1090, height: 860, phone: false });
	const panel = "[data-model-picker]";
	await browser.settled("[data-main-foot] [data-providers-model-trigger]");
	const chip = await browser.box("[data-main-foot] [data-providers-model-trigger]");
	await start(Math.max(304, chip.x - 40), 90, 560, 760, chip.x + 200, chip.y - 60);
	await pointAt("[data-main-foot] [data-providers-model-trigger]");
	await click();
	await browser.wait(`document.querySelector('${panel} [data-setup="daily"]')`);
	await browser.settled(panel);
	await hold(8);
	await pointAt(`${panel} [data-setup="daily"]`);
	await click();
	await browser.wait(`document.querySelector('${panel} [data-kind="fast"]')?.ariaChecked === 'true'`);
	for (let i = 0; i < 12; i++) await hold(1);
	await pointAt(`${panel} [data-kind="ultra"]`);
	await click();
	for (let i = 0; i < 26; i++) await hold(1);
	await pointAt(`${panel} [data-permission] button:nth-child(3)`);
	await click();
	for (let i = 0; i < 16; i++) await hold(1);
	save("model-picker");

	await browser.size({ width: 1090, height: 860, phone: false });
	const project = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const by = { kind: "person", person: as.person };
		const input = { folder: repo.at("app") };
		return (await makeWorkspace(things, Project, { workspace, name: "Shop", by, input }, root)).workspace;
	}, ctx);
	await browser.click(row(project));
	const composer = "[data-coding-start-composer]";
	const branch = `${composer} [data-branches]`;
	const choices = "[data-branches-panel]";
	await browser.wait(`document.querySelector('${branch}[data-branch="main"]')`);
	await browser.settled(branch);
	const button = await browser.box(branch);
	// Below the top bar, as above: no account name enters a frame.
	await start(304, button.y - 130, 786, 500, button.x + 160, button.y - 60);
	await pointAt(branch);
	await click();
	await browser.settled(choices);
	await hold(8);
	await pointAt(`${choices} [data-where="worktree"]`);
	await click();
	await hold(5);
	await pointAt(`${choices} [data-branches-search]`);
	await click();
	for (const text of ["feat", "/", "search"]) {
		await browser.call("Input.insertText", { text });
		await hold(3);
	}
	await pointAt(`${choices} [data-branches-create]`);
	await hold(6);
	await click();
	await browser.wait(
		`document.querySelector('${branch}[data-state="chosen"]') && !document.querySelector('${choices}')`,
	);
	await hold(8);
	await pointAt(`${composer} [data-message]`);
	await click();
	await browser.call("Input.insertText", { text: "Add a search to the shop." });
	await hold(6);
	await pointAt(`${composer} [data-composer-send]`);
	await click();
	const made = '[data-main-foot] [data-branches][data-branch="feat/search"][data-state="current"]';
	await browser.wait(`document.querySelector('${made}') && document.querySelector('[data-transcript-answer-foot]')`);
	await browser.settled(made);
	// The message box is at the bottom of a session: follow it.
	const from = clip.y;
	for (let i = 1; i <= 10; i++) {
		clip.y = Math.round(from + (860 - clip.height - from) * ((1 - Math.cos((Math.PI * i) / 10)) / 2));
		await hold(1);
	}
	await pointAt(made);
	await hold(20);
	save("branches");
} finally {
	await page.close(BACKGROUND_CONTEXT);
	repo.remove();
}
