// What the server keeps: the choices of start screens that are open, and what each session's agent waits for.

import {
	bool,
	EpochMs,
	eq,
	type FacetHost,
	FolderPath,
	int,
	json,
	lt,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { branches, Choice, messages, Status, Work } from "./plugin.ts";

/** A choice of a start screen; `left`: when its page let go of it, `NEVER` while the page holds it. */
const Drafts = branches.table("drafts", {
	version: 1,
	columns: {
		draft: str(),
		person: PersonId,
		workspace: WorkspaceId,
		machine: str<MachineId>(),
		folder: str<FolderPath>(),
		choice: json(Choice, { version: 1 }),
		saved: int<EpochMs>(),
		left: int<EpochMs>(),
	},
	key: ["draft"],
});

/** What a session's agent waits for; `attempt`: the Git run whose outcome counts. */
const Starts = branches.table("starts", {
	version: 1,
	columns: { session: SessionId, attempt: str(), status: json(Status, { version: 1 }) },
	key: ["session"],
});

const NEVER = Number.MAX_SAFE_INTEGER as EpochMs;

/** A page that lost its connection for this long may still have sent the message its choice was for. */
const GRACE_MS = 60_000;

/** How long an abandoned choice is kept. */
const KEPT_MS = 24 * 60 * 60_000;

/** The facts of a session a draft is matched by: when it was made, where, and where it works. */
const Made = obj({
	session: SessionId,
	at: EpochMs,
	workspace: union([WorkspaceId, nul()]),
	location: union([Location, nul()]),
});

export const Store = branches.local("store", {
	version: 1,
	params: {},
	members: {
		starts: queries(obj({ status: Status }), { one: obj({ session: SessionId }) }),
		saveDraft: method(
			obj({
				draft: str(),
				person: PersonId,
				workspace: WorkspaceId,
				machine: MachineId,
				folder: FolderPath,
				choice: Choice,
			}),
		),
		dropDraft: method(obj({ draft: str(), person: PersonId })),
		/** Notes whether a page holds the draft. */
		holdDraft: method(obj({ draft: str(), held: union([nul(), EpochMs]) })),
		/** The status of a session at a model request: settled once, at its first. */
		begin: method(obj({ made: Made, person: opt(PersonId) }), Status),
		/** Hands the draft to `made.session` if it was for it: the choice to prepare, or `null`. */
		link: method(obj({ draft: str(), person: PersonId, made: Made, attempt: str() }), union([Choice, nul()])),
		/** Starts a Git run: the status before it, or `null` when the session can't take one now. */
		run: method(obj({ session: SessionId, attempt: str(), choice: Choice, what: Work }), union([Status, nul()])),
		/** Settles a waiting session without Git; whether it was waiting. */
		settle: method(obj({ session: SessionId }), bool()),
		/** Writes what a Git run came to, unless a later one took its place. */
		finish: method(obj({ session: SessionId, attempt: str(), status: Status })),
		/** Turns the runs a stopped server left into failures. */
		interrupted: method(),
	},
});

const now = () => Date.now() as EpochMs;

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const drafts = self.table(Drafts);
		const starts = self.table(Starts);
		type Draft = Awaited<ReturnType<typeof draftOf>>;
		type MadeNow = { at: EpochMs; workspace: WorkspaceId | null; location: Location | null };
		const draftOf = (tx: Parameters<Parameters<typeof self.tx>[0]>[0], draft: string) => tx.get(drafts, { draft });
		const isFor = (draft: NonNullable<Draft>, person: PersonId, made: MadeNow) =>
			draft.person === person &&
			draft.workspace === made.workspace &&
			draft.machine === made.location?.machine &&
			draft.folder === made.location.folder &&
			draft.saved <= made.at;
		return {
			starts: self.queries(
				starts,
				{ map: ({ status }) => ({ status }), reads: ["status"] },
				{ one: ({ session }: { session: SessionId }) => query(Starts).where((row) => eq(row.session, session)) },
			),
			saveDraft: (row, ctx) =>
				self.tx((tx) => {
					tx.deleteWhere(drafts, (old) => lt(old.left, (now() - KEPT_MS) as EpochMs));
					tx.put(drafts, { ...row, saved: now(), left: NEVER });
					return null;
				}, ctx),
			dropDraft: ({ draft, person }, ctx) =>
				self.tx(async (tx) => {
					if ((await draftOf(tx, draft))?.person === person) tx.delete(drafts, { draft });
					return null;
				}, ctx),
			holdDraft: ({ draft, held }, ctx) =>
				self.tx((tx) => {
					tx.update(drafts, { draft }, { left: held ?? NEVER });
					return null;
				}, ctx),
			begin: ({ made, person }, ctx) =>
				self.tx(async (tx) => {
					const { session } = made;
					const row = await tx.get(starts, { session });
					if (row) return row.status;
					let status: Status = { kind: "free" };
					if (person !== undefined)
						for await (const draft of tx.rows(
							drafts,
							query(Drafts).where((each) => eq(each.person, person)),
						))
							if (isFor(draft, person, made) && draft.left >= made.at - GRACE_MS)
								status = { kind: "ask", choice: draft.choice };
					tx.put(starts, { session, attempt: "", status });
					return status;
				}, ctx),
			link: ({ draft, person, made, attempt }, ctx) =>
				self.tx(async (tx) => {
					const found = await draftOf(tx, draft);
					if (!found || !isFor(found, person, made)) return null;
					const { session } = made;
					const row = await tx.get(starts, { session });
					if (row && row.status.kind !== "ask") return null;
					const { choice } = found;
					tx.delete(drafts, { draft });
					tx.put(starts, { session, attempt, status: { kind: "working", what: "start", choice } });
					return choice;
				}, ctx),
			run: ({ session, attempt, choice, what }, ctx) =>
				self.tx(async (tx) => {
					const before = (await tx.get(starts, { session }))?.status ?? ({ kind: "free" } as const);
					const waits = before.kind === "ask" || before.kind === "failed";
					if (before.kind === "working" || waits !== (what === "start")) return null;
					tx.put(starts, { session, attempt, status: { kind: "working", what, choice } });
					return before;
				}, ctx),
			settle: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const before = (await tx.get(starts, { session }))?.status;
					if (before?.kind !== "ask" && before?.kind !== "failed") return false;
					tx.put(starts, { session, attempt: "", status: { kind: "done", at: now() } });
					return true;
				}, ctx),
			finish: ({ session, attempt, status }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(starts, { session }))?.attempt === attempt)
						tx.put(starts, { session, attempt, status });
					return null;
				}, ctx),
			interrupted: (ctx) =>
				self.tx(async (tx) => {
					for await (const { session, status } of tx.rows(starts, query(Starts))) {
						if (status.kind !== "working") continue;
						const { choice, what } = status;
						// A session that had started works where its location says, whether the change got that far or not.
						const next: Status =
							what === "start"
								? { kind: "failed", choice, why: messages.message("interrupted") }
								: { kind: "done", at: now() };
						tx.put(starts, { session, attempt: "", status: next });
					}
					// Their pages are gone too, or hold them again in a moment.
					tx.updateWhere(drafts, (row) => eq(row.left, NEVER), { left: now() });
					return null;
				}, ctx),
		};
	});
}
