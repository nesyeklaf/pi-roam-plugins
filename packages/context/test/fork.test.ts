import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const src = fileURLToPath(new URL("../", import.meta.url));
const script = (code: string) => fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
const done = () => fauxAssistantMessage([fauxText("ok")]);
const tool = (name: string) => `await tools.roamkit__context__tools__history_${name}`;

it("searches and reads only the calling conversation's branch, not a sibling fork or later parent entries", async (test) => {
	const ROOT = mkdtempSync(join(tmpdir(), "context-fork-"));
	test.after(() => rmSync(ROOT, { recursive: true, force: true }));
	cpSync(src, ROOT, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	const t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [ROOT] }, ctx);
		try {
			const root = await (await h.harness(ctx)).durable.root(ctx);
			type Conversation = typeof root;
			/** Runs one script in `conversation`; the text of its result. */
			const run = async (conversation: Conversation, code: string) => {
				h.respond([script(code), done()]);
				const submitted = await conversation.submit({ type: "input", content: "Run" }, ctx);
				assert.equal((await submitted.wait(ctx)).status, "done");
				const last = (await conversation.context(ctx)).messages.findLast((m) => m.role === "toolResult");
				assert.ok(last && last.role === "toolResult");
				const text = last.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
				assert.equal(last.isError, false, text);
				return text.slice(text.indexOf("Output:\n") + 8).trim();
			};
			const find = async (conversation: Conversation, word: string) =>
				run(conversation, `return ${tool("search")}({query:'${word}'})`);
			const idOf = async (conversation: Conversation, word: string) => {
				const id = (await find(conversation, word)).match(/history_read entryId=([\d.]+)/)?.[1];
				assert.ok(id, word);
				return id;
			};
			const read = (conversation: Conversation, id: string) =>
				run(conversation, `return ${tool("read")}({entryId:'${id}'})`);

			await run(root, "return 'sharedword'");
			const at = (await root.context(ctx)).entries.at(-1)!.id;
			const fork = () => root.fork(at, { ownership: { kind: "ownerless" } }, ctx);
			const [left, right] = [await fork(), await fork()];
			await run(root, "return 'parentword'");
			await run(left, "return 'leftword'");
			await run(right, "return 'rightword'");

			const branches: [Conversation, string][] = [
				[root, "parentword"],
				[left, "leftword"],
				[right, "rightword"],
			];
			const ids = new Map<string, string>();
			for (const [conversation, own] of branches) ids.set(own, await idOf(conversation, own));
			const shared = await idOf(root, "sharedword");
			for (const [conversation, own] of branches) {
				assert.match(await read(conversation, shared), /sharedword/, "history before the fork point is shared");
				for (const [, other] of branches) {
					if (other === own) continue;
					assert.match(await find(conversation, other), /^No match/, `${own} must not find ${other}`);
					const foreign = await read(conversation, ids.get(other)!);
					assert.equal(foreign, `Entry "${ids.get(other)}" not found in the session log.`);
				}
			}

			// A conversation of its own, as a subagent has: no ancestry, so nothing of the others.
			const alone = await (await h.harness(ctx)).durable.createConversation(
				{ ownership: { kind: "ownerless" } },
				ctx,
			);
			await alone.configure({ model: (await root.agent(ctx)).model! }, ctx);
			assert.match(await find(alone, "sharedword"), /^No match/);
			assert.equal(await read(alone, shared), `Entry "${shared}" not found in the session log.`);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
