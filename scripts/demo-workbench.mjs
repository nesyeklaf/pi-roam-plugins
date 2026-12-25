// The Workbench demo: one session with its changes, a menu and the switch from dark to light. It stands apart from
// demos.mjs, whose recordings show the other plugins in Pi Roam's own look.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const ctx = withAbortSignal(AbortSignal.timeout(90_000), BACKGROUND_CONTEXT);
const viewport = { width: 1180, height: 680, phone: false };
const temp = mkdtempSync(join(tmpdir(), "roam-demo-"));
const folder = join(temp, "acme-web");
const form = join(folder, "src", "LoginForm.tsx");
const source = (props, button) =>
	`export function LoginForm(${props}) {\n\treturn (\n\t\t<Button ${button}>\n\t\t\tSign in\n\t\t</Button>\n\t);\n}\n`;
const git = (...args) =>
	execFileSync("git", ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", ...args], {
		cwd: folder,
		stdio: "ignore",
	});
mkdirSync(join(folder, "src"), { recursive: true });
writeFileSync(form, source("", 'radius="sm"'));
git("init", "-b", "main");
git("add", ".");
git("commit", "-m", "Start");
git("checkout", "-b", "feat/login");
writeFileSync(form, source("{ pending }: { pending: boolean }", 'radius="md" loading={pending}'));

const page = await openPage(
	{
		plugins: [resolve("packages/workbench"), TEST_MODEL_PROVIDER],
		as: owner,
		leaveOut: ["ssh"],
		idleMs: 120_000,
		viewport,
		colorScheme: "dark",
	},
	ctx,
);
const { server, browser, as } = page;
const frames = [];
let pointer = { x: 660, y: 420 };
async function hold(count) {
	const { data } = await browser.call("Page.captureScreenshot", { format: "png" });
	for (let i = 0; i < count; i++) frames.push(Buffer.from(data, "base64"));
}
async function pointAt(selector, steps = 8) {
	const box = await browser.box(selector);
	const from = pointer;
	const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	for (let i = 1; i <= steps; i++) {
		const t = (1 - Math.cos((Math.PI * i) / steps)) / 2;
		pointer = { x: Math.round(from.x + (to.x - from.x) * t), y: Math.round(from.y + (to.y - from.y) * t) };
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...pointer });
		await hold(1);
	}
}
try {
	const session = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const script = [
			callAnswer("read", { path: "src/LoginForm.tsx" }),
			callAnswer("bash", { command: "git diff --stat" }),
			'The button used the old radius and had no pending state. I changed both.\n\n- It takes a pending prop.\n- It uses the medium radius.\n\n```tsx\n<Button radius="md" loading={pending}>\n```',
		];
		const provider = await testModelProvider(server, { by: as, workspace, script }, ctx);
		const machine = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
		const make = async (name) =>
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace,
						name,
						by: { kind: "person", person: as.person },
						input: {
							model: { provider, model: ids.model("faux-1"), thinking: "off" },
							location: { kind: "folder", location: { machine, folder } },
						},
					},
					root,
				)
			).workspace;
		await make("Release notes");
		await make("Saved searches");
		return await make("Login redesign");
	}, ctx);
	await page.open("/?app=pi.coding.app");
	await browser.click(`[data-coding-row="${session}"]`);
	await browser.type("[data-main-foot] [data-message]", "Make the login button match the design.");
	await browser.click("[data-main-foot] [data-composer-send]");
	await browser.wait("document.querySelector('[data-transcript-answer-foot] button')");
	const changes = '[data-coding-add-item="pi.vcs.changes"]';
	const terminals = '[data-coding-add-item="pi.terminals.pane"]';
	await browser.click("[data-coding-add]");
	await browser.settled(changes);
	await browser.click(changes);
	await browser.wait("document.querySelector('[data-vcs-line]')");
	// The account link names the machine's user: it stays out of every frame.
	await browser.evaluate("document.querySelector('[data-account]').style.visibility = 'hidden'; void 0");
	await hold(14);
	await pointAt("[data-coding-add]");
	await browser.click("[data-coding-add]");
	await browser.settled(terminals);
	await hold(3);
	await pointAt(terminals);
	await hold(8);
	await browser.escape();
	await browser.wait(`!document.querySelector('${terminals}')`);
	await pointAt("[data-composer-field]");
	await hold(6);
	await browser.colorScheme("light");
	// The colours fade over; the frames hold what they end at.
	await delay(600);
	await hold(24);
	const path = "packages/workbench/assets/demo.gif";
	mkdirSync("packages/workbench/assets", { recursive: true });
	execFileSync(
		"ffmpeg",
		`-v error -y -f image2pipe -framerate 12 -vcodec png -i pipe:0 -filter_complex split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer:bayer_scale=5 -loop 0 ${path}`.split(
			" ",
		),
		{ input: Buffer.concat(frames) },
	);
	console.log(`${path}: ${frames.length} frames`);
} finally {
	await page.close(BACKGROUND_CONTEXT);
	rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
