import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { createElement } from "react";
import { EntryRenderers } from "../../../node_modules/@earendil-works/pi-roam/plugins/transcript/contract.web.ts";
import { Inspector, type Rule, type Rules, type Status, Stop } from "../own.ts";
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

/** A stand-in for the rule methods: a limit of 40 tokens, one token per four characters. */
function ruleStandIn(initial: Rule[] = []) {
	let rules = [...initial];
	let next = 0;
	const calls: string[] = [];
	const size = (list: Rule[]) => list.reduce((n, rule) => n + Math.ceil(rule.text.length / 4), 0);
	const list = (): Rules => ({ rules, used: size(rules), limit: 40 });
	const change = (to: Rule[]) => {
		if (size(to) > 40) return { ...list(), rejected: "full" as const };
		rules = to;
		return list();
	};
	return {
		calls,
		methods: {
			rules: async () => list(),
			addRule: async ({ conversation, text }: { conversation: string; text: string }) => {
				calls.push(`add ${conversation} ${text}`);
				return change([...rules, { id: `new-${++next}`, text, author: "user" }]);
			},
			editRule: async ({ id, text }: { id: string; text: string }) => {
				calls.push(`edit ${id} ${text}`);
				if (!rules.some((rule) => rule.id === id)) return { ...list(), rejected: "gone" as const };
				return change(rules.map((rule) => (rule.id === id ? { id, text, author: "user" } : rule)));
			},
			removeRule: async ({ id }: { id: string }) => {
				calls.push(`remove ${id}`);
				return change(rules.filter((rule) => rule.id !== id));
			},
		},
	};
}

/** The pane for a person with `ticks` on the session, its remote served by `methods`. */
function panePage(
	session: ReturnType<typeof ids.session>,
	ticks: ("read" | "configure")[],
	methods: object,
	language = "en",
) {
	return pageStandIns(
		{
			language,
			builtIns: ["things", "transcript", "mentions", "preferences", "harness"],
			facets: [{ name: "roamkit.context", facet: web }],
			serve: [
				{
					session,
					serve: (host) => {
						host.serve(Inspector, () => methods as never, {
							admit: () => constant(allow({ granted: ticks })),
						});
					},
				},
			],
		},
		ctx,
	);
}

const PORT: Rule = { id: "a", text: "Use port 8.", author: "model", sourceEntryId: "17" };
/** The cited message turns the rule around. Markup in it is text. */
const CITED = "Do <b>not</b> use port 8.";

it("shows the standing rules read-only to a person who may not edit", { timeout: 15000 }, async () => {
	const session = ids.session("session-a");
	const stand = ruleStandIn([
		{ ...PORT, excerpt: CITED },
		{ id: "b", text: "Answer in German.", author: "user", excerpt: "not shown" },
	]);
	// No report: the rest of the pane stays with editors.
	const page = await panePage(session, ["read"], stand.methods);
	try {
		page.render(<Pane session={session} conversation={ids.conversation("1")} />);
		await page.screen.findByText("Use port 8.");
		const text = document.body.textContent ?? "";
		assert.match(text, /Size: 8 of 40 tokens/);
		// A reader is not told that they can change the rules.
		assert.match(text, /people who may configure the session can change them/);
		assert.doesNotMatch(text, /you can change them here/);
		assert.match(
			text,
			/Use port 8\.Model · Source: entry 17Cited messageDo <b>not<\/b> use port 8\.Answer in German\.Added by a person/,
		);
		assert.equal(document.querySelector("blockquote")?.textContent, CITED);
		// Only under the model's rule, and no markup from the message.
		assert.equal(document.querySelectorAll("blockquote").length, 1);
		assert.equal(document.querySelector("blockquote b"), null);
		assert.doesNotMatch(text, /not shown/);
		assert.equal(page.screen.queryAllByRole("button").length, 0);
		assert.equal(page.screen.queryAllByRole("textbox").length, 0);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("lets an editor add, edit and remove rules and says why an addition is rejected", { timeout: 15000 }, async () => {
	const session = ids.session("session-a");
	const stand = ruleStandIn([PORT]);
	const status: Status = {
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
	const methods = { ...stand.methods, report: async () => status, undo: async () => status };
	const page = await panePage(session, ["read", "configure"], methods);
	try {
		page.render(<Pane session={session} conversation={ids.conversation("1")} />);
		await page.screen.findByText("Use port 8.");
		const field = () => page.screen.getByRole("textbox", { name: "New rule" }) as HTMLTextAreaElement;
		const press = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));

		const long = "x".repeat(200);
		await page.user.type(field(), long);
		await press("Add rule");
		const notice = () => page.screen.queryByText(/Not saved: the list would exceed its limit/);
		await page.screen.findByText(/Not saved: the list would exceed its limit/);
		// It stands directly below the field that was submitted.
		assert.ok(field().nextElementSibling?.contains(notice()));
		// Nothing is lost: the old rule stays and the rejected text stays in its field.
		assert.ok(page.screen.getByText("Use port 8."));
		assert.equal(field().value, long);

		await page.user.clear(field());
		await page.user.type(field(), "Never push.");
		await press("Add rule");
		await page.screen.findByText("Never push.");
		assert.equal(field().value, "");
		assert.equal(page.screen.queryByText(/Not saved/), null);
		assert.match(document.body.textContent ?? "", /Size: 6 of 40 tokens/);

		const editFirst = async () => page.user.click(page.screen.getAllByRole("button", { name: "Edit" })[0]!);
		const rejectEdit = async () => {
			await editFirst();
			await page.user.type(page.screen.getByRole("textbox", { name: "Rule text" }), long);
			await press("Save");
			await page.screen.findByText(/Not saved: the list would exceed its limit/);
		};
		await rejectEdit();
		const rejected = page.screen.getByRole("textbox", { name: "Rule text" });
		assert.ok(rejected.nextElementSibling?.contains(notice()));
		await press("Cancel");
		assert.equal(notice(), null);
		// Editing another rule and refreshing clear it too.
		await rejectEdit();
		await page.user.click(page.screen.getByRole("button", { name: "Edit" }));
		assert.equal(notice(), null);
		await press("Cancel");
		await rejectEdit();
		await press("Refresh");
		assert.equal(notice(), null);
		await press("Cancel");
		stand.calls.length = 2;

		await page.user.click(page.screen.getAllByRole("button", { name: "Edit" })[0]!);
		const editor = page.screen.getByRole("textbox", { name: "Rule text" });
		await page.user.clear(editor);
		await page.user.type(editor, "Use port 9.");
		await press("Save");
		await page.screen.findByText("Use port 9.");
		assert.equal(page.screen.queryByRole("textbox", { name: "Rule text" }), null);

		await page.user.click(page.screen.getAllByRole("button", { name: "Remove" })[1]!);
		await page.screen.findByText(/Size: 3 of 40 tokens/);
		assert.equal(page.screen.queryByText("Never push."), null);
		assert.deepEqual(stand.calls, [`add 1 ${long}`, "add 1 Never push.", "edit a Use port 9.", "remove new-2"]);

		// A rule that someone else removed meanwhile: the reason stays visible although its field is gone.
		await editFirst();
		await stand.methods.removeRule({ id: "a" });
		await press("Save");
		await page.screen.findByText(/this rule was changed or removed in the meantime/);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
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
								...ruleStandIn().methods,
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
		assert.match(text, /[AP]M · m · Attempt 1 · 2\.1 sUsage not reported/);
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

it("shows what a step replacement and the archive hid, and undoes the replacement", { timeout: 15000 }, async () => {
	const session = ids.session("session-a");
	const cut = (id: string, trigger: string, from?: string, to?: string) => ({
		id,
		trigger,
		from,
		to,
		before: 200,
		after: 100,
		undone: false,
	});
	const status: Status = {
		model: "gpt-test",
		max: 0,
		tokens: { total: 0, system: 0, user: 0, assistant: 0, other: 0, toolResults: 0 },
		samples: 0,
		ratio: 0.28,
		hidden: 0,
		ids: [],
		cuts: [
			cut("r1", "step-replace", "3", "9"),
			cut("r2", "step-release", "12", "14"),
			{ ...cut("r3", "step-release", "20", "22"), reopened: true, before: 300, after: 300 },
		],
		archived: [{ id: "ch-1", from: "1", to: "2" }],
		chapters: 1,
		bytes: 0,
		running: false,
		warning: "",
	};
	const undone: string[] = [];
	const page = await panePage(session, ["read", "configure"], {
		...ruleStandIn().methods,
		report: async () => status,
		undo: async ({ id }: { id: string }) => {
			undone.push(id);
			return status;
		},
	});
	try {
		page.render(<Pane session={session} conversation={ids.conversation("1")} />);
		await page.screen.findByText(/Entries 3–9 replaced by their summary/);
		await page.screen.findByText(/Entries 12–14 shortened, not known to be finished/);
		await page.screen.findByText(/Reopened step stays summarized: the original does not fit \(entries 20–22\)/);
		// It hid nothing new, so it shows no token numbers.
		assert.doesNotMatch(document.body.textContent ?? "", /300|Entries 20–22 shortened/);
		await page.user.click(page.screen.getByText("Archived chapters (1)"));
		assert.ok(page.screen.getByText("ch-1 · entries 1–2"));
		// Newest first: the third button is the oldest replacement.
		await page.user.click(page.screen.getAllByRole("button", { name: "Undo" })[2]!);
		await page.screen.findByRole("button", { name: "Refresh" });
		assert.deepEqual(undone, ["r1"]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("names cuts and formats numbers and times in the language of the app", { timeout: 30000 }, async () => {
	const session = ids.session("session-a");
	const cut = (id: string, trigger: string) => ({ id, trigger, before: 241250, after: 1000, undone: false });
	const triggers = ["cold-prune", "warm-prune", "swap-handoff", "fallback-cut", "step-replace", "step-release"];
	const at = Date.UTC(2026, 0, 2, 12);
	const retryAt = Date.now() + 3_600_000;
	const status: Status = {
		model: "gpt-test",
		max: 0,
		tokens: { total: 41000, system: 0, user: 0, assistant: 0, other: 0, toolResults: 0 },
		samples: 0,
		ratio: 0.28,
		hidden: 0,
		ids: [],
		cuts: triggers.map((trigger) => cut(trigger, trigger)),
		chapters: 0,
		bytes: 2500,
		running: false,
		warning: "",
		historian: {
			since: at,
			candidates: 0,
			used: 0,
			budget: { version: 1, attempts: 5000, inputTokens: 0, outputTokens: 0, failures: 3, retryAt },
			// Not the time of `since`, which would satisfy the check for it.
			events: [{ type: "failed", at: at + 61_000, fromEntryId: "1", toEntryId: "2", durationMs: 1200 }],
		},
	};
	const methods = {
		...ruleStandIn().methods,
		rules: async () => ({ rules: [], used: 1200, limit: 4000 }),
		report: async () => status,
		undo: async () => status,
	};
	// Both languages: whatever the system's own format is, it cannot match both.
	for (const [language, before, after, used, limit] of [
		["de", "241\\.250", "1\\.000", "1\\.200", "4\\.000"],
		["en", "241,250", "1,000", "1,200", "4,000"],
	] as const) {
		const page = await panePage(session, ["read", "configure"], methods, language);
		try {
			page.render(<Pane session={session} conversation={ids.conversation("1")} />);
			await page.screen.findByText(language === "de" ? "Größe des Notizbuchs" : "Notebook size");
			await page.screen.findByText(new RegExp(`${used}.*${limit}`));
			const text = document.body.textContent ?? "";
			assert.match(text, new RegExp(`${before} → ${after}`));
			assert.ok(text.includes((5000).toLocaleString(language)), "calls");
			assert.ok(text.includes(new Date(at).toLocaleString(language)), "counted since");
			assert.ok(text.includes(new Date(retryAt).toLocaleTimeString(language)), "paused until");
			assert.ok(text.includes(new Date(at + 61_000).toLocaleTimeString(language)), "event time");
			assert.match(text, language === "de" ? /0,280 tok/ : /0\.280 tok/);
			assert.match(text, language === "de" ? /1,2 s/ : /1\.2 s/);
			for (const trigger of triggers) assert.ok(!text.includes(trigger), trigger);
			if (language === "de")
				for (const label of [
					"Alte Tool-Ausgaben nach einer Pause gekürzt",
					"Alte Tool-Ausgaben gekürzt",
					"Ältere Arbeit durch Zusammenfassungen ersetzt",
					"Ältere Arbeit durch Auszüge ersetzt",
					"Abgeschlossenen Schritt ersetzt",
					"Schritt gekürzt",
				])
					assert.ok(text.includes(label), label);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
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
		warning: "config-invalid",
	};
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "harness"],
			facets: [{ name: "roamkit.context", facet: web }],
			serve: [
				{
					session,
					serve: (host) => {
						const methods = { ...ruleStandIn().methods, report: async () => status, undo: async () => status };
						host.serve(Inspector, () => methods, {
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
		if (!Render) return null;
		return ["too-large", "rules-full", "prompt-too-large"].map((reason) => {
			const data = { version: 2, timestamp: 0, reason };
			return createElement(Render, { key: reason, entry: { kind: Stop.kind, data } } as never);
		});
	}
	try {
		page.render(
			<>
				<Row />
				<Pane session={session} conversation={conversation} />
			</>,
		);
		await page.screen.findByText(/it is too large for the model.*Save large text as a file/);
		await page.screen.findByText(/did not add a standing rule: the list is full/);
		await page.screen.findByText(/alone are over the model's limit.*larger context window/);
		await page.screen.findByText(/pi-context\.json is unreadable or invalid/);
		await page.screen.findByText(/the summary that would have made it fit failed/);
		await page.screen.findByText(/historian is off: the model list in the settings is unreadable or invalid/);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
