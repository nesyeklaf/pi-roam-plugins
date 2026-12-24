import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, forbidden } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { type Dismissal, Dismissals, type PromptId } from "../contract.ts";
import type { FenceProps, GenuiGlobal, Renderer } from "../host-api.ts";
import { applyPanelOperation, clearSessionPanel, getPanelSource } from "../original/src/client/panel-store.ts";
import { interactive } from "../renderer/interactive.ts";
import { DismissedList, PromptFrame } from "../web/dismissal.tsx";
import { PageFences } from "../web/fences-hold.tsx";

const session = ids.session("session");
const conversation = ids.conversation("2");
const place = `${session}/${conversation}`;
const button = { type: "button", action: "approve", label: "Approve" } as const;
const quiz = { type: "quiz" as const, question: "Choose", options: [{ label: "Yes", correct: true }, { label: "No" }] };
const spec = JSON.stringify({ items: [button] });
const writes: (PromptId & { dismissed: boolean })[] = [];
let reject = false;
let submissions = 0;
let drafts = 0;
let page: PageStandIns;
let renderer: Renderer;

beforeEach(async () => {
	writes.length = 0;
	reject = false;
	submissions = 0;
	drafts = 0;
	const list = standInValue({ rows: [] as Dismissal[], moreAfter: false });
	page = await pageStandIns(
		{
			address: "/",
			builtIns: ["things"],
			tree: {
				workspace: ids.workspace("pi"),
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [{ workspace: session, kind: ids.kind("pi.sessions.session"), name: "Session" }],
			},
			serve: [
				{
					serve: (host) =>
						host.serve(
							Dismissals,
							(_params, _principal, _admitted, self) => ({
								dismissed: list.watch(self),
								set: async (args) => {
									writes.push(args);
									if (reject) throw forbidden("cannot save");
									const { dismissed, ...id } = args;
									list.set({ rows: dismissed ? [{ ...id, at: ids.epochMs(10) }] : [], moreAfter: false });
									return null;
								},
							}),
							{ admit: () => constant(allow({ person: ids.person("viewer") })) },
						),
				},
				{
					session,
					serve: (host) =>
						host.serve(
							AgentConversation,
							() =>
								({
									view: () => constant(null),
									returned: () => constant([]),
									submit: async () => {
										submissions++;
										return null;
									},
									entries: async () => null,
									image: async () => null,
									withdraw: async () => null,
									take: async () => null,
								}) as never,
							{ admit: () => constant(allow({ granted: ["read", "send"] })) } as never,
						),
				},
			],
		},
		context,
	);
	await import("../renderer/index.tsx");
	renderer = (globalThis as GenuiGlobal).__superdaoGenui__!;
});
afterEach(async () => {
	try {
		assert.equal(submissions, 0);
		assert.equal(drafts, 0);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

const frame: FenceProps["frame"] = (drawing, prompt) => (
	<PromptFrame session={session} conversation={conversation} prompt={prompt}>
		{drawing}
	</PromptFrame>
);
const act = () => {
	drafts++;
};
const dismissButtons = () => page.screen.queryAllByRole("button", { name: /Dismiss this prompt/ });
const restores = () =>
	page.screen.queryAllByRole("button", { name: "Show again" }).filter((button) => !button.closest("details"));

it("classifies renderer slots, including local quiz, nested prompts and action-only controls, never chart data", () => {
	assert.equal(interactive({ items: [quiz] }), true);
	assert.equal(interactive({ items: [{ type: "choices", items: [{ label: "One" }, { label: "Two" }] }] }), true);
	assert.equal(interactive({ items: [{ type: "card", items: [{ type: "submit", label: "Done" }] }] }), true);
	assert.equal(
		interactive({ items: [{ type: "tabs", tabs: [{ label: "A", items: [{ type: "input", action: "say" }] }] }] }),
		true,
	);
	assert.equal(
		interactive({ items: [{ type: "entity-card", name: "A", actions: [{ label: "Go", action: "go" }] }] }),
		true,
	);
	assert.equal(
		interactive({
			items: [
				{ type: "chart", data: [{ label: "quiz", value: 42 }] },
				{ type: "table", columns: ["action"], rows: [["submit"]] },
				{ type: "input" },
			],
		}),
		false,
	);
});

it("collapses duplicate portals only for a stable answer, ordinal and revision; restores from the panel list", async () => {
	const portal = (
		<div data-row-key="a:1700000000000">
			<article data-transcript-answer="note">
				<div data-code-snippet="">
					<code>{spec}</code>
				</div>
				<div data-code-snippet="">
					<code>{spec}</code>
				</div>
			</article>
		</div>
	);
	page.render(
		<>
			<div data-coding-session={session}>
				<div data-subagents-pane={conversation}>
					{portal}
					{portal}
				</div>
			</div>
			<PageFences load={async () => renderer} />
			<DismissedList session={session} />
		</>,
	);
	// Even a complete JSON prefix is not a stable fence when its language/open props are unknown.
	await waitFor(() => assert.equal(page.screen.queryAllByRole("button", { name: /Approve/ }).length, 4));
	assert.equal(dismissButtons().length, 0);
	for (const article of document.querySelectorAll<HTMLElement>("[data-transcript-answer]"))
		article.dataset.transcriptAnswer = "final";
	await waitFor(() => assert.equal(dismissButtons().length, 4));
	const first = dismissButtons()[0]!;
	assert.equal(first.getAttribute("type"), "button");
	first.focus();
	await page.user.keyboard("{Enter}");
	await waitFor(() => assert.equal(restores().length, 2));
	assert.equal(dismissButtons().length, 2);
	assert.equal(page.screen.queryAllByRole("button", { name: /Approve/ }).length, 2);
	assert.equal(writes.length, 1);
	assert.deepEqual(writes[0], {
		conversation,
		source: "a:1700000000000:0",
		revision: writes[0]!.revision,
		dismissed: true,
	});
	assert.match(writes[0]!.revision, /^[a-f0-9]{64}$/);
	const row = document.querySelector<HTMLElement>("[data-row-key]")!;
	row.dataset.rowKey = "a:1700000000001";
	await waitFor(() => assert.equal(dismissButtons().length, 3));
	row.dataset.rowKey = "a:1700000000000";
	row.querySelector("code")!.textContent = spec.replace("Approve", "Review");
	await page.screen.findByRole("button", { name: /Review/ });
	await waitFor(() => assert.equal(dismissButtons().length, 3));
	row.dataset.rowKey = "unstable";
	await waitFor(() => assert.equal(dismissButtons().length, 1));
	const list = document.querySelector<HTMLDetailsElement>("[data-genui-dismissed]")!;
	list.open = true;
	await page.user.click(list.querySelector("button")!);
	await waitFor(() => assert.equal(restores().length, 0));
	assert.deepEqual(writes[1], { ...writes[0], dismissed: false });
	assert.equal(page.screen.queryByLabelText("Reply to copy"), null);
});

it("does not draft on field blur or form submission, retains unsent text, and recovers from rejected writes", async () => {
	let submitted = false;
	const raw = JSON.stringify({ items: [{ type: "input", action: "save", label: "Note" }] });
	page.render(
		<form
			onSubmit={(event) => {
				event.preventDefault();
				submitted = true;
			}}
		>
			<renderer.Fence
				drawable="dsh-ui"
				fence={{ id: "a:42", at: 42, index: 0 }}
				raw={raw}
				settled={true}
				act={act}
				frame={frame}
				openFile={undefined}
				openPanel={undefined}
				place={place}
				onFailed={(error) => {
					throw error;
				}}
			/>
		</form>,
	);
	await waitFor(() => assert.equal(dismissButtons().length, 1));
	const note = page.screen.getByRole("textbox");
	await page.user.type(note, "Keep");
	reject = true;
	await page.user.click(dismissButtons()[0]!);
	await waitFor(() => assert.equal(writes.length, 1));
	await waitFor(() => assert.equal((dismissButtons()[0] as HTMLButtonElement).disabled, false));
	assert.equal(restores().length, 0);
	assert.ok(page.screen.getByRole("alert").textContent);
	reject = false;
	await page.user.dblClick(dismissButtons()[0]!);
	await waitFor(() => assert.equal(restores().length, 1));
	assert.equal(page.screen.queryByRole("textbox"), null);
	assert.equal(page.screen.queryByRole("alert"), null);
	assert.equal(writes.length, 2);
	await page.user.click(restores()[0]!);
	await waitFor(() => assert.equal(dismissButtons().length, 1));
	assert.equal((page.screen.getByRole("textbox") as HTMLInputElement).value, "Keep");
	assert.equal(submitted, false);
});

it("a panel uses the latest accepted source, survives rehydration and reveals a newer identically worded quiz", async () => {
	const put = (at: number) =>
		applyPanelOperation(place, {
			sourceId: `a:${at}:0`,
			order: [at, 0, 0],
			mode: "replace",
			spec: { panel: true, items: [quiz] },
		});
	assert.equal(put(71), "accepted");
	clearSessionPanel(place);
	assert.equal(getPanelSource(place), "a:71:0");
	page.render(<renderer.Panel place={place} frame={frame} act={act} openFile={undefined} empty={null} />);
	await waitFor(() => assert.equal(dismissButtons().length, 1));
	await page.user.click(dismissButtons()[0]!);
	await waitFor(() => assert.equal(restores().length, 1));
	assert.equal(writes[0]?.source, "a:71:0");
	assert.equal(put(72), "accepted");
	await waitFor(() => assert.equal(dismissButtons().length, 1));
	assert.equal(restores().length, 0);
});
