// The groups on page stand-ins: a session that asks the person something leaves Working and Snoozed for the Inbox, and
// a snooze it ends is stored as a return.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import {
	allow,
	arr,
	constant,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	PluginError,
	type RequestId,
	RequestInbox,
	RequestInboxPage,
	Server,
	type SessionId,
	type Static,
	str,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, type StandIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type RailModel, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { waitFor } from "@testing-library/dom";
import { userEvent } from "@testing-library/user-event";
import {
	Filed,
	FiledAt,
	SessionWaits,
	SettledSessions,
	SnoozedSessions,
	SnoozedUntil,
	WorkingSessions,
} from "../contract.ts";
import { useMarksForMenus } from "../marks-held.ts";
import { threadsPlugin } from "../plugin.ts";
import { INDEFINITE } from "../presets.ts";
import { ThreadGroups, Threads } from "../threads.tsx";

const pi = ids.workspace("pi");
const busy = ids.workspace("busy");
const asleep = ids.workspace("asleep");
const done = ids.workspace("done");
const project = ids.workspace("project");
const inProject = ids.workspace("in-project");
const SNOOZED_AT = 1000;

function prompt(session: WorkspaceId, raisedAt: number) {
	return {
		request: "r1",
		type: "question",
		workspace: session,
		place: "Root",
		asker: "Pi",
		why: "",
		input: null,
		description: "Which one?",
		rule: { kind: "first" },
		atLeast: "participant",
		raisedAt: raisedAt as EpochMs,
		expiresAt: (raisedAt + 1e9) as EpochMs,
		eligible: 1,
		answered: 0,
		canAnswer: true,
		canWithdraw: false,
		available: true,
		youAnswered: false,
		outcome: null,
		conversation: { session: session as unknown as SessionId, key: "main" },
	} as unknown as Static<typeof RequestInboxPage>["rows"][number];
}

/** Stock Pi: one open request of `session`, raised at `raisedAt`. */
function asking(session: WorkspaceId, raisedAt: number): StandIn {
	const page = async () => ({ rows: [prompt(session, raisedAt)] });
	return {
		serve: (host) =>
			host.serve(
				RequestInbox,
				() => ({ revision: constant("1"), count: async () => 1, page, actionablePage: page }),
				{ admit: () => constant(allow({})) },
			),
	};
}

/** Every session's last wait, over at `at`. */
const waitedUntil = (at: number): StandIn => ({
	serve: (host) =>
		host.serve(
			SessionWaits,
			() => ({
				ended: constant({ rows: [{ at: at as EpochMs }], moreAfter: false }),
				over: async () => null,
			}),
			{ admit: () => constant(allow({})) },
		),
});

let page: PageStandIns;
afterEach(() => page.close(context));

async function threadsWith(serve: readonly StandIn[], View = Threads): Promise<void> {
	const session = { kind: SessionWorkspace.name };
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						...session,
						workspace: busy,
						name: "Busy",
						facts: { attention: "working", touchedAt: 500 as EpochMs },
					},
					{
						...session,
						workspace: asleep,
						name: "Asleep",
						facts: { touchedAt: 500 as EpochMs },
						marks: { [Filed.name]: "snoozed", [FiledAt.name]: SNOOZED_AT, [SnoozedUntil.name]: INDEFINITE },
					},
					{
						...session,
						workspace: done,
						name: "Done",
						facts: { touchedAt: 500 as EpochMs },
						marks: { [Filed.name]: "settled", [FiledAt.name]: SNOOZED_AT },
					},
					{
						workspace: project,
						kind: ids.kind("pi.coding.project"),
						name: "😡 Wrath",
						children: [
							{
								...session,
								workspace: inProject,
								name: "In a project",
								facts: { attention: "working", touchedAt: 400 as EpochMs },
							},
						],
					},
				],
			},
			selections: [
				{ selection: WorkingSessions, workspace: pi, rows: [busy, inProject] },
				{ selection: SnoozedSessions, workspace: pi, rows: [asleep] },
				{ selection: SettledSessions, workspace: pi, rows: [done] },
			],
			serve,
			answers: () => null,
			components: [componentOf(RailRowView, ({ row }) => <span data-row="">{row.name}</span>)],
			builtIns: ["things", "transcript", "mentions", "preferences"],
		},
		context,
	);
	// The groups read only the model's root and its places' names; the first line's view is the test's.
	const source = {
		useName: (place: WorkspaceId) => ({ kind: "ready", value: place === project ? "😡 Wrath" : "Root" }),
	};
	page.render(<Rail model={{ root: pi, source } as unknown as RailModel} View={View} />);
	await waitFor(() => assert.ok(document.querySelector("[data-row]") !== null));
}

/** The groups with the marks held for their buttons, as the rail holds them. */
function Rail({ model, View }: { readonly model: RailModel; readonly View: typeof Threads }) {
	useMarksForMenus();
	return <View model={model} />;
}

const marksSet = () =>
	page.log.calls
		.map(({ args }) => args as { readonly row: string; readonly mark: string; readonly value: unknown })
		.filter(({ mark }) => mark !== undefined);

const namesIn = (group: string) =>
	[...document.querySelectorAll(`[data-threads-group="${group}"] [data-row]`)].map((row) => row.textContent);

it("moves a working session that asks something to the Inbox, and leaves the snoozed one asleep", async () => {
	await threadsWith([asking(busy, SNOOZED_AT + 1)]);
	await waitFor(() => assert.deepEqual(namesIn("inbox"), ["Busy"]));
	assert.deepEqual(namesIn("working"), ["In a project"]);
	assert.ok(document.querySelector('[data-threads-group="snoozed"]') !== null);
	assert.match(document.querySelector('[data-threads-group="inbox"]')?.textContent ?? "", /Needs you/);
	assert.equal(document.querySelector('[aria-label^="Dismiss request:"]'), null);
});

it("shows the Inbox without a fold, and the groups from Working on together under theirs", async () => {
	await threadsWith([]);
	await waitFor(() => assert.deepEqual(namesIn("working"), ["Busy", "In a project"]));
	const folds = [...document.querySelectorAll("[data-threads-group]:has(> [aria-expanded])")];
	assert.deepEqual(
		folds.map((group) => group.getAttribute("data-threads-group")),
		["working", "snoozed", "settled", "archived"],
	);
	assert.equal(new Set(folds.map((group) => group.parentElement)).size, 1);
	const inbox = document.querySelector('[data-threads-group="inbox"]');
	assert.equal(inbox?.getAttribute("aria-label"), "Inbox");
	assert.notEqual(inbox?.parentElement, folds[0]?.parentElement);
});

it("counts the settled sessions while their group is folded", async () => {
	await threadsWith([]);
	const header = () => document.querySelector('[data-threads-group="settled"] > [aria-expanded]');
	await waitFor(() => assert.equal(header()?.textContent, "Settled1"));
	assert.equal(header()?.getAttribute("aria-expanded"), "false");
	assert.deepEqual(namesIn("settled"), []);
});

it("wakes a snoozed session that asks something, and stores its return once", async () => {
	await threadsWith([asking(asleep, SNOOZED_AT + 1)]);
	await waitFor(() => assert.deepEqual(namesIn("inbox"), ["Asleep"]));
	assert.deepEqual(namesIn("working"), ["Busy", "In a project"]);
	await waitFor(() => assert.equal(marksSet().length, 3));
	assert.deepEqual(
		marksSet().map(({ row, mark }) => [row, mark]),
		[Filed, FiledAt, SnoozedUntil].map(({ name }) => [asleep, name]),
	);
	assert.equal(marksSet()[0]?.value, "returned");
	assert.equal(marksSet()[2]?.value, 0);
});

it("wakes a snoozed session whose agent's wait is over, standing where that was", async () => {
	await threadsWith([waitedUntil(SNOOZED_AT + 1)]);
	await waitFor(() => assert.equal(marksSet().length, 3));
	assert.deepEqual(
		marksSet().map(({ row, mark, value }) => [row, mark, value]),
		[
			[asleep, Filed.name, "returned"],
			[asleep, FiledAt.name, SNOOZED_AT + 1],
			[asleep, SnoozedUntil.name, 0],
		],
	);
});

it("settles from the row's button, which a working session doesn't have", async () => {
	await threadsWith([asking(asleep, SNOOZED_AT + 1)]);
	await waitFor(() => assert.equal(marksSet().length, 3));
	const button = (session: string, name: RegExp) =>
		[...document.querySelectorAll(`[data-threads-row="${session}"] button`)].find((each) =>
			name.test(each.getAttribute("aria-label") ?? ""),
		) as HTMLElement | undefined;
	assert.equal(button(busy, /^Settle/), undefined);
	assert.ok(button(busy, /^Snooze/) !== undefined);
	button(asleep, /^Settle/)?.click();
	await waitFor(() => assert.deepEqual([marksSet()[3]?.row, marksSet()[3]?.value], [asleep, "settled"]));
});

it("shows a project's emoji once, in place of its letters", async () => {
	await threadsWith([]);
	const about = () => document.querySelector(`[data-threads-row="${inProject}"]`)?.lastElementChild;
	await waitFor(() => assert.equal(about()?.textContent, "😡Wrath"));
});

// A real held reference and server revision, without requiring the Pi patch in the SDK running these tests.
const batch = obj({ requests: arr(str<RequestId>()) });
const TestInbox = threadsPlugin.remote("test-inbox", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { revision: str() },
	methods: {
		actionablePage: method(obj({ after: opt(str<RequestId>()), limit: int() }), RequestInboxPage),
		dismiss: method(batch, nul()),
		restore: method(batch, nul()),
	},
});

function Patched({ model }: { readonly model: RailModel }) {
	const hold = useHeld(TestInbox, {}, ["revision"]);
	return <ThreadGroups model={model} inbox={hold.kind === "ready" ? hold.held : undefined} />;
}

type Row = ReturnType<typeof prompt>;
const item = (id: string, session = busy, description = id): Row => ({
	...prompt(session, SNOOZED_AT + 1),
	workspace: project,
	request: id as RequestId,
	description,
	type: "custom.request",
});

async function patchedInbox(rows: Row[], hooks: { read?: () => Promise<void>; write?: () => void } = {}) {
	const revision = standInValue<string>("1");
	const refresh = () => revision.set(String(Number(revision.value) + 1));
	const hidden = new Set<RequestId>();
	const writes: [string, RequestId[]][] = [];
	const change =
		(method: "dismiss" | "restore") =>
		async ({ requests }: Static<typeof batch>) => {
			writes.push([method, requests]);
			hooks.write?.();
			for (const id of requests) {
				if (method === "dismiss") hidden.add(id);
				else hidden.delete(id);
			}
			refresh();
			return null;
		};
	const standIn: StandIn = {
		serve: (host) =>
			host.serve(
				TestInbox,
				(_params, _principal, _admission, self) => ({
					revision: revision.watch(self),
					actionablePage: async ({ after, limit }) => {
						const open = rows.filter(({ request }) => !hidden.has(request));
						const start = open.findIndex(({ request }) => request === after) + 1;
						const page = open.slice(start, start + limit);
						await hooks.read?.();
						return { rows: page, ...(start + limit < open.length ? { next: page.at(-1)!.request } : {}) };
					},
					dismiss: change("dismiss"),
					restore: change("restore"),
				}),
				{ admit: () => constant(allow({})) },
			),
	};
	await threadsWith([standIn], Patched);
	return { writes, refresh };
}

const labeled = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const named = (label: string) =>
	[...document.querySelectorAll("button")].find((button) => button.textContent === label);

it("dismisses only the chosen request, keeps Needs you until the last, then undoes from outside the moved row", async () => {
	const { writes } = await patchedInbox([item("first"), item("second")]);
	const user = userEvent.setup({ document });
	await waitFor(() => assert.ok(labeled("2 requests for Busy")));
	labeled("2 requests for Busy")!.focus();
	await user.keyboard("{Enter}");
	await waitFor(() => assert.ok(labeled("Dismiss request: first")));
	labeled("Dismiss request: first")!.focus();
	assert.equal(document.activeElement === labeled("Dismiss request: first"), true);
	await user.keyboard("{Enter}");
	await waitFor(() =>
		assert.ok(document.querySelector('[data-threads-row] button[aria-label="Dismiss request: second"]')),
	);
	assert.deepEqual(writes, [["dismiss", ["first"]]]);
	assert.deepEqual(namesIn("inbox"), ["Busy"]);
	const last = labeled("Dismiss request: second")!;
	await user.dblClick(last);
	await waitFor(() => assert.deepEqual(namesIn("inbox"), []));
	assert.deepEqual(namesIn("working"), ["Busy", "In a project"]);
	await waitFor(() => assert.equal(named("Undo")?.disabled, false));
	named("Undo")!.click();
	await waitFor(() =>
		assert.ok(document.querySelector('[data-threads-row] button[aria-label="Dismiss request: second"]')),
	);
	assert.deepEqual(writes, [
		["dismiss", ["first"]],
		["dismiss", ["second"]],
		["restore", ["second"]],
	]);
	assert.deepEqual(marksSet(), []);
});

it("reads all pages and bulk dismisses only this session's visible IDs, not an identical future request", async () => {
	const rows = [
		item("a", busy, "Same"),
		...Array.from({ length: 99 }, (_, i) => item(`other${i}`, inProject)),
		item("b", busy, "Same"),
	];
	const { writes, refresh } = await patchedInbox(rows);
	await waitFor(() => assert.ok(labeled("2 requests for Busy")));
	labeled("2 requests for Busy")!.click();
	await waitFor(() => assert.ok(named("Dismiss all for this session")));
	named("Dismiss all for this session")!.click();
	rows.push(item("new", busy, "Same"));
	refresh();
	await waitFor(() => assert.equal(writes.length, 1));
	assert.deepEqual(writes, [["dismiss", ["a", "b"]]]);
	await waitFor(() => assert.ok(labeled("Dismiss request: Same")));
	assert.ok(labeled("99 requests for In a project"));
	await waitFor(() => assert.equal(named("Undo")?.disabled, false));
	named("Undo")!.click();
	await waitFor(() => assert.ok(labeled("3 requests for Busy")));
	assert.deepEqual(writes[1], ["restore", ["a", "b"]]);
	assert.deepEqual(marksSet(), []);
});

it("a request without a conversation wakes a settled row; dismissal puts it back without changing its marks", async () => {
	const { conversation: _conversation, ...row } = item("settled", done);
	const { writes } = await patchedInbox([{ ...row, workspace: done }]);
	await waitFor(() => assert.deepEqual(namesIn("inbox"), ["Done"]));
	labeled("Dismiss request: settled")!.click();
	await waitFor(() => assert.deepEqual(namesIn("inbox"), []));
	assert.equal(document.querySelector('[data-threads-group="settled"] > [aria-expanded]')?.textContent, "Settled1");
	assert.deepEqual(writes, [["dismiss", ["settled"]]]);
	assert.deepEqual(marksSet(), []);
});

it("reports failed reads and writes without removing the request or inventing Undo", async () => {
	let offline = true;
	const check = () => {
		if (offline) throw new PluginError("offline", "Inbox offline");
	};
	const { writes } = await patchedInbox([item("retry")], { read: async () => check(), write: check });
	await waitFor(() => assert.ok(named("Retry")));
	offline = false;
	named("Retry")!.click();
	await waitFor(() => assert.ok(labeled("Dismiss request: retry")));
	offline = true;
	labeled("Dismiss request: retry")!.click();
	await waitFor(() => assert.ok(document.querySelector("[data-error-line]")));
	assert.ok(labeled("Dismiss request: retry"));
	assert.equal(named("Undo"), undefined);
	offline = false;
	labeled("Dismiss request: retry")!.click();
	await waitFor(() => assert.equal(named("Undo")?.disabled, false));
	assert.equal(document.querySelector("[data-error-line]"), null);
	assert.deepEqual(writes, [
		["dismiss", ["retry"]],
		["dismiss", ["retry"]],
	]);
	assert.deepEqual(marksSet(), []);
});

it("a stale page cannot wake a snoozed session after a dismissal in another tab", async () => {
	const rows = [item("stale", asleep)];
	const stale = Promise.withResolvers<void>();
	let reads = 0;
	const { refresh, writes } = await patchedInbox(rows, {
		read: async () => {
			if (++reads === 1) await stale.promise;
		},
	});
	await waitFor(() => assert.equal(reads, 1));
	rows.splice(0, 1, item("current"));
	refresh();
	await waitFor(() => assert.ok(labeled("Dismiss request: current")));
	stale.resolve();
	// Let the old response arrive, then complete one more round-trip to the same server.
	labeled("Dismiss request: current")!.click();
	await waitFor(() => assert.equal(named("Undo")?.disabled, false));
	assert.deepEqual(writes, [["dismiss", ["current"]]]);
	assert.deepEqual(namesIn("inbox"), []);
	assert.deepEqual(marksSet(), []);
});
