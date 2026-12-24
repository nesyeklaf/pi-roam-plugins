import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { type FauxResponseStep, fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import type { ChapterCard, HandoffCut } from "../src/types.ts";

const SRC = fileURLToPath(new URL("../", import.meta.url));
const CARD = "SYNTHETIC-CHAPTER-CARD: the first turns are archived.";

it("writes a chapter card in the background and hands it off after a worker restart", async (test) => {
	// The engine reads its thresholds from the home folder: a synthetic one, so a short session is a long one.
	// Each test file has its own process, so the environment needs no restore.
	const home = mkdtempSync(join(tmpdir(), "context-cycle-"));
	process.env.HOME = process.env.USERPROFILE = home;
	test.after(() => rmSync(home, { recursive: true, force: true }));
	mkdirSync(join(home, ".pi", "agent"), { recursive: true });
	const ROOT = join(home, "plugin");
	cpSync(SRC, ROOT, { recursive: true, filter: (f) => !f.endsWith("node_modules") && !f.endsWith(".git") });
	writeFileSync(
		join(home, ".pi", "agent", "pi-context.json"),
		JSON.stringify({
			defaultMaxContextTokens: 40_000,
			tailTokens: 500,
			tailTurns: 1,
			historianStartRatio: 0.35,
			historianSwapRatio: 0.7,
			historian: { chunkTokens: 4_000 },
		}),
	);
	const t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(t, { plugins: [ROOT] }, ctx);
		try {
			let historianCalls = 0;
			let request = "";
			const model: FauxResponseStep = (context) => {
				const sent = JSON.stringify(context);
				if (sent.includes("You write one chapter card")) {
					historianCalls++;
					return fauxAssistantMessage([fauxText(CARD)]);
				}
				request = sent;
				return fauxAssistantMessage([fauxText("ok")]);
			};
			let turns = 0;
			const turn = async () => {
				h.respond(Array.from({ length: 20 }, () => model));
				const text = `synthetic turn ${++turns}. ${"lorem ipsum ".repeat(700)}`;
				assert.equal((await h.ask(text, ctx)).status, "done");
			};
			const records = async <T>(kind: string) => {
				const conv = await (await h.harness(ctx)).durable.root(ctx);
				const view = await conv.context(ctx);
				return view.entries.filter((e) => e.kind === `roamkit.context.${kind}`).map((e) => e.data as unknown as T);
			};
			const cards = () => records<ChapterCard>("chapter");
			const handoffs = async () => (await records<HandoffCut>("cut")).filter((c) => c.kind === "handoff");

			while ((await cards()).length === 0) {
				assert.ok(turns < 30, `no chapter card after ${turns} turns, ${historianCalls} historian calls`);
				await turn();
				for (let i = 0; i < 25 && (await cards()).length === 0; i++) await delay(20);
			}
			const card = (await cards())[0];
			// Its long turns are clipped in the historian prompt, which the card says.
			assert.ok(card.text.startsWith(`${CARD}\nPartly covered, entryId `), card.text);
			assert.ok(historianCalls > 0);
			assert.deepEqual(await handoffs(), [], "the handoff must come after the restart");
			assert.ok(!request.includes(CARD));

			await h.restart(ctx);
			assert.deepEqual((await cards())[0], card);
			const before = turns;
			while ((await handoffs()).length === 0) {
				assert.ok(turns < before + 30, "no handoff");
				await turn();
			}
			const handoff = (await handoffs())[0];
			assert.ok(handoff.chapterIds.includes(card.id));
			assert.ok(handoff.handoffText.includes(CARD));
			assert.ok(request.includes(CARD), "the model request holds the card");
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await t.close(ctx);
	}
});
