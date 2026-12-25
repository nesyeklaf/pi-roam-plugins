import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT, sessionOf, uuidv7, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	type Browser,
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const options = { skip: BROWSER_SKIP, timeout: 60000 };
const panel = 'document.querySelector("[data-message-editor]")';
const field = `${panel}?.querySelector('[data-message]')`;
const transcript = 'document.querySelector("[data-transcript]")';
const send = "[data-message-editor] [data-composer-send]";

async function setup(t: TestContext) {
	const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
	const page = await openPage(
		{
			leaveOut: ["ssh"],
			idleMs: 120_000,
			plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: DESKTOP,
		},
		ctx,
	);
	const { server, browser, as: by } = page;
	t.after(async () => {
		await page.close(BACKGROUND_CONTEXT);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	});
	const workspace = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
	const provider = await testModelProvider(server, { by, workspace, script: ["First answer", "Next answer"] }, ctx);
	const session = await server.host.root(async (root) => {
		const made = await makeWorkspace(
			await root.get(Things, {}),
			SessionWorkspace,
			{
				workspace,
				name: "Review",
				by: { kind: "person", person: by.person },
				input: { model: { provider, model: ids.model("faux-thinking"), thinking: "high" } },
			},
			root,
		);
		return sessionOf(made.workspace);
	}, ctx);
	const row = `[data-coding-row="${session}"]`;
	const post = (text: string, to: "agent" | "people") =>
		server.host.root(
			async (user) => {
				const chat = withTicks(await user.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!;
				await chat.submit({ parts: [text], to, whenBusy: "followUp", requestId: uuidv7() }, user);
			},
			ctx,
			{ principal: by },
		);
	async function open() {
		await post("Original", "agent");
		await page.open("/?app=pi.coding.app");
		await browser.click(row);
		await browser.wait(
			`${transcript}?.innerText.includes('First answer') && document.querySelector('[data-edit-message]:not([data-disabled])')`,
		);
	}
	return { browser, open, post };
}

// Stop the page at one outgoing request, not at an arbitrary delay. Preserve WebSocket ordering until released.
async function pauseSend(browser: Browser, marker: string) {
	await browser.click("[data-edit-message]:not([data-disabled])");
	await browser.wait(`${field}?.textContent === 'Original' && document.activeElement === ${field}`);
	await browser.call("Input.insertText", { text: " revised text" });
	await browser.wait(`Object.values(localStorage).some(value => value.includes('revised text'))`);
	await browser.evaluate(`(() => {
		const original = WebSocket.prototype.send;
		const queue = [];
		WebSocket.prototype.send = function(data) {
			if (!queue.length && !new TextDecoder().decode(data).includes(${JSON.stringify(marker)})) return original.call(this, data);
			queue.push(() => original.call(this, data));
			window.resumeEdit = () => {
				WebSocket.prototype.send = original;
				for (const send of queue) send();
			};
		};
	})()`);
	await browser.click(send);
	await browser.wait("window.resumeEdit !== undefined");
}

it("does not switch main when the source changes after branch creation", options, async (t) => {
	const { browser, open, post } = await setup(t);
	await open();
	await pauseSend(browser, "revised text");
	await post("New source message", "people");
	await browser.evaluate("window.resumeEdit()");
	await browser.wait(`!${panel} || ${panel}.querySelector('[data-notice=negative]')`);
	assert.equal(await browser.evaluate(`${transcript}.dataset.transcript`), ROOT_MAIN);
	await browser.wait(`${transcript}?.innerText.includes('New source message')`);
	assert.match(await browser.text("[data-message-editor]"), /separate branch/);
});

it("does not restore a refused edit to browser storage after pagehide", options, async (t) => {
	const { browser, open, post } = await setup(t);
	await open();
	await pauseSend(browser, '"tail"');
	await post("Make the pending edit stale", "people");
	// Exercise navigation cleanup without destroying the document, so the late rejection still reaches the composer.
	await browser.wait(`${panel}?.inert`);
	await browser.evaluate(`window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:false}))`);
	await browser.evaluate("window.resumeEdit()");
	await browser.wait(`${panel}?.inert === false`);
	assert.equal(await browser.evaluate(`${transcript}.dataset.transcript`), ROOT_MAIN);
	assert.equal(
		await browser.evaluate(`Object.values(localStorage).some(value => value.includes('revised text'))`),
		false,
	);
});

it("refuses an edit whose original input carried a chat digest", options, async (t) => {
	const { browser, open, post } = await setup(t);
	await post("Context for the next prompt", "people");
	await open();
	const id = await browser.evaluate<string>(
		`Array.from(document.querySelectorAll('[data-edit-message]')).at(-1).dataset.editMessage`,
	);
	await browser.click(`[data-edit-message="${id}"]`);
	await browser.wait(`${panel} || document.querySelector('[role=alert]')`);
	assert.equal(await browser.evaluate(`!!${panel}`), false);
	assert.match(await browser.text("[role=alert]"), /chat/i);
});
