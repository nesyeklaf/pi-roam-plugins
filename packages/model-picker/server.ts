import {
	type Admit,
	allow,
	constant,
	defineFacet,
	deny,
	eq,
	json,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	union,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess, serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Approval, BASE, Mode, ModePatch, picker, SessionMode, Setups, StartMode } from "./plugin.ts";

const Sessions = picker.table("sessions", {
	version: 1,
	columns: { session: SessionId, mode: json(Mode, { version: 1 }) },
	key: ["session"],
});
const Starts = picker.table("starts", {
	version: 1,
	columns: { person: PersonId, mode: json(Mode, { version: 1 }) },
	key: ["person"],
});

const Store = picker.local("store", {
	version: 1,
	params: {},
	members: {
		sessions: queries(obj({ mode: Mode }), { one: obj({ session: SessionId }) }),
		starts: queries(obj({ mode: Mode }), { one: obj({ person: PersonId }) }),
		setSession: method(obj({ session: SessionId, person: union([PersonId, nul()]), patch: ModePatch })),
		setStart: method(obj({ person: PersonId, patch: ModePatch })),
		resolve: method(obj({ session: SessionId, person: opt(PersonId) }), union([Mode, nul()])),
	},
});

const patched = (mode: Mode, { fast, ultra, permission }: ModePatch): Mode => ({
	fast: fast ?? mode.fast,
	ultra: ultra ?? mode.ultra,
	permission: permission ?? mode.permission,
});

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Approval]);
	self.contribute(Preferences, [Setups]);

	host.serve(Store, (_params, self) => {
		const sessions = self.table(Sessions);
		const starts = self.table(Starts);
		const shape = { map: ({ mode }: { mode: Mode }) => ({ mode }), reads: ["mode"] as const };
		return {
			sessions: self.queries(sessions, shape, {
				one: ({ session }: { session: SessionId }) => query(Sessions).where((row) => eq(row.session, session)),
			}),
			starts: self.queries(starts, shape, {
				one: ({ person }: { person: PersonId }) => query(Starts).where((row) => eq(row.person, person)),
			}),
			setSession: ({ session, person, patch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(sessions, { session });
					const start = row || !person ? undefined : await tx.get(starts, { person });
					tx.put(sessions, { session, mode: patched(row?.mode ?? start?.mode ?? BASE, patch) });
					return null;
				}, ctx),
			setStart: ({ person, patch }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(starts, { person });
					tx.put(starts, { person, mode: patched(row?.mode ?? BASE, patch) });
					return null;
				}, ctx),
			resolve: ({ session, person }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(sessions, { session });
					if (row) return row.mode;
					if (!person) return null;
					const mode = (await tx.get(starts, { person }))?.mode ?? BASE;
					tx.put(sessions, { session, mode });
					return mode;
				}, ctx),
		};
	});

	host.serve(
		SessionMode,
		({ session }, _principal, { person }, self) => {
			const store = self.get(Store, {});
			const saved = self.liveQuery(store.sessions.one, { session }, { first: 1 });
			// Until a session has a mode of its own, a person sees what their next message would give it.
			const start = person === null ? undefined : self.liveQuery(store.starts.one, { person }, { first: 1 });
			return {
				mode: start
					? self.derive([saved, start], ([own, mine]) => own.rows[0]?.mode ?? mine.rows[0]?.mode ?? BASE)
					: self.derive([saved], ([own]) => own.rows[0]?.mode ?? BASE),
				set: (patch, ctx) => store.setSession({ session, person, patch }, ctx),
				resolve: ({ person: from }, ctx) =>
					store.resolve({ session, ...(from !== undefined && { person: from }) }, ctx),
			};
		},
		{ admit: admitToSession },
	);

	host.serve(
		StartMode,
		(_params, _principal, { person }, self) => {
			const store = self.get(Store, {});
			const row = self.liveQuery(store.starts.one, { person }, { first: 1 });
			return {
				mode: self.derive([row], ([mine]) => mine.rows[0]?.mode ?? BASE),
				set: (patch, ctx) => store.setStart({ person, patch }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : NOBODY),
		},
	);
});

const NOBODY = deny("model-picker: no access");

// The agent must not loosen its own gate: `set` is a person's alone, whatever role the session's agents hold.
const admitToSession: Admit<typeof SessionMode, PiRoamPrincipal> = ({ session }, principal, self) => {
	if (principal.kind === "worker")
		return constant(principal.session === session ? allow({ person: null, granted: ["work"] }) : NOBODY);
	if (principal.kind !== "person") return constant(NOBODY);
	const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
	const { person } = principal;
	return self.derive([answer], ([given]) =>
		given === null
			? NOBODY
			: allow({ person, granted: given.ticks.includes("configure") ? ["configure" as const] : [] }),
	);
};
