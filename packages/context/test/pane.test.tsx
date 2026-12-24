import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { createElement } from "react";
import { EntryRenderers } from "../../../node_modules/@earendil-works/pi-roam/plugins/transcript/contract.web.ts";
import { Inspector, type Status, Stop } from "../own.ts";
import type { HistorianEvent } from "../src/diagnostics.ts";
import web, { Pane } from "../web.tsx";

const event = (type: HistorianEvent["type"], data: Partial<HistorianEvent>): HistorianEvent => ({
	type,
	at: 0,
	fromEntryId: "1",
	toEntryId: "2",
	modelKey: "p/m",
	attempt: 1,
	...data,
});

it("shows the request budget and undoes the selected cut for the bound conversation", { timeout: 15000 }, async () => {
	const session = ids.session("session-a");
	const conversation = ids.conversation("1");
	const status: Status = {
		model: "gpt-test",
		max: 252000,
		tokens: { total: 41000, system: 10000, user: 20000, assistant: 10000, other: 0, toolResults: 1000 },
		samples: 3,
		ratio: 0.28,
		hidden: 1,
		ids: ["1"],
		cuts: [{ id: "one", trigger: "cold-prune", before: 85000, after: 41000, undone: false }],
		chapters: 0,
		bytes: 0,
		running: false,
		warning: "",
		historian: {
			since: Date.UTC(2026, 0, 2, 12),
			candidates: 2,
			used: 1,
			budget: {
				version: 1,
				attempts: 3,
				inputTokens: 900,
				outputTokens: 80,
				failures: 1,
				retryAt: Date.now() + 3_600_000,
				pausedBy: "cancelled",
			},
			events: [
				event("start", { inputTokens: 500, outputTokens: 1800 }),
				event("failed", { errorClass: "timeout", durationMs: 2100 }),
				event("response", { inputTokens: 400, outputTokens: 80, durationMs: 900 }),
			],
		},
	};
	let undone = "";
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "harness"],
			facets: [{ name: "roamkit.context", facet: web }],
			serve: [
				{
					session,
					serve: (host) => {
						host.serve(
							Inspector,
							() => ({
								report: async () => status,
								undo: async (args) => {
									undone = `${args.conversation}:${args.id}`;
									return { ...status, cuts: [{ ...status.cuts[0], undone: true }] };
								},
							}),
							{ admit: () => constant(allow({ granted: ["configure"] })) },
						);
					},
				},
			],
		},
		ctx,
	);
	try {
		page.render(<Pane session={session} conversation={conversation} />);
		await page.screen.findByText("gpt-test");
		const text = document.body.textContent ?? "";
		assert.match(text, /Calls3Reported usage900 in · 80 out/);
		assert.match(text, /Counted since[^A-Z]*2026/);
		assert.match(text, /Failures in a row1Paused until.*Paused becauseCalls were cancelled repeatedly/);
		assert.match(text, /candidates2Chapters used in answered requests1/);
		assert.match(text, /p\/m · Attempt 1 · 2\.1 sUsage not reported/);
		assert.match(text, /Failed · Time limit reached/);
		assert.match(text, /Reserved: 500 in · 1[.,]800 out/);
		assert.match(text, /Actual: 400 in · 80 out/);
		assert.equal(page.screen.getByRole("progressbar").getAttribute("max"), "252000");
		await page.user.click(await page.screen.findByRole("button", { name: "Undo" }));
		await page.screen.findByText("Restored");
		assert.equal(undone, "1:one");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("shows why a request was not sent, in the transcript row and in the Inspector", { timeout: 15000 }, async () => {
	const session = ids.session("session-a");
	const conversation = ids.conversation("1");
	const status: Status = {
		historian: {
			candidates: 0,
			used: 0,
			off: "stored-models",
			budget: { version: 1, attempts: 0, inputTokens: 0, outputTokens: 0, failures: 0, retryAt: 0 },
			events: [],
		},
		stop: "summary-failed",
		model: "gpt-test",
		max: 0,
		tokens: { total: 0, system: 0, user: 0, assistant: 0, other: 0, toolResults: 0 },
		samples: 0,
		ratio: 0.28,
		hidden: 0,
		ids: [],
		cuts: [],
		chapters: 0,
		bytes: 0,
		running: false,
		warning: "",
	};
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "harness"],
			facets: [{ name: "roamkit.context", facet: web }],
			serve: [
				{
					session,
					serve: (host) => {
						host.serve(Inspector, () => ({ report: async () => status, undo: async () => status }), {
							admit: () => constant(allow({ granted: ["configure"] })),
						});
					},
				},
			],
		},
		ctx,
	);
	/** Draws the entry as the transcript's row does: by the renderer registered for its kind. */
	function Row() {
		const Render = useRegistry(EntryRenderers)?.get(Stop.kind)?.value.component;
		const data = { version: 2, timestamp: 0, reason: "too-large" };
		return Render ? createElement(Render, { entry: { kind: Stop.kind, data } } as never) : null;
	}
	try {
		page.render(
			<>
				<Row />
				<Pane session={session} conversation={conversation} />
			</>,
		);
		await page.screen.findByText(/it is too large for the model.*Save large text as a file/);
		await page.screen.findByText(/the summary that would have made it fit failed/);
		await page.screen.findByText(/historian is off: the model list in the settings is unreadable or invalid/);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
