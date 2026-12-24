// A mark has one scalar per session. A whole-session preference would lose concurrent edits in other tabs.
// Instead use one server table row per dismissal and a live query scoped to the admitted person and session.
import {
	allow,
	and,
	bool,
	constant,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { Dismissal, Dismissals, PromptFields } from "./contract.ts";
import { genuiPlugin } from "./plugin.ts";

const scope = { session: SessionId, person: PersonId };
const rows = genuiPlugin.table("dismissals", {
	version: 1,
	columns: { ...scope, conversation: str<ConversationKey>(), source: str(), revision: str(), at: EpochMs },
	key: ["session", "person", "conversation", "source", "revision"],
});

export const DismissalStore = genuiPlugin.local("dismissal-store", {
	version: 1,
	params: {},
	members: {
		dismissed: queries(Dismissal, { mine: obj(scope) }),
		set: method(obj({ ...scope, ...PromptFields, dismissed: bool() })),
		clear: method(obj({ session: SessionId })),
	},
});

const refused = deny("genui: no session access");

export function serveDismissals(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DismissalStore, (_params, self) => {
		const table = self.table(rows);
		return {
			dismissed: self.queries(
				table,
				{ map: ({ session: _session, person: _person, ...prompt }) => prompt },
				{
					mine: ({ person, session }: { person: PersonId; session: SessionId }) =>
						query(rows).where((row) => and(eq(row.session, session), eq(row.person, person))),
				},
			),
			set: ({ dismissed, ...key }, ctx) =>
				self.tx(async (tx) => {
					if (!dismissed) tx.delete(table, key);
					else if ((await tx.get(table, key)) === undefined) tx.put(table, { ...key, at: epochNow() });
					return null;
				}, ctx),
			clear: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		Dismissals,
		({ session }, _principal, { person }, self) => {
			const store = self.get(DismissalStore, {});
			return {
				dismissed: self.list("dismissed", [[store.dismissed.mine, { session, person }]]).value,
				set: (args, ctx) => store.set({ ...args, session, person }, ctx),
			};
		},
		{
			admit: ({ session }, principal, self) => {
				if (principal.kind !== "person") return constant(refused);
				// Follow the server's live grant; no worker reference, message or wakeup needed, even for restore.
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKey(principal) });
				const admitted = allow({ person: principal.person });
				return self.derive([answer], ([grant]) => (grant?.ticks.includes("read") ? admitted : refused));
			},
		},
	);
}
