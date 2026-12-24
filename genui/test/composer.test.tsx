// Real Pi composer, real renderer, no agent. Only the test's explicit press of Send may leave the editor.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { PartyMention } from "@earendil-works/pi-roam/v1/mentions";
import { ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { Composer, type ComposerHandle, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { createRef } from "react";
import type { GenuiGlobal } from "../host-api.ts";
import { DraftTarget, useDraft } from "../web/composer.tsx";

const session = ids.session("s1");
const conversation = "7" as ConversationKey;
const where = { workspace: session, session, conversation };
const facet = defineFacet((_host, self) => {
	composerPart(self, { slot: "below", part: "probe.draft", component: DraftTarget });
});
let page: PageStandIns;
const sent: unknown[] = [];
const handle = createRef<ComposerHandle>();
function Editor({ name = "one", other = false }: { name?: string; other?: boolean }) {
	return (
		<Composer
			where={other ? { ...where, conversation: "8" as ConversationKey } : where}
			draft={name}
			ref={name === "one" ? handle : undefined}
			send={async (parts) => {
				sent.push(parts);
			}}
			stop={async () => {
				assert.fail("never stop a busy agent");
			}}
		/>
	);
}
function Reply({ items, writable = true }: { items: unknown[]; writable?: boolean }) {
	const { act, feedback } = useDraft(session, conversation, writable);
	const renderer = (globalThis as GenuiGlobal).__superdaoGenui__!;
	return (
		<>
			<renderer.Fence
				drawable="dsh-ui"
				raw={JSON.stringify({ items })}
				settled
				place={undefined}
				fence={{ id: "test", at: 0, index: 0 }}
				act={act}
				openFile={undefined}
				openPanel={undefined}
				onFailed={(error) => {
					throw error;
				}}
			/>
			{feedback}
		</>
	);
}
const button = { type: "button", label: "Approve", action: "opaque" };
beforeEach(async () => {
	sent.length = 0;
	page = await pageStandIns(
		{
			viewport: PHONE,
			builtIns: ["things", "preferences", "transcript", "mentions", "providers"],
			facets: [{ name: "probe", facet }],
		},
		context,
	);
	await import("../renderer/index.tsx");
});
afterEach(() => page.close(context));
const prompt = () => document.querySelector<HTMLElement>("[data-message]")!;
const press = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
it("inserts into the native draft on a phone even when busy; sends only the edited message", async () => {
	page.render(
		<div data-coding-session={session}>
			<Reply items={[button]} />
			<Editor />
		</div>,
	);
	await waitFor(() => assert.ok(document.querySelector("[data-genui-target]")));
	await press("Add to draft: Approve");
	assert.equal(prompt().textContent, "Approve");
	assert.equal(document.activeElement, prompt());
	assert.deepEqual(sent, []);
	handle.current!.insert("after review");
	await page.user.click(document.querySelector<HTMLElement>("[data-composer-send]")!);
	await waitFor(() => assert.deepEqual(sent, [["Approve after review"]]));
});

it("retains selected words at the caret and an existing attachment mention, including on repeat", async () => {
	page.render(
		<div data-coding-session={session}>
			<Reply items={[button]} />
			<Editor />
		</div>,
	);
	await waitFor(() => assert.ok(handle.current));
	const chip = { kind: "mention" as const, type: PartyMention.name, subject: { person: "alex" }, label: "Alex" };
	handle.current!.insert(["Start end", { ...chip, id: "chip" }]);
	await waitFor(() => assert.match(prompt().textContent!, /Start end/));
	prompt().focus();
	const selection = document.getSelection()!;
	selection.setBaseAndExtent(prompt().firstChild!, 0, prompt().firstChild!, 5);
	document.dispatchEvent(new Event("selectionchange"));
	await press("Add to draft: Approve");
	await press("Add to draft: Approve");
	assert.match(prompt().textContent!, /^Start\s*Approve\s*Approve\s*end/);
	assert.deepEqual(sent, []);
	await page.user.click(document.querySelector<HTMLElement>("[data-composer-send]")!);
	await waitFor(() => assert.equal(sent.length, 1));
	const parts = sent[0] as unknown[];
	assert.ok(parts.some((part) => typeof part === "string" && /^Start\n\nApprove/.test(part)));
	assert.deepEqual(
		parts.find((part) => typeof part === "object"),
		chip,
	);
});

it("uses only the matching pane and conversation", async () => {
	page.render(
		<>
			<div data-coding-session={session}>
				<Editor name="first" />
			</div>
			<div data-coding-session={session}>
				<Editor name="main" />
				<div data-subagents-pane={conversation}>
					<Editor name="other" other />
					<Reply items={[button]} />
					<Editor />
				</div>
			</div>
		</>,
	);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-genui-target]").length, 4));
	await press("Add to draft: Approve");
	assert.deepEqual(
		[...document.querySelectorAll("[data-message]")].map((node) => node.textContent),
		["", "", "", "Approve"],
	);
	assert.deepEqual(sent, []);
});
for (const reason of ["ambiguous", "read-only", "different conversation", "editing"]) {
	it(`offers copy instead of editing when ${reason}`, async () => {
		page.render(
			<div data-coding-session={session}>
				<Reply items={[button]} writable={reason !== "read-only"} />
				<Editor other={reason === "different conversation"} />
				{reason === "ambiguous" ? <Editor name="two" /> : null}
			</div>,
		);
		await waitFor(() => assert.ok(handle.current));
		if (reason === "editing") {
			const marker = document.createElement("span");
			marker.hidden = true;
			marker.dataset.editSource = "";
			prompt().closest("[data-composer]")!.append(marker);
		}
		await press("Add to draft: Approve");
		await page.screen.findByRole("button", { name: "Copy reply" });
		assert.ok([...document.querySelectorAll("[data-message]")].every((node) => !node.textContent));
		assert.deepEqual(sent, []);
	});
}

it("keeps choices and replies editable; only the local quiz grades", async () => {
	const items = [
		{
			type: "choices",
			prompt: "Where?",
			items: [{ label: "Paris" }, { label: "Rome" }],
			submit: "Choose",
			action: "place_id",
		},
		{
			type: "quiz",
			question: "Season?",
			action: "season_id",
			options: [{ label: "Spring", correct: true }, { label: "Fall" }],
		},
		{ type: "quiz", question: "Local?", options: [{ label: "A", correct: true }, { label: "B" }] },
	];
	page.render(
		<div data-coding-session={session}>
			<Reply items={items} />
			<Editor />
		</div>,
	);
	await page.user.click(await page.screen.findByRole("radio", { name: "Paris" }));
	await press("Add to draft: Choose");
	assert.equal(prompt().textContent, "Where? Paris");
	assert.equal((page.screen.getByRole("radio", { name: "Paris" }) as HTMLInputElement).checked, true);
	assert.equal(page.screen.queryByText(/submitted|sent/i), null);
	await press("Add to draft: Fall");
	assert.match(prompt().textContent!, /Season\? Fall/);
	assert.equal(page.screen.getByRole("button", { name: "Add to draft: Spring" }).hasAttribute("disabled"), false);
	const previous = prompt().textContent;
	await press("A");
	assert.equal(prompt().textContent, previous);
	assert.equal(page.screen.getByRole("button", { name: "B" }).hasAttribute("disabled"), true);
	assert.deepEqual(sent, []);
});

it("never drafts on blur, keeps form inputs and excludes passwords and hidden fields", async () => {
	const items = [
		{ type: "input", id: "n", label: "Name", action: "auto" },
		{ type: "input", label: "Secret", id: "pwd", inputType: "password", action: "unsafe" },
		{ type: "input", id: "x", label: "Hidden", value: "not visible", when: { field: "n", op: "eq", value: "Other" } },
		{ type: "submit", label: "Book", action: "book_it", groups: ["n"] },
	];
	page.render(
		<div data-coding-session={session}>
			<Reply items={items} />
			<Editor />
		</div>,
	);
	const name = (await page.screen.findByLabelText("Name")) as HTMLInputElement;
	await page.user.type(name, "Ann");
	await page.user.type(page.screen.getByLabelText("Secret"), "sensitive{Enter}");
	await page.user.tab();
	assert.equal(prompt().textContent, "");
	await press("Add to draft: Book");
	assert.equal(prompt().textContent, "Book\nName: Ann");
	assert.equal(name.value, "Ann");
	assert.equal(name.disabled, false);
	assert.deepEqual(sent, []);
});

function PanelReply() {
	const { act, feedback } = useDraft(session, conversation, true);
	const renderer = (globalThis as GenuiGlobal).__superdaoGenui__!;
	const place = `${session}/${conversation}`;
	return (
		<>
			<renderer.Fence
				drawable="dsh-ui"
				raw={JSON.stringify({ panel: true, items: [button] })}
				settled
				place={place}
				fence={{ id: "a:1700000000000", at: 1700000000000, index: 0 }}
				act={act}
				openFile={undefined}
				openPanel={undefined}
				onFailed={(error) => {
					throw error;
				}}
			/>
			<aside data-genui-panel="panel">
				<renderer.Panel place={place} act={act} openFile={undefined} empty={null} />
				{feedback}
			</aside>
		</>
	);
}
it("side panel drafts to its own main pane", async () => {
	page.render(
		<div data-coding-session={session}>
			<PanelReply />
			<Editor />
		</div>,
	);
	await press("Add to draft: Approve");
	assert.equal(prompt().textContent, "Approve");
	assert.deepEqual(sent, []);
});
