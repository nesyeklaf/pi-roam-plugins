import {
	type Admit,
	allow,
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	callerKeyOf,
	constant,
	contribute,
	defineFacet,
	deny,
	type EpochMs,
	type FolderPath,
	invalid,
	type MessageData,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	until,
	Workspace,
	withAbortSignal,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	callerKey,
	callerOfPrincipal,
	givesTo,
	placedFolder,
	ServerRuntime,
	SessionAccess,
	serveSelections,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineHost,
	machineAccess,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { GitError, isAt, look, mayRemove, placeIn, planFor, type Run, removeWorktree, rename } from "./git.ts";
import { Checkout, type Choice, Draft, messages, Repository, type Status, type Work } from "./plugin.ts";
import { losesNothing, unlink } from "./removal.ts";
import { LiveSessions, othersIn } from "./sessions.ts";
import { Store, serveStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** In seconds, as `exec` takes them. */
const QUICK_S = 30;
/** Fetching and checking out a large repository. */
const SLOW_S = 15 * 60;
/** Room for the names of about half a million files. */
const OUTPUT_MAX = 64_000_000;
const ANSWERS_MS = 60_000;

/** Git on `host` in `folder`: the program itself, never a shell, and never waiting for someone to type. */
function gitOn(host: MachineHost, folder: string, context: Context): Run {
	return async (args, { at = folder, slow } = {}) => {
		const run = withCancel(context);
		let out = "";
		let said = "";
		const result = await host.env.exec(
			["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "color.ui=false", ...args],
			{
				cwd: at,
				timeout: slow ? SLOW_S : QUICK_S,
				env: {
					GIT_TERMINAL_PROMPT: "0",
					GCM_INTERACTIVE: "never",
					SSH_ASKPASS_REQUIRE: "never",
					GIT_PAGER: "cat",
					LC_ALL: "C",
				},
				onOutput: (text, _context, { stream }) => {
					if (stream === "stderr") said = (said + text).slice(-8000);
					else {
						out += text;
						if (out.length > OUTPUT_MAX) run.cancel(new Error("git: too much output"));
					}
				},
			},
			run.context,
		);
		if (!result.ok) {
			context.abortSignal?.throwIfAborted();
			if (result.error.code === "timeout") throw refuse(messages.message("slow", args[0] ?? ""));
			throw new GitError(result.error.message);
		}
		if (result.value.exitCode !== 0) throw new GitError(wordsOf(said) || `git ${args[0]} failed.`);
		return out.replace(/\n$/, "");
	};
}

/** What Git said went wrong: from its first error on, without its hints. */
function wordsOf(said: string): string {
	const lines = said.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("hint:"));
	const first = lines.findIndex((line) => /^(fatal|error):/.test(line));
	return lines
		.slice(Math.max(first, 0))
		.join("\n")
		.replace(/^(fatal|error): /, "")
		.slice(0, 1500);
}

/** `error` in words for a person. */
const saidOf = (error: unknown): MessageData =>
	error instanceof GitError
		? error.said
		: ((error as { message?: string; details?: { message?: MessageData } }).details?.message ??
			messages.message("gitSaid", error instanceof Error ? error.message : String(error)));

const refuse = (said: MessageData) => new GitError(said.key, said);

/** `error` as a call answers it: Git's words and the plugin's refusals reach the person. */
const asRefusal = (error: unknown) =>
	error instanceof GitError ? invalid("args", `branches: ${error.message}`, { message: error.said }) : error;

/** When a session was made: its id starts with the time. */
const madeAt = (session: SessionId) => Number.parseInt(session.replaceAll("-", "").slice(0, 12), 16) as EpochMs;

const NOBODY = deny("branches: no access");

export default defineFacet((host) => {
	serveStore(host);
	serveSelections(host, [LiveSessions]);
	contribute(host, "roamkit.branches.recovery", (self) => {
		const store = self.get(Store, {});
		self.open(
			async (context) => void (await store.interrupted(context)),
			() => {},
		);
	});

	host.serve(
		Repository,
		({ workspace, machine }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			return {
				look: async ({ folder }, ctx) => {
					const at = await reachMachine(things, keep.value, workspace, machine, ctx);
					if (!at) throw invalid("args", "branches: no machine", { message: messages.message("noMachine") });
					try {
						return await look(gitOn(at, folder, ctx));
					} catch (error) {
						throw asRefusal(error);
					}
				},
			};
		},
		{
			admit: ({ workspace, machine }, principal, self) => {
				if (principal.kind !== "person") return constant(NOBODY);
				const caller = callerOfPrincipal(principal);
				return self.derive([givesTo(self, workspace, caller)], ([given]) => {
					const answer = Object.hasOwn(given, machine) ? given[machine] : undefined;
					return machineAccess(caller, answer) === "use" ? allow({}) : NOBODY;
				});
			},
		},
	);

	host.serve(
		Draft,
		({ draft }, _principal, { person }, self) => {
			const store = self.get(Store, {});
			const work = workOf(self);
			// Whether a page still holds the choice tells a session made from it apart from one made after it was left.
			self.open(
				async (context) => void (await store.holdDraft({ draft, held: null }, context)),
				async (_nothing, _reason, context) =>
					void (await store.holdDraft({ draft, held: Date.now() as EpochMs }, context)),
			);
			return {
				save: async ({ workspace, machine, folder, choice }, ctx) =>
					work.root(async (root) => {
						await work.mayUse(workspace, machine, person, root);
						const at = await work.reach(workspace, machine, root);
						// As a session's location is stored: links resolved, in the machine's spelling.
						const placed = await placedFolder(at.env, folder, root);
						if (!placed.ok) throw invalid("args", placed.error.message);
						return store.saveDraft({ draft, person, workspace, machine, folder: placed.value, choice }, root);
					}, ctx),
				drop: (ctx) => store.dropDraft({ draft, person }, ctx),
				// On the server's own time: a page that closes now must not leave a session marked as working for nobody.
				link: ({ session }) =>
					work.root(async (root) => {
						const access = await root.get(SessionAccess, {
							session,
							callerKey: callerKeyOf({ kind: "person", person }),
						});
						if (access.answer.value?.ticks.includes("configure") !== true) return false;
						const { location } = await work.agentOf(session, root);
						if (location === null) return false;
						await work.mayUse(session, location.machine, person, root);
						const attempt = crypto.randomUUID();
						const made = await work.made(session, location, root);
						const choice = await (await root.get(Store, {})).link({ draft, person, made, attempt }, root);
						if (choice === null) return false;
						work.start(session, choice, attempt);
						return true;
					}, BACKGROUND_CONTEXT),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : NOBODY),
		},
	);

	host.serve(
		Checkout,
		({ session }, _principal, { person }, self) => {
			const store = self.get(Store, {});
			const work = workOf(self);
			const row = self.liveQuery(store.starts.one, { session }, { first: 1 });
			const FREE: Status = { kind: "free" };

			/** The session's location, once `person` is known to have Use on its machine. */
			const mine = async (root: Root) => {
				const { location } = await work.agentOf(session, root);
				if (location === null) throw refuse(messages.message("noLocation"));
				if (person === null) throw refuse(messages.message("readOnly"));
				await work.mayUse(session, location.machine, person, root);
				return location;
			};

			return {
				status: self.derive([row], ([own]) => own.rows[0]?.status ?? FREE),
				begin: ({ person: from }, ctx) =>
					work.root(async (root) => {
						const { location } = await work.agentOf(session, root);
						const made = await work.made(session, location, root);
						const status = await store.begin({ made, ...(from !== undefined && { person: from }) }, root);
						// Read after the status: a move is written before the status that ends it.
						return { status, location: (await work.agentOf(session, root)).location };
					}, ctx),
				settle: async ({ use }, ctx) => {
					if (use === "stop")
						return work.root(async (root) => {
							await (await root.get(SessionControl, { session })).stop({}, root);
							return null;
						}, ctx);
					return work
						.root(async (root) => {
							await mine(root);
							const rows = await root.get(Store, {});
							if (use === "folder") {
								if (!(await rows.settle({ session }, root))) throw refuse(messages.message("movedOn"));
								return null;
							}
							const attempt = crypto.randomUUID();
							if ((await rows.run({ session, attempt, choice: use, what: "start" }, root)) === null)
								throw refuse(messages.message("movedOn"));
							work.start(session, use, attempt);
							return null;
						}, BACKGROUND_CONTEXT)
						.catch((error) => {
							throw asRefusal(error);
						});
				},
				change: (choice) =>
					work.changing(session, "change", choice, mine, async (location, root) => {
						await work.prepare(session, location, choice, "change", async () => {}, root);
					}),
				rename: ({ from, to }) =>
					work
						.root(async (root) => {
							const location = await mine(root);
							const at = await work.reach(session, location.machine, root);
							await rename(gitOn(at, location.folder, root), from, to);
							return null;
						}, BACKGROUND_CONTEXT)
						.catch((error) => {
							throw asRefusal(error);
						}),
				remove: () =>
					work.changing(
						session,
						"remove",
						{ where: "repository", branch: "HEAD", create: null },
						mine,
						(location, root) => work.remove(session, location, root),
					),
			};
		},
		{ admit: admitToSession },
	);
});

// Everything but `begin` is for people: an agent must not move itself out of a folder it was given.
const admitToSession: Admit<typeof Checkout, PiRoamPrincipal> = ({ session }, principal, self) => {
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

/** One change at a time per repository of a machine: two sessions may share one. */
const turns = new Map<string, Promise<unknown>>();

async function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
	const before = turns.get(key) ?? Promise.resolve();
	const mine = before.then(work, work);
	const settled = mine.catch(() => {});
	turns.set(key, settled);
	try {
		return await mine;
	} finally {
		if (turns.get(key) === settled) turns.delete(key);
	}
}

/** The server's own work on sessions and their repositories, for an object that declares `self`. */
function workOf(self: Pick<Parameters<Parameters<typeof contribute>[2]>[0], "get" | "registry">) {
	const keep = self.registry(MachineConnections);
	const runtime = self.registry(ServerRuntime);
	const now = () => ({ host: runtime.value.host, machines: keep.value });
	let server: ReturnType<typeof now> | undefined;

	/**
	 * Runs `work` as the server. It may outlive `self`, whose page can close while Git runs: everything `work` uses comes
	 * from its own context or was read here, never from `self`.
	 */
	function root<T>(work: (ctx: Root) => Promise<T>, context: Context): Promise<T> {
		server = now();
		return server.host.root(work, context);
	}

	async function reach(workspace: Parameters<typeof reachMachine>[2], machine: MachineId, ctx: Root) {
		if (!server) throw new Error("branches: a machine is reached from work of the server");
		const at = await reachMachine(await ctx.get(Things, {}), server.machines, workspace, machine, ctx);
		if (!at) throw refuse(messages.message("noMachine"));
		return at;
	}

	async function mayUse(
		workspace: Parameters<typeof reachMachine>[2],
		machine: MachineId,
		person: PersonId,
		ctx: Root,
	) {
		const caller = { kind: "person", person } as const;
		checkMachine(machine, caller, await machineAnswer(await ctx.get(Things, {}), workspace, machine, caller, ctx));
	}

	/** The session's agent as the server holds it, and where new conversations of it work. */
	async function agentOf(session: SessionId, ctx: Root) {
		const access = await ctx.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "agent", session }) });
		const own = access.answer.value;
		if (own === null) throw new Error(`branches: session ${session} has no agent`);
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: own.agentThing });
		return { agent, location: agent.location.value };
	}

	/** Whether the session's agent or one of its subagents works now, as its own process says. */
	async function agentsRun(session: SessionId, ctx: Root): Promise<boolean> {
		const { agent } = await agentOf(session, ctx);
		const control = await ctx.get(SessionControl, { session });
		const { rows } = await until(agent.subagents, () => true, ctx);
		const states = await Promise.all([
			control.answer({}, ctx),
			...rows.map(({ conversation }) => control.answer({ conversation }, ctx)),
		]);
		return states.some(({ state }) => state !== "idle");
	}

	async function made(session: SessionId, location: Location | null, ctx: Root) {
		const { info } = await ctx.get(Workspace, { workspace: session });
		return { session, at: madeAt(session), workspace: info.value.parent, location };
	}

	async function move(session: SessionId, location: Location, ctx: Root) {
		const { agent } = await agentOf(session, ctx);
		const main = await until(agent.main, (key) => key !== null, ctx);
		const configure = withTicks(agent, "configure");
		if (!configure || main === null) throw new Error(`branches: session ${session} can't be moved`);
		await configure.moveLocation({ conversation: main, location }, ctx);
	}

	/** Refuses to change the files of checkout `at` under someone else's work. */
	async function nobodyIn(
		at: string,
		worktrees: readonly string[],
		machine: MachineHost,
		location: Location,
		session: SessionId,
		allowIdle: boolean,
		ctx: Root,
	) {
		const placed = async (folder: string) => {
			const found = await placedFolder(machine.env, folder, ctx);
			return found.ok ? found.value : undefined;
		};
		const root = await placed(at);
		if (root === undefined) return;
		const roots = (await Promise.all(worktrees.map(placed))).filter((each) => each !== undefined);
		const others = await othersIn(root, roots, location.machine, session, ctx);
		if (others.running > 0) throw refuse(messages.message("otherAgent"));
		if (others.sessions > 0 && !allowIdle) throw refuse(messages.message("otherSession"));
	}

	/** Runs Git for `choice` and moves the session to the checkout it ends in. `ran`: once Git is done. */
	async function prepare(
		session: SessionId,
		location: Location,
		choice: Choice,
		when: "start" | "change",
		ran: () => Promise<void>,
		ctx: Root,
	) {
		const machine = await reach(session, location.machine, ctx);
		const git = gitOn(machine, location.folder, ctx);
		const place = await placeIn(git);
		if (place === undefined) throw refuse(messages.message("notARepository"));
		await inTurn(`${location.machine} ${place.common}`, async () => {
			const plan = await planFor(git, place, choice);
			if (plan.switches)
				await nobodyIn(plan.root, place.worktrees, machine, location, session, when === "start", ctx);
			try {
				await plan.run();
			} catch (error) {
				if (await isAt(git, choice.branch, plan.root).catch(() => false)) await ran();
				throw error;
			}
			await ran();
			const folder = `${plan.root}/${place.prefix}`.replace(/\/$/, "");
			const target = await placedFolder(machine.env, folder, ctx);
			if (!target.ok) throw refuse(messages.message("missing", folder));
			if (target.value !== location.folder)
				await move(session, { machine: location.machine, folder: target.value }, ctx);
		});
	}

	/** Moves the session to the repository folder, then removes its worktree; back again if Git refuses. */
	async function remove(session: SessionId, location: Location, ctx: Root) {
		const machine = await reach(session, location.machine, ctx);
		const git = gitOn(machine, location.folder, ctx);
		const place = await placeIn(git);
		if (place === undefined) throw refuse(messages.message("notARepository"));
		await inTurn(`${location.machine} ${place.common}`, async () => {
			await mayRemove(git, place);
			const links = await losesNothing(git, machine.env, place.root, ctx);
			await nobodyIn(place.root, place.worktrees, machine, location, session, false, ctx);
			const home = place.repository as string;
			let target = await placedFolder(machine.env, `${home}/${place.prefix}`.replace(/\/$/, ""), ctx);
			if (!target.ok) target = await placedFolder(machine.env, home, ctx);
			if (!target.ok) throw refuse(messages.message("missing", home));
			const folder: FolderPath = target.value;
			await move(session, { machine: location.machine, folder }, ctx);
			try {
				const from = gitOn(machine, folder, ctx);
				await unlink(from, machine.env, place.root, links, ctx);
				await removeWorktree(from, place);
			} catch (error) {
				// An open file can stop Windows halfway: what is left is no checkout any more, and no place to work.
				const left = await placeIn(gitOn(machine, location.folder, ctx)).catch(() => undefined);
				if (left?.root !== place.root) throw refuse(messages.message("leftover", place.root));
				await move(session, location, ctx);
				throw error;
			}
		});
	}

	/** Prepares a waiting session, on the server's own time: the page that asked may close. */
	function start(session: SessionId, choice: Choice, attempt: string) {
		if (!server) throw new Error("branches: a session is prepared from work of the server");
		const finish = async (status: Status, ctx: Root) =>
			(await ctx.get(Store, {})).finish({ session, attempt, status }, ctx);
		server.host
			.root(async (ctx) => {
				let now = choice;
				try {
					const { location } = await agentOf(session, ctx);
					if (location === null) throw refuse(messages.message("noLocation"));
					await prepare(
						session,
						location,
						choice,
						"start",
						async () => {
							// The branch exists now: trying again opens it rather than making it twice.
							now = { ...choice, create: null };
						},
						ctx,
					);
					await finish({ kind: "done", at: Date.now() as EpochMs }, ctx);
				} catch (error) {
					await finish({ kind: "failed", choice: now, why: saidOf(error) }, ctx);
				}
			}, BACKGROUND_CONTEXT)
			.catch((error: unknown) => reportError(`branches: preparing session ${session} failed`, error));
	}

	/**
	 * A change to a session that has started, on the server's own time too. Its agent's next request waits meanwhile, and
	 * goes on as before when the change is refused.
	 */
	async function changing(
		session: SessionId,
		what: Work,
		choice: Choice,
		mine: (ctx: Root) => Promise<Location>,
		work: (location: Location, ctx: Root) => Promise<void>,
	): Promise<null> {
		return root(async (ctx) => {
			const location = await mine(ctx);
			const attempt = crypto.randomUUID();
			const store = await ctx.get(Store, {});
			const before = await store.run({ session, attempt, choice, what }, ctx);
			if (before === null) throw refuse(messages.message("ownAgent"));
			let after: Status = before;
			try {
				// Asked once new requests wait: none can slip in between.
				const answers = withAbortSignal(AbortSignal.timeout(ANSWERS_MS), ctx);
				if (await awaitWithContext(agentsRun(session, ctx), answers)) throw refuse(messages.message("ownAgent"));
				await work(location, ctx);
				after = { kind: "done", at: Date.now() as EpochMs };
				return null;
			} finally {
				await store.finish({ session, attempt, status: after }, ctx);
			}
		}, BACKGROUND_CONTEXT).catch((error) => {
			throw asRefusal(error);
		});
	}

	return { root, reach, mayUse, agentOf, made, prepare, remove, start, changing };
}
