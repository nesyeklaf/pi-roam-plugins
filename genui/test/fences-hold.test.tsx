// The fences of an answer, found and drawn on a page: Elanor's real Markdown writes the answer, the real renderer draws
// its blocks, and presses go to a conversation the test plays.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	CodeBlock,
	Markdown,
	type MarkdownCodeBlockProps,
	useMarkdownBlockOpen,
} from "@earendil-works/elanor-markdown/react";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { useSyncExternalStore } from "react";
import { Dismissals } from "../contract.ts";
import type { GenuiGlobal, Renderer } from "../host-api.ts";
import { readCodeBlock } from "../web/code-block.ts";
import { PageFences } from "../web/fences-hold.tsx";

const pi = ids.workspace("pi");
const session = ids.session("s1");
const conversation = "7" as ConversationKey;

/** An answer being written, set by the test. */
let answer = { text: "", writing: true, drawn: true };
const listeners = new Set<() => void>();
const write = (text: string, writing = true, drawn = true) => {
	answer = { text, writing, drawn };
	for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

function AnswerCodeBlock(props: MarkdownCodeBlockProps) {
	return <CodeBlock {...props} language={useMarkdownBlockOpen() ? null : props.language} />;
}
const components = { codeBlock: AnswerCodeBlock };

/** A transcript's answer, as the coding app frames it. */
function Transcript({ load, detached }: { readonly load: () => Promise<Renderer>; detached?: boolean }) {
	const { text, writing, drawn } = useSyncExternalStore(subscribe, () => answer);
	return (
		<>
			<div data-coding-session={detached ? undefined : session}>
				<div data-subagents-pane={conversation}>
					<div data-row-key="a:1700000000000">
						<article data-transcript-answer={writing ? "note" : "final"}>
							<Markdown components={components} text={text} writing={writing} />
						</article>
					</div>
				</div>
			</div>
			{drawn ? <PageFences load={load} /> : null}
		</>
	);
}

let page: PageStandIns;
let sent: { parts: readonly unknown[]; requestId: string }[];
/** What the reader may do in the conversation, read as the page holds it. */
let granted: ("read" | "send")[];

async function renderer(): Promise<Renderer> {
	await import("../renderer/index.tsx");
	return (globalThis as GenuiGlobal).__superdaoGenui__!;
}

beforeEach(async () => {
	sent = [];
	write("");
	granted = ["read", "send"];
	page = await open();
});
afterEach(() => page.close(context));

/** A member no case calls. */
const refused = async () => {
	throw new Error("not in this test");
};

function open(options: { readonly expectErrors?: string } = {}): Promise<PageStandIns> {
	return pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [{ workspace: session, kind: ids.kind("pi.sessions.session"), name: "Work" }],
			},
			serve: [
				{
					serve: (host) =>
						host.serve(
							Dismissals,
							() => ({ dismissed: constant({ rows: [], moreAfter: false }), set: refused }),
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
									entries: refused,
									image: refused,
									withdraw: refused,
									take: refused,
									submit: async (args: { parts: readonly unknown[]; requestId: string }) => {
										sent.push(args);
										return null;
									},
								}) as never,
							{ admit: () => constant(allow({ granted })) } as never,
						),
				},
			],
			builtIns: ["things"],
			address: "/",
			...options,
		},
		context,
	);
}

const block = () =>
	document.querySelector<HTMLElement>("article > * [data-code-snippet], article [data-code-snippet]")!;
const place = () => document.querySelector<HTMLElement>("[data-genui-fence]");
const SPEC =
	'{"items":[{"type":"callout","content":"All good"},{"type":"button","label":"Approve","action":"approve"}]}';

/** Reads the installed Elanor's real block: one that keeps these props elsewhere fails here before it reaches a page. */
it("reads a block's text, language and end, from its first line to the finished answer", async () => {
	page.render(<Transcript load={renderer} />);
	const read = async (text: string, writing: boolean) => {
		write(text, writing, false);
		await waitFor(() => assert.ok(block() !== null));
		await new Promise((resolve) => setTimeout(resolve, 20));
		return readCodeBlock(block());
	};
	const whole = { raw: '{"items":[]}', language: "dsh-ui", open: false };
	assert.deepEqual(await read('A:\n\n```dsh-ui\n{"items"', true), { raw: '{"items"', language: "dsh-ui", open: true });
	assert.deepEqual(await read('A:\n\n```dsh-ui\n{"items":[]}\n```\n\nMore', true), whole);
	assert.deepEqual(await read('A:\n\n```dsh-ui\n{"items":[]}\n```', false), whole);
});

describe("a fence", () => {
	it("never shows its code from its first character to the finished answer, and draws in its place", async () => {
		page.render(<Transcript load={renderer} />);
		for (let end = 1; end <= SPEC.length; end += 7) {
			write(`Look:\n\n\`\`\`dsh-ui\n${SPEC.slice(0, end)}`);
			await waitFor(() => assert.equal(block().style.display, "none"));
		}
		write(`Look:\n\n\`\`\`dsh-ui\n${SPEC}\n\`\`\`\n\nDone.`, false);
		await page.screen.findByRole("button", { name: "Add to draft: Approve" });
		assert.equal(block().style.display, "none");
		assert.equal(place()?.nextElementSibling === block(), true);
		assert.deepEqual(page.errors, []);
	});

	for (const writable of [true, false, "detached"]) {
		it(`offers copy, not delivery, without a composer (Send: ${writable})`, async () => {
			if (!writable) granted = ["read"];
			page.render(<Transcript load={renderer} detached={writable === "detached"} />);
			write(`\`\`\`dsh-ui\n${SPEC}\n\`\`\``, false);
			const approve = await page.screen.findByRole("button", { name: "Add to draft: Approve" });
			await page.user.click(approve);
			const button = await page.screen.findByRole("button", { name: "Copy reply" });
			assert.equal((page.screen.getByLabelText("Reply to copy") as HTMLTextAreaElement).value, "Approve");
			assert.equal(sent.length, 0);
			await page.user.click(button);
			assert.equal(sent.length, 0);
		});
	}

	it("leaves the code, and says why, when the body can't be drawn", async () => {
		page.render(<Transcript load={renderer} />);
		write('```dsh-ui\n{"items":[{"type":"frobnicate"}]}\n```', false);
		await page.screen.findByText(/unknown type 'frobnicate'/);
		assert.equal(block().style.display, "");
	});

	it("leaves the code when the renderer doesn't load", async () => {
		page.render(<Transcript load={() => Promise.reject(new Error("offline"))} />);
		write(`\`\`\`dsh-ui\n${SPEC}\n\`\`\``, false);
		await waitFor(() => assert.ok(block() !== null && block().style.display === "" && place() === null));
	});

	it("leaves other languages and the page as they were, and takes everything back when it goes", async () => {
		page.render(<Transcript load={renderer} />);
		write('```json\n{"items":[{"type":"text","content":"x"}]}\n```', false);
		await waitFor(() => assert.ok(block() !== null));
		assert.ok(place() === null);
		write(`\`\`\`dsh-ui\n${SPEC}\n\`\`\``, false);
		await page.screen.findByRole("button", { name: "Add to draft: Approve" });
		write(answer.text, false, false);
		await waitFor(() => assert.ok(place() === null && block().style.display === ""));
	});

	it("keeps the code when a drawing throws", async () => {
		await page.close(context);
		page = await open({ expectErrors: "the drawing throws" });
		const real = await renderer();
		const Fence = () => {
			throw new Error("broken drawing");
		};
		page.render(<Transcript load={async () => ({ ...real, Fence })} />);
		write(`\`\`\`dsh-ui\n${SPEC}\n\`\`\``, false);
		await page.screen.findByText(/broken drawing/);
		assert.equal(block().style.display, "");
	});
});
