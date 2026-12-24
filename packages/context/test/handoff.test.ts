// What the final request holds after a handoff, with a working historian (swap) and without one (fallback).
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import {
	type FauxResponseFactory,
	fauxAssistantMessage,
	fauxText,
	type Message,
} from "@earendil-works/pi-roam/v1/worker";
import { resolveConfig } from "../src/policy.ts";
import type { ChapterCard } from "../src/types.ts";
import { advance, loadScope, render } from "../src/view.ts";
import { contextOf } from "./fixtures.ts";

const home = mkdtempSync(join(tmpdir(), "context-handoff-"));
after(() => rmSync(home, { recursive: true, force: true }));

const model = { id: "claude-test", provider: "opaque-roam-key", contextWindow: 1_000_000 };
const small = resolveConfig({ maxContextTokens: 24_000, tailTokens: 500, tailTurns: 1 });
const long = "earlier work ".repeat(1_000);
let clock = 0;
const user = (content: string): Message => ({ role: "user", timestamp: ++clock, content });
const assistant = (text: string, call?: { id: string; name: string; arguments: Record<string, string> }) =>
	({
		role: "assistant",
		timestamp: ++clock,
		content: [{ type: "text", text }, ...(call ? [{ type: "toolCall", ...call }] : [])],
	}) as Message;
const result = (toolCallId: string, toolName: string, text: string, isError = false): Message => ({
	role: "toolResult",
	content: [{ type: "text", text }],
	toolCallId,
	toolName,
	timestamp: ++clock,
	isError,
});
const messages = [
	user("goal: serve the app on port 7"),
	assistant("The port is set in the server.", { id: "e1", name: "edit", arguments: { path: "src/server.ts" } }),
	result("e1", "edit", "edited"),
	assistant(long),
	user("correction: use port 8, not 7"),
	assistant("", { id: "t1", name: "bash", arguments: { command: "npm test port" } }),
	result("t1", "bash", "port test failed: expected 8", true),
	assistant("Port changed to 8; the port test is still open."),
	...Array.from({ length: 6 }, () => assistant(long)),
	user("continue"),
];
const scope = () => ({
	...loadScope(contextOf(messages), messages, model, small, false),
	notebook: { content: "note: the port comes from src/server.ts", bytes: 40, updatedAt: 1 },
});
const card = (from: number, to: number, text: string): ChapterCard => ({
	version: 2,
	id: `card-${from}`,
	fromEntryId: String(from),
	toEntryId: String(to),
	text,
	tokens: 20,
	modelKey: "p/m",
	timestamp: 1,
});

/** The outgoing request after the one handoff that `chapters` allow, as one string. */
function request(chapters: readonly ChapterCard[], trigger: string) {
	const { view, added } = advance({ ...scope(), chapters: [...chapters] }, 1);
	assert.deepEqual(
		added.map((cut) => cut.trigger),
		[trigger],
	);
	const out = render(messages, view);
	assert.equal(out[0]?.role, "user");
	const all = out
		.map((m) => ("content" in m ? m.content : ""))
		.map((c) => (typeof c === "string" ? c : JSON.stringify(c)));
	return { handoff: all[0] ?? "", all: all.join("\n") };
}
/** The unfinished test is the failed run: the one record of open work that needs no summary. */
function assertContinuity({ handoff, all }: { handoff: string; all: string }) {
	assert.match(all, /goal: serve the app on port 7/);
	assert.match(all, /correction: use port 8, not 7/);
	assert.match(all, /port test failed: expected 8/);
	assert.match(handoff, /newest user message, here or below, wins over older messages, the notebook and summaries/);
	assert.match(handoff, /note: the port comes from src\/server\.ts/);
	assert.match(handoff, /## Files modified\nsrc\/server\.ts/);
}

it("keeps the task in the request without a historian and names what nothing summarizes", () => {
	const sent = request([], "fallback-cut");
	assertContinuity(sent);
	assert.match(sent.handoff, /## Tool errors not seen resolved, excerpts\n<excerpt entryId="7"/);
	assert.match(
		sent.handoff,
		/not summarized here, by entryId\n1 to 1\d: user "goal: serve the app on port 7"; reply "[^\n]*; files src\/server\.ts\n/,
	);
});

it("keeps the task in the request behind a chapter that the user has since corrected", () => {
	const sent = request([card(1, 4, "- the server runs on port 7 (2)")], "swap-handoff");
	assertContinuity(sent);
	assert.match(sent.handoff, /## Chapter 1 to 4 \(summary by p\/m, not verbatim\)\n- the server runs on port 7/);
	assert.doesNotMatch(sent.handoff, /not summarized here/);
});

// The same through Roam: the installed plugin, a scripted provider, and the requests that provider received.
for (const historian of ["working", "failing", "reporting"] as const) {
	const sends = historian === "reporting" ? "replaces a finished step" : "sends a handoff with the task";
	it(`${sends} through Roam, with a ${historian} historian`, async () => {
		const agent = join(home, historian, ".pi", "agent");
		mkdirSync(agent, { recursive: true });
		const config = { maxContextTokens: 40_000, tailTokens: 1_000, tailTurns: 1, historian: { chunkTokens: 8_000 } };
		writeFileSync(join(agent, "pi-context.json"), JSON.stringify(config));
		const env = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
		process.env.HOME = process.env.USERPROFILE = join(home, historian);
		// Roam loads a plugin only from a folder of its own.
		const root = join(home, historian, "plugin");
		const src = fileURLToPath(new URL("../", import.meta.url));
		cpSync(src, root, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
		const t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
		try {
			const h = await testHarness(t, { plugins: [root] }, ctx);
			try {
				const sent: (readonly Message[])[] = [];
				let chapterCalls = 0;
				const step: FauxResponseFactory = (context) => {
					// The provider receives the system prompt as a message.
					if (JSON.stringify(context).includes("You write one chapter card")) {
						chapterCalls++;
						if (historian === "reporting") {
							const ids = [...JSON.stringify(context).matchAll(/<entry id=\\"([\d.]+)\\"/g)].map((m) => m[1]);
							const step = { title: "port", state: "completed", from: ids[0], to: ids.at(-1) };
							const block = `\`\`\`pi-context-steps\n${JSON.stringify([step])}\n\`\`\``;
							return fauxAssistantMessage([fauxText(`- the server runs on port 7 (1)\n${block}`)]);
						}
						return historian === "working"
							? fauxAssistantMessage([fauxText("- the server runs on port 7 (1)")])
							: fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 overloaded" });
					}
					sent.push(structuredClone(context.messages));
					return fauxAssistantMessage([fauxText(`the port test is still open. ${"z".repeat(30_000)}`)]);
				};
				h.respond(Array.from({ length: 40 }, () => step));
				const conv = await (await h.harness(ctx)).durable.root(ctx);
				const saved = async () => {
					const { items } = await conv.entries({ order: "ascending" }, 256, undefined, ctx);
					return items.filter((row) => row.kind === "roamkit.context.chapter").length;
				};
				const marker = historian === "reporting" ? "[pi-context step]" : "[pi-context handoff]";
				const handoff = () => {
					const found = sent.at(-1)?.find((m) => JSON.stringify(m).includes(marker));
					return found && "content" in found && typeof found.content === "string" ? found.content : "";
				};
				const turns = ["continue", "go on", "next", "more", "again"];
				const inputs = ["goal: serve the app on port 7", "correction: use port 8, not 7", ...turns];
				for (const [i, input] of inputs.entries()) {
					assert.equal((await h.ask(input, ctx)).status, "done");
					// The second answer passes the historian start. Its call runs in the background.
					if (i === 2 && historian !== "failing")
						for (let wait = 0; wait < 100 && !(await saved()); wait++)
							await new Promise((resolve) => setTimeout(resolve, 50));
					if (handoff()) break;
				}
				const text = handoff();
				assert.ok(text, "no handoff was sent");
				const all = JSON.stringify(sent.at(-1));
				assert.match(all, /goal: serve the app on port 7/);
				assert.match(all, /use port 8, not 7/);
				assert.match(all, /the port test is still open/);
				assert.ok(chapterCalls > 0);
				if (historian === "reporting") {
					const { items } = await conv.entries({ order: "ascending" }, 256, undefined, ctx);
					assert.ok(items.some((row) => row.kind === "roamkit.context.replacement"));
					assert.match(text, /finished work left this view[\s\S]*## Chapter [\s\S]*- the server runs on port 7/);
					// Read back from the log, the next request holds the same text.
					assert.equal((await h.ask("and then", ctx)).status, "done");
					assert.ok(sent.at(-1)?.some((m) => "content" in m && m.content === text));
					assert.deepEqual(h.errors, []);
					return;
				}
				if (historian === "working")
					assert.match(text, /## Chapter [\d.]+ to [\d.]+ [^\n]*\n- the server runs on port 7/);
				else assert.match(text, /not summarized here, by entryId\n[\d.]+ to [\d.]+: user "goal: serve the app/);
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(ctx);
			}
		} finally {
			await t.close(ctx);
			Object.assign(process.env, env);
		}
	});
}
