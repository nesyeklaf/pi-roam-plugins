import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT, sessionOf, uuidv7, withAbortSignal, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { PartyMention } from "@earendil-works/pi-roam/v1/mentions";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	AgentConversation,
	ROOT_MAIN,
	type SendPart,
	SessionControl,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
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
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { Edits } from "../plugin.ts";

it(
	"keeps the branch and draft on Abort, Escape and reload, then sends edited prompts on desktop and phone",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async () => {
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
		try {
			const workspace = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
			const provider = await testModelProvider(
				server,
				{ by, workspace, script: ["First answer", "Second answer", "Last answer"] },
				ctx,
			);
			const session = await server.host.root(async (root) => {
				const made = await makeWorkspace(
					await root.get(Things, {}),
					SessionWorkspace,
					{
						workspace,
						name: "Editing",
						by: { kind: "person", person: by.person },
						input: { model: { provider, model: ids.model("faux-thinking"), thinking: "high" } },
					},
					root,
				);
				const session = sessionOf(made.workspace);
				const control = await root.get(SessionControl, { session });
				for (const [index, text] of ["Intro", "Original", "Later question"].entries()) {
					await control.send(
						{ text, requestId: uuidv7(), author: { kind: "person", person: by.person, name: by.name } },
						root,
					);
					for (;;) {
						const result = await control.answer({ entries: 30 }, root);
						if (result.state === "idle" && result.answers.length > index) break;
						await delay(30, undefined, { signal: ctx.abortSignal });
					}
				}
				return session;
			}, ctx);
			await page.open("/?app=pi.coding.app");
			await browser.click(`[data-coding-row="${session}"]`);
			const transcript = 'document.querySelector("[data-transcript]")';
			const draft = "[data-main-foot] [data-message]";
			const field = `document.querySelector('${draft}')`;
			await browser.type(draft, "Keep this draft");
			const editor = 'document.querySelector("[data-message-editor] [data-message]")';
			const branch = `${transcript}?.dataset.transcript`;
			async function edit(index: number, original: string) {
				const pencil = `document.querySelectorAll('[data-edit-message]:not([data-disabled])')[${index}]`;
				await browser.wait(pencil);
				const id = await browser.evaluate<string>(`${pencil}.dataset.editMessage`);
				const selector = `[data-edit-message="${id}"]`;
				const bubble = await browser.box(`[data-transcript-user="own"]:has(${selector}) > :first-child`);
				const button = await browser.box(selector);
				assert.ok(button.y >= bubble.y + bubble.height);
				assert.ok(Math.abs(button.x + button.width - bubble.x - bubble.width) < 1);
				await browser.click(selector);
				await browser.wait(`${editor}?.textContent === '${original}' && document.activeElement === ${editor}`);
			}
			async function intact() {
				await browser.wait(
					`${branch} === '${ROOT_MAIN}' && ${transcript}?.innerText.includes('Last answer') && ${field}?.textContent === 'Keep this draft'`,
				);
				assert.match(
					await browser.evaluate<string>(`${transcript}.innerText`),
					/Intro[\s\S]*First answer[\s\S]*Original[\s\S]*Second answer[\s\S]*Later question[\s\S]*Last answer/,
				);
			}
			await intact();
			await edit(1, "Original");
			await browser.call("Input.insertText", { text: " abandoned" });
			await intact();
			await browser.click("[data-edit-abort]");
			await browser.wait(`!${editor}`);
			await intact();
			await edit(0, "Intro");
			await browser.escape();
			await browser.wait(`!${editor}`);
			await intact();
			await edit(1, "Original");
			await browser.call("Input.insertText", { text: " not submitted" });
			await browser.reload();
			await browser.wait(`!${editor}`);
			await intact();
			await edit(1, "Original");
			await browser.call("Input.insertText", { text: " revised" });
			await browser.click("[data-message-editor] [data-composer-send]");
			await browser.wait(
				`!${editor} && ${branch} !== '${ROOT_MAIN}' && ${transcript}?.innerText.includes('Original revised') && ${transcript}?.innerText.includes('Second answer')`,
			);
			assert.doesNotMatch(await browser.evaluate<string>(`${transcript}.innerText`), /Later question|Last answer/);
			await browser.size(PHONE);
			await edit(0, "Intro");
			await browser.call("Input.insertText", { text: " revised" });
			await browser.click("[data-message-editor] [data-composer-send]");
			await browser.wait(
				`!${editor} && ${transcript}?.innerText.includes('Intro revised') && ${transcript}?.innerText.includes('First answer')`,
			);
			assert.doesNotMatch(
				await browser.evaluate<string>(`${transcript}.innerText`),
				/Original revised|Second answer/,
			);
			// The active transcript changed twice without truncating the original conversation.
			const original = await server.host.root(async (root) => {
				const control = await root.get(SessionControl, { session });
				return control.answer({ conversation: ROOT_MAIN, entries: 30 }, root);
			}, ctx);
			assert.deepEqual(
				original.answers.map((answer) => answer.text),
				["First answer", "Second answer", "Last answer"],
			);
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} catch (error) {
			console.log(await browser.evaluate("document.body.innerText"), browser.errors, server.errors);
			throw error;
		} finally {
			await page.close(BACKGROUND_CONTEXT);
		}
	},
);

it(
	"rejects a stale edit and preserves a real mention on the next revision",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async () => {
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
		try {
			const workspace = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
			const provider = await testModelProvider(server, { by, workspace, script: ["Hello", "New reply"] }, ctx);
			const session = await server.host.root(async (root) => {
				const created = await makeWorkspace(
					await root.get(Things, {}),
					SessionWorkspace,
					{
						workspace,
						name: "Mentions",
						by: { kind: "person", person: by.person },
						input: { model: { provider, model: ids.model("faux-thinking"), thinking: "high" } },
					},
					root,
				);
				return sessionOf(created.workspace);
			}, ctx);
			const mention = {
				kind: "mention",
				type: PartyMention.name,
				subject: { kind: "person", person: by.person },
				label: "Reader",
			} as const;
			async function send(parts: SendPart[]) {
				return server.host.root(
					async (user) => {
						const chat = withTicks(
							await user.get(AgentConversation, { session, conversation: ROOT_MAIN }),
							"send",
						)!;
						await chat.submit({ parts, whenBusy: "followUp", requestId: uuidv7() }, user);
					},
					ctx,
					{ principal: by },
				);
			}
			await send(["Ask ", mention, " now"]);
			await page.open("/?app=pi.coding.app");
			await browser.click(`[data-coding-row="${session}"]`);
			const transcript = 'document.querySelector("[data-transcript]")';
			const editPanel = 'document.querySelector("[data-message-editor]")';
			await browser.wait(`${transcript}?.innerText.includes('Hello')`);
			await browser.click("[data-edit-message]:not([data-disabled])");
			await browser.wait(`${editPanel}?.querySelector('[data-chip-kind=mention]')`);
			await send(["Another user turn"]);
			await browser.wait(
				// The open editor disables the pencils too: their title tells an idle session from a busy one.
				`${transcript}?.innerText.includes('New reply') && document.querySelector('[data-edit-message][title="Edit message"]')`,
			);
			await browser.click("[data-message-editor] [data-composer-send]");
			await browser.wait(`${editPanel}?.querySelector('[data-notice=negative]')`);
			assert.equal(await browser.evaluate(`${transcript}.dataset.transcript`), ROOT_MAIN);
			await browser.click("[data-edit-abort]");
			await browser.click("[data-edit-message]:not([data-disabled])");
			await browser.wait(`${editPanel}?.querySelector('[data-chip-kind=mention]')`);
			assert.equal(await browser.evaluate(`!!${editPanel}?.querySelector('[data-notice=negative]')`), false);
			await browser.call("Input.insertText", { text: " again" });
			await browser.click("[data-message-editor] [data-composer-send]");
			await browser.wait(
				`!${editPanel} && ${transcript}?.dataset.transcript !== '${ROOT_MAIN}' && ${transcript}?.innerText.includes('again') && ${transcript}?.innerText.includes('Hello')`,
			);
			const conversation = await browser.evaluate<ConversationKey>(`${transcript}.dataset.transcript`);
			await server.host.root(
				async (user) => {
					const chat = withTicks(await user.get(AgentConversation, { session, conversation }), "read")!;
					const rows = (await chat.entries({ limit: 30 }, user)).items as EntryRecord[];
					const input = rows.find((row) => row.kind === INPUT_ENTRY)!;
					const service = withTicks(await user.get(Edits, { session, conversation }), "configure")!;
					const { parts } = await service.preview({ entry: input.id }, user);
					assert.deepEqual(parts, ["Ask ", mention, " now again"]);
				},
				ctx,
				{ principal: by },
			);
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} finally {
			await page.close(BACKGROUND_CONTEXT);
		}
	},
);
