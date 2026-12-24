// The gate on a real server with real session workers: what a person picked decides whether the agent's call runs.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type JsonObject,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { type ModePatch, SessionMode, StartMode } from "../plugin.ts";

let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;
let home: WorkspaceId;

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "model-picker-")));
	t = await testServer({ leaveOut: ["ssh"], plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	home = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		return (await makeWorkspace(things, Project, { workspace: pi, name: "Home", input: { folder }, by }, ctx))
			.workspace;
	});
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const start = (patch: ModePatch) => as(owner, async (ctx) => (await ctx.get(StartMode, {})).set(patch, ctx));
const change = (session: SessionId, patch: ModePatch) =>
	as(owner, async (ctx) => withTicks(await ctx.get(SessionMode, { session }), "configure")!.set(patch, ctx));
const made = (file: string) => existsSync(join(folder, file));

it("runs everything unasked until someone picks a stricter permission", async () => {
	await send(await sessionCalling("bash", { command: "touch free.txt" }));
	assert.ok(made("free.txt"));
	assert.equal(await inboxCount(), 0);
});

it("carries Ask from the start screen into a new session, and runs the command after a yes", async () => {
	await start({ permission: "ask" });
	const session = await sessionCalling("bash", { command: "touch yes.txt" });
	const answer = send(session);
	const request = await asked();
	assert.equal(made("yes.txt"), false, "parked until answered");
	// The session keeps its own mode from here on.
	await start({ permission: "full" });
	const mode = await as(owner, async (ctx) => (await ctx.get(SessionMode, { session })).mode.value);
	assert.equal(mode.permission, "ask");
	await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow: true } }, ctx));
	await answer;
	assert.ok(made("yes.txt"));
});

it("refuses a declined command", async () => {
	const session = await sessionCalling("bash", { command: "touch no.txt" });
	await change(session, { permission: "ask" });
	const answer = send(session);
	const request = await asked();
	await as(owner, async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
	assert.match(lastToolResult(await answer), /declined this call/);
	assert.equal(made("no.txt"), false);
});

it("asks about a command inside a script", async () => {
	const session = await sessionCalling("codemode", { code: 'await tools.bash({ command: "touch nested.txt" })' });
	await change(session, { permission: "edits" });
	const answer = send(session);
	const request = await asked();
	assert.equal(made("nested.txt"), false);
	await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow: false } }, ctx));
	await answer;
	assert.equal(made("nested.txt"), false);
});

it("lets edits through on Edits", async () => {
	const session = await sessionCalling("write", { path: "note.txt", content: "hi" });
	await change(session, { permission: "edits" });
	await send(session);
	assert.ok(made("note.txt"));
	assert.equal(await inboxCount(), 0);
});

it("releases a waiting command when the person switches to Full", async () => {
	const session = await sessionCalling("bash", { command: "touch released.txt" });
	await change(session, { permission: "ask" });
	const answer = send(session);
	await asked();
	await change(session, { permission: "full" });
	await answer;
	assert.ok(made("released.txt"));
	assert.equal(await inboxCount(), 0);
});

/** A session in Home whose model makes one call, then answers "Done.". */
async function sessionCalling(tool: string, args: JsonObject): Promise<SessionId> {
	const provider = await testModelProvider(
		t,
		{ workspace: home, by: owner, script: [callAnswer(tool, args), "Done."] },
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return asServer(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const things = await ctx.get(Things, {});
		const session = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home, name: "Errands", input: { model }, by },
			ctx,
		);
		return sessionOf(session.workspace);
	});
}

/** Sends the owner's input to `session` and waits for the agent's answer; the conversation's window then. */
async function send(session: SessionId): Promise<ConversationView> {
	await as(owner, async (ctx) => {
		const feed = await mainOf(session, ctx);
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return answerIn(session);
}

/** Waits for the agent's answer in `session`'s main conversation; the conversation's window then. */
function answerIn(session: SessionId): Promise<ConversationView> {
	return as(owner, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		return (await until(read.view, (view) => answered(view as ConversationView | null), within("the answer", ctx)))!;
	}) as Promise<ConversationView>;
}

/** `session`'s main conversation, as the caller of `ctx` holds it. */
async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** The approval request the owner is asked to answer: waits for it in their Inbox. */
function asked() {
	return as(owner, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) return row.request;
				await until(inbox.revision, (now) => now !== revision, within("the approval request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

/** How many requests the owner may answer now. */
function inboxCount() {
	return as(owner, async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx));
}

/** Whether a conversation's window holds the agent's final answer. */
function answered(view: ConversationView | null): boolean {
	return view?.entries.some((entry) => entry.kind === "pi.assistant" && textOf(entry) === "Done.") ?? false;
}

/** The text of the window's last tool result. */
function lastToolResult(view: ConversationView): string {
	const results = view.entries.filter((entry) => entry.kind === "pi.tool-result");
	const message = (results.at(-1) as EntryRecord | undefined)?.model?.[0];
	if (message?.role !== "toolResult") return "";
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** An answer's text: its message's text parts, joined. */
function textOf(entry: EntryRecord): string | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
