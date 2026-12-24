// When each session's last wait was over, on the server: a snooze is a person's private mark, which only their own page
// may write, so the page reads this and ends the snooze (`wait-over.tsx`).
import {
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionWaits, WaitEnded } from "./contract.ts";
import { threadsPlugin } from "./plugin.ts";
import { admitPresent } from "./pulls-server.ts";

/** Every session's last finished wait. It checks no caller: `SessionWaits` does. */
export const WaitStore = threadsPlugin.local("wait-store", {
	version: 1,
	params: {},
	members: {
		waits: queries(WaitEnded, { ofSession: obj({ session: SessionId }) }),
		over: method(obj({ session: SessionId })),
		forget: method(obj({ session: SessionId })),
	},
});

const Waits = threadsPlugin.table("waits", {
	version: 1,
	columns: { session: SessionId, at: EpochMs },
	key: ["session"],
});

export function serveWaits(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(WaitStore, (_params, self) => {
		const waits = self.table(Waits);
		const ofSession = ({ session }: { session: SessionId }) => query(Waits).where((c) => eq(c.session, session));
		return {
			waits: self.queries(waits, { map: ({ at }) => ({ at }) }, { ofSession }),
			over: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.put(waits, { session, at: epochNow() });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(waits, (c) => eq(c.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		SessionWaits,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(WaitStore, {});
			return {
				ended: self.list("ended", [[store.waits.ofSession, { session }]]).value,
				over: async (_args, ctx) => {
					await store.over({ session }, ctx);
					return null;
				},
			};
		},
		{ admit: admitPresent },
	);
}
