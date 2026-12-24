// The sessions' pull requests on the server: their store, and `SessionPulls`, which reads titles and states with the
// GitHub CLI on the machine the session worked on, where `gh` is signed in.
import {
	type Admission,
	type AdmitSelf,
	allow,
	arr,
	type Context,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, type ExecutionEnv, givesTo, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { Pull, PullState, SessionPulls } from "./contract.ts";
import { messages } from "./messages.ts";
import { threadsPlugin } from "./plugin.ts";
import { dueAt, pullsNamed } from "./pulls.ts";

const Due = obj({ url: str(), machine: MachineId });
const Read = obj({ title: str(), state: PullState });

/** Every session's pull requests. It checks no caller: `SessionPulls` does. */
export const PullStore = threadsPlugin.local("pull-store", {
	version: 1,
	params: {},
	members: {
		pulls: queries(Pull, { ofSession: obj({ session: SessionId }) }),
		add: method(obj({ session: SessionId, urls: arr(str()), machine: MachineId })),
		/** Makes every unmerged one due. */
		expire: method(obj({ session: SessionId })),
		/** Takes the due ones, stamped so that no other page's call reads them too. */
		claim: method(obj({ session: SessionId }), arr(Due)),
		store: method(obj({ session: SessionId, url: str(), read: Read })),
		forget: method(obj({ session: SessionId })),
	},
});

const Pulls = threadsPlugin.table("pulls", {
	version: 1,
	columns: {
		session: SessionId,
		url: str(),
		repo: str(),
		number: int(),
		title: str(),
		state: str<PullState>(),
		syncedAt: EpochMs,
		machine: str<MachineId>(),
		addedAt: EpochMs,
	},
	key: ["session", "url"],
	indexes: { by_time: ["session", "addedAt"] },
});

const NEVER = 0 as EpochMs;

export function servePulls(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PullStore, (_params, self) => {
		const pulls = self.table(Pulls);
		const ofSession = ({ session }: { session: SessionId }) =>
			query(Pulls)
				.where((c) => eq(c.session, session))
				.orderBy((c) => c.addedAt, "desc");
		return {
			pulls: self.queries(
				pulls,
				{ map: ({ session: _session, machine: _machine, addedAt: _addedAt, ...row }) => row },
				{ ofSession },
			),
			add: ({ session, urls, machine }, ctx) =>
				self.tx(async (tx) => {
					for (const url of urls) {
						if ((await tx.get(pulls, { session, url })) !== undefined) continue;
						const [, repo = "", number = ""] = /github\.com\/(.+)\/pull\/(\d+)$/.exec(url) ?? [];
						tx.put(pulls, {
							session,
							url,
							repo,
							number: Number(number),
							title: "",
							state: "open",
							syncedAt: NEVER,
							machine,
							addedAt: epochNow(),
						});
					}
					return null;
				}, ctx),
			expire: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for await (const { url, state } of tx.rows(pulls, ofSession({ session })))
						if (state !== "merged") tx.update(pulls, { session, url }, { syncedAt: NEVER });
					return null;
				}, ctx),
			claim: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const now = epochNow();
					const due: Static<typeof Due>[] = [];
					for await (const row of tx.rows(pulls, ofSession({ session })))
						if (dueAt(row) <= now) due.push({ url: row.url, machine: row.machine });
					for (const { url } of due) tx.update(pulls, { session, url }, { syncedAt: now });
					return due;
				}, ctx),
			store: ({ session, url, read }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(pulls, { session, url })) !== undefined) tx.update(pulls, { session, url }, read);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(pulls, (c) => eq(c.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		SessionPulls,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(PullStore, {});
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			return {
				pulls: self.list("pulls", [[store.pulls.ofSession, { session }]]).value,
				found: async ({ urls, machine, changed }, ctx) => {
					// The addresses are the caller's text: only whole GitHub ones are kept, and later given to `gh`.
					const known = urls.flatMap((url) => pullsNamed(url));
					if (known.length > 0) await store.add({ session, urls: known, machine }, ctx);
					if (changed) await store.expire({ session }, ctx);
					return null;
				},
				refresh: async (_args, ctx) => {
					for (const { url, machine } of await store.claim({ session }, ctx)) {
						const on = await reachMachine(things, keep.value, session, machine, ctx);
						const read = on === undefined ? undefined : await readPull(on.env, url, ctx);
						if (read !== undefined) await store.store({ session, url, read }, ctx);
					}
					return null;
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** What GitHub says of `url`; `undefined` where `gh` is missing, signed out or refused: it is asked again when due. */
async function readPull(env: ExecutionEnv, url: string, context: Context): Promise<Static<typeof Read> | undefined> {
	let out = "";
	const ran = await env.exec(
		["gh", "pr", "view", url, "--json", "title,state,isDraft"],
		{
			timeout: 15_000,
			env: { GH_PROMPT_DISABLED: "1", NO_COLOR: "1" },
			onOutput: (text, _context, info) => {
				if (info.stream !== "stderr") out += text;
			},
		},
		context,
	);
	return ran.ok && ran.value.exitCode === 0 ? readOf(out) : undefined;
}

const STATES: Readonly<Record<string, PullState>> = { OPEN: "open", MERGED: "merged", CLOSED: "closed" };

/** `gh pr view`'s answer. */
export function readOf(out: string): Static<typeof Read> | undefined {
	const { title, state, isDraft } = JSON.parse(out) as { title: string; state: string; isDraft: boolean };
	const known = STATES[state];
	if (known === undefined) return undefined;
	return { title, state: known === "open" && isDraft ? "draft" : known };
}

const NOT_HERE: Admission<never> = deny("threads: not present in this session", messages.message("notPresent"));
const PRESENT: Admission<Record<string, never>> = allow({});

/** Anyone present in the session: its own agents, which find the pull requests, and the people who see it. */
export function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
