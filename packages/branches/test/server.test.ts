import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	callerKeyOf,
	type EpochMs,
	type FolderPath,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	sleep,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, type PagePerson, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Checkout, type Choice, Draft, Repository } from "../plugin.ts";
import { rootOf } from "../sessions.ts";
import { Store } from "../store.ts";
import { repository } from "./repository.ts";

const CHOICE: Choice = { where: "worktree", branch: "feat/x", create: { base: null } };
const make = (branch: string, where: Choice["where"] = "worktree"): Choice => ({
	where,
	branch,
	create: { base: null },
});

async function started(ctx: Context) {
	let server = await testServer({ plugins: [`${import.meta.dirname}/..`], leaveOut: ["ssh"] }, ctx);
	const repo = repository();
	const me = await owner(server, ctx);
	const by = { kind: "person", person: me.person } as const;
	const asServer = <T>(work: (root: Ctx<PiRoamPrincipal>) => Promise<T>) => server.host.root(work, ctx);
	const project = await asServer(async (root) => {
		const things = await root.get(Things, {});
		const input = { folder: repo.at("app") as FolderPath };
		return (
			await makeWorkspace(things, Project, { workspace: await things.pi({}, root), name: "App", by, input }, root)
		).workspace;
	});
	const locationOf = (session: SessionId) =>
		asServer(async (root) => {
			const { answer } = await root.get(SessionAccess, {
				session,
				callerKey: callerKeyOf({ kind: "agent", session }),
			});
			const own = await until(answer, (value) => value !== null, root);
			assert.ok(own);
			const agent = await root.get(AgentKind.contract, { workspace: session, thing: own.agentThing });
			const at = await until(agent.location, (value) => value !== null, root);
			assert.ok(at);
			return at;
		});
	return {
		repo,
		me,
		by,
		project,
		asServer,
		locationOf,
		get server() {
			return server;
		},
		async restart() {
			server = await server.restart(ctx);
		},
		/** A session of the project, or of one for `folder`. */
		session: (folder?: string) =>
			asServer(async (root) => {
				const things = await root.get(Things, {});
				const at =
					folder === undefined
						? project
						: (
								await makeWorkspace(
									things,
									Project,
									{
										workspace: await things.pi({}, root),
										name: "Other",
										by,
										input: { folder: folder as FolderPath },
									},
									root,
								)
							).workspace;
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: at, name: "One", by, input: {} },
					root,
				);
				return sessionOf(made.workspace);
			}),
		as: async <T>(who: PagePerson | PiRoamPrincipal, work: (root: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			(await server.client(who as PiRoamPrincipal, ctx)).root(work, ctx),
		status: (session: SessionId) =>
			asServer(
				async (root) => (await (await root.get(Store, {})).starts.one.page({ session }, 1, root)).items[0]?.status,
			),
		async close() {
			await server.close(BACKGROUND_CONTEXT);
			repo.remove();
		},
	};
}

function story(name: string, tell: (kit: Awaited<ReturnType<typeof started>>, ctx: Context) => Promise<void>) {
	it(name, { timeout: 80_000 }, async () => {
		const ctx = withAbortSignal(AbortSignal.timeout(70_000), BACKGROUND_CONTEXT);
		const kit = await started(ctx);
		try {
			await tell(kit, ctx);
		} finally {
			await kit.close();
		}
	});
}

const configure = async (session: SessionId, root: Ctx<PiRoamPrincipal>) => {
	const own = withTicks(await root.get(Checkout, { session }), "configure");
	assert.ok(own);
	return own;
};

/** The key of the refusal a person reads. */
async function refusal(call: Promise<unknown>): Promise<string | undefined> {
	try {
		await call;
	} catch (error) {
		const { details } = error as { details?: { message?: { key: string } } };
		return details?.message?.key.split(".").at(-1);
	}
	return assert.fail("not refused");
}

it("finds the innermost checkout of a folder", () => {
	const roots = ["/r/app", "/r/app/trees/x", "/r/app-y"];
	assert.equal(rootOf(roots, "/r/app/src"), "/r/app");
	assert.equal(rootOf(roots, "/r/app/trees/x/src"), "/r/app/trees/x");
	assert.equal(rootOf(roots, "/r/app-y"), "/r/app-y");
	assert.equal(rootOf(roots, "/r/application"), undefined);
});

story("gives a choice only to the session it was made for", async ({ asServer, session, by, project, locationOf }) => {
	const own = await session();
	const { person: me } = by;
	const location = await locationOf(own);
	const now = Date.now();
	const made = (at: number, over: object = {}) => ({
		session: own,
		at: at as EpochMs,
		workspace: project,
		location,
		...over,
	});
	const draft = { draft: "d", person: me, workspace: project, ...location, choice: CHOICE };
	const other = "someone" as PersonId;
	await asServer(async (root) => {
		const store = await root.get(Store, {});
		await store.saveDraft(draft, root);
		const at = Date.now() + 1;
		const link = (each: ReturnType<typeof made>, who = me) =>
			store.link({ draft: "d", person: who, made: each, attempt: "a" }, root);
		// Another person, a session made before the choice, another place, another folder.
		assert.equal(await link(made(at), other), null);
		assert.equal(await link(made(now - 1000)), null);
		assert.equal(await link(made(at, { workspace: null })), null);
		assert.equal(await link(made(at, { location: { ...location, folder: ids.folder("/elsewhere") } })), null);
		// Its session is held for it, and asked once: the answer stays.
		const begun = await store.begin({ made: made(at), person: me }, root);
		assert.deepEqual(begun, { kind: "ask", choice: CHOICE });
		assert.deepEqual(await link(made(at)), CHOICE);
		assert.equal((await store.begin({ made: made(at), person: me }, root)).kind, "working");
		// Given away once.
		assert.equal(await link(made(at)), null);
		// Only the newest run's outcome counts.
		await store.finish({ session: own, attempt: "old", status: { kind: "done", at: at as EpochMs } }, root);
		assert.equal((await store.begin({ made: made(at), person: me }, root)).kind, "working");
	});
});

story(
	"does not hold a session for a choice given up long before",
	async ({ asServer, session, by, project, locationOf }) => {
		const own = await session();
		const location = await locationOf(own);
		await asServer(async (root) => {
			const store = await root.get(Store, {});
			await store.saveDraft(
				{ draft: "d", person: by.person, workspace: project, ...location, choice: CHOICE },
				root,
			);
			await store.holdDraft({ draft: "d", held: Date.now() as EpochMs }, root);
			const made = { session: own, at: (Date.now() + 120_000) as EpochMs, workspace: project, location };
			assert.deepEqual(await store.begin({ made, person: by.person }, root), { kind: "free" });
		});
	},
);

story("asks after a restart that cut a start off, and lets a started session go on", async (kit) => {
	const [starting, changing] = [await kit.session(), await kit.session()];
	await kit.asServer(async (root) => {
		const store = await root.get(Store, {});
		const location = await kit.locationOf(starting);
		await store.saveDraft(
			{ draft: "d", person: kit.by.person, workspace: kit.project, ...location, choice: CHOICE },
			root,
		);
		const made = { session: starting, at: (Date.now() + 1) as EpochMs, workspace: kit.project, location };
		assert.ok(await store.link({ draft: "d", person: kit.by.person, made, attempt: "a" }, root));
		assert.ok(await store.run({ session: changing, attempt: "b", choice: CHOICE, what: "change" }, root));
	});
	await kit.restart();
	await kit.asServer(async (root) => {
		await root.get(Store, {});
	});
	const status = await kit.status(starting);
	assert.equal(status?.kind, "failed");
	assert.match(status?.kind === "failed" ? status.why.key : "", /interrupted$/);
	assert.equal((await kit.status(changing))?.kind, "done");
});

story("changes a session one at a time and leaves shared folders alone", async (kit) => {
	const { repo, me } = kit;
	const [one, two] = [await kit.session(), await kit.session()];
	await kit.as(me, async (root) => {
		const [first, second] = [await configure(one, root), await configure(two, root)];
		// Both work in the repository folder: neither may switch it under the other.
		assert.equal(await refusal(first.change(make("x", "repository"), root)), "otherSession");
		assert.equal(repo.git("app", "branch", "--show-current"), "main");
		// The same new branch from two sessions at once: one makes it, the other hears that it exists.
		const both = await Promise.allSettled([first.change(make("same"), root), second.change(make("same"), root)]);
		assert.deepEqual(both.map(({ status }) => status).toSorted(), ["fulfilled", "rejected"]);
		assert.equal(repo.git("app", "worktree", "list").split("\n").length, 2);
	});
	const folders = await Promise.all([one, two].map(async (each) => (await kit.locationOf(each)).folder));
	assert.equal(new Set(folders).size, 2);
	// A refusal lets the agent go on as before.
	assert.ok([await kit.status(one), await kit.status(two)].every((status) => status?.kind !== "working"));
});

story("moves back when a worktree can't be removed", async (kit) => {
	const { repo, me } = kit;
	const session = await kit.session();
	await kit.as(me, async (root) => {
		const own = await configure(session, root);
		await own.change(make("one"), root);
		const there = (await kit.locationOf(session)).folder;
		// Git refuses a locked worktree at the removal itself, after the checks.
		repo.git("app", "worktree", "lock", repo.at("app-one"));
		assert.equal(await refusal(own.remove(root)), "gitSaid");
		assert.equal((await kit.locationOf(session)).folder, there);
		assert.ok(existsSync(repo.at("app-one/a.txt")));
		repo.git("app", "worktree", "unlock", repo.at("app-one"));
		await own.remove(root);
	});
	assert.equal(existsSync(repo.at("app-one")), false);
	assert.equal(repo.git("app", "branch", "--list", "one").trim(), "one");
});

story("lets in only who may use the session and its machine", async (kit, ctx) => {
	const session = await kit.session();
	const { machine, folder } = await kit.locationOf(session);
	const stranger = await person(kit.server, { name: "Stranger" }, ctx);
	const viewer = await person(kit.server, { name: "Viewer", in: [kit.project], role: "viewer" }, ctx);
	for (const who of [stranger, viewer]) {
		await kit.as(who, async (root) => {
			await assert.rejects(async () =>
				(await root.get(Repository, { workspace: kit.project, machine })).look({ folder }, root),
			);
			await assert.rejects(async () =>
				(await root.get(Draft, { draft: who.person })).save(
					{ workspace: kit.project, machine, folder, choice: CHOICE },
					root,
				),
			);
			await assert.rejects(async () => {
				const own = withTicks(await root.get(Checkout, { session }), "configure");
				if (!own) throw new Error("no configure");
				await own.change(CHOICE, root);
			});
		});
	}
	assert.equal(kit.repo.git("app", "worktree", "list").split("\n").length, 1);
	assert.equal(await kit.status(session), undefined);
});

story("finishes what a page asked for after the page has closed", async (kit, ctx) => {
	const { repo } = kit;
	repo.write("app/.git/hooks/post-checkout", "#!/bin/sh\nsleep 3\n");
	chmodSync(repo.at("app/.git/hooks/post-checkout"), 0o755);
	const page = await kit.server.client(kit.me, ctx);
	const location = await kit.locationOf(await kit.session());
	await page.root(async (root) => {
		const draft = await root.get(Draft, { draft: "d" });
		await draft.save({ workspace: kit.project, ...location, choice: make("started") }, root);
	}, ctx);
	const [starting, changing] = [await kit.session(), await kit.session()];
	const gone = page
		.root(async (root) => {
			assert.ok(await (await root.get(Draft, { draft: "d" })).link({ session: starting }, root));
			await (await configure(changing, root)).change(make("changed"), root);
		}, ctx)
		.catch(() => {});
	const reached = async (session: SessionId, kinds: readonly string[]) => {
		for (;;) {
			const status = await kit.status(session);
			if (status && kinds.includes(status.kind)) return status;
			await sleep(100, ctx);
		}
	};
	await reached(changing, ["working"]);
	assert.equal((await kit.status(starting))?.kind, "working");
	await page.close(BACKGROUND_CONTEXT);
	await gone;
	for (const [session, branch] of [
		[starting, "started"],
		[changing, "changed"],
	] as const) {
		assert.equal((await reached(session, ["done", "failed"])).kind, "done");
		assert.equal(repo.git(`app-${branch}`, "branch", "--show-current"), branch);
		assert.match((await kit.locationOf(session)).folder, new RegExp(`app-${branch}$`));
	}
});

story("opens what a failing hook left behind on a retry", async (kit, ctx) => {
	const { repo } = kit;
	const hook = repo.at("app/.git/hooks/post-checkout");
	repo.write("app/.git/hooks/post-checkout", "#!/bin/sh\necho no >&2\nexit 1\n");
	chmodSync(hook, 0o755);
	const location = await kit.locationOf(await kit.session());
	await kit.as(kit.me, async (root) => {
		const draft = await root.get(Draft, { draft: "d" });
		await draft.save({ workspace: kit.project, ...location, choice: make("one") }, root);
		const session = await kit.session();
		const settled = async () => {
			for (;;) {
				const status = await kit.status(session);
				if (status && status.kind !== "working") return status;
				await sleep(100, ctx);
			}
		};
		assert.ok(await draft.link({ session }, root));
		const failed = await settled();
		assert.ok(failed.kind === "failed");
		await (await configure(session, root)).settle({ use: failed.choice }, root);
		assert.equal((await settled()).kind, "done");
		assert.match((await kit.locationOf(session)).folder, /app-one$/);
	});
});

story("removes no worktree with work in it that Git does not see", async (kit) => {
	const { repo } = kit;
	const session = await kit.session();
	await kit.as(kit.me, async (root) => {
		const own = await configure(session, root);
		await own.change(make("one"), root);
		const there = (await kit.locationOf(session)).folder;
		const refusedWith = async (key: string, file: string, text: string) => {
			assert.equal(await refusal(own.remove(root)), key);
			assert.equal(readFileSync(repo.at(file), "utf8"), text);
			assert.equal((await kit.locationOf(session)).folder, there);
		};
		for (const flag of ["skip-worktree", "assume-unchanged"]) {
			repo.git("app-one", "update-index", `--${flag}`, "a.txt");
			repo.write("app-one/a.txt", "hidden\n");
			await refusedWith("hiddenEdits", "app-one/a.txt", "hidden\n");
			repo.git("app-one", "update-index", `--no-${flag}`, "a.txt");
			repo.git("app-one", "restore", "a.txt");
		}
		// Another repository in an ignored folder, with a file of its own.
		repo.write("app/.git/info/exclude", "deps/\nlinks/\n");
		repo.git("", "clone", "-q", repo.at("origin.git"), "app-one/deps/lib");
		repo.write("app-one/deps/lib/new.txt", "new\n");
		await refusedWith("repositoryInside", "app-one/deps/lib/new.txt", "new\n");
		rmSync(repo.at("app-one/deps"), { recursive: true, force: true });

		repo.write("outside/keep.txt", "keep\n");
		mkdirSync(repo.at("app-one/links"));
		symlinkSync(repo.at("outside"), repo.at("app-one/links/out"), "junction");
		// As pnpm lays out `node_modules`: Git for Windows would stop halfway at this one.
		repo.write("app-one/links/.store/lib/index.js", "1\n");
		symlinkSync(repo.at("app-one/links/.store/lib"), repo.at("app-one/links/zlib"), "junction");
		// Git leaves the folder behind a link alone, but not behind a Windows junction.
		if (process.platform === "win32") {
			await refusedWith("linkOut", "outside/keep.txt", "keep\n");
			rmSync(repo.at("app-one/links/out"));
			repo.git("app", "worktree", "lock", repo.at("app-one"));
			await refusedWith("gitSaid", "app-one/links/zlib/index.js", "1\n");
			repo.git("app", "worktree", "unlock", repo.at("app-one"));
		}
		await own.remove(root);
	});
	assert.equal(existsSync(repo.at("app-one")), false);
	assert.equal(readFileSync(repo.at("outside/keep.txt"), "utf8"), "keep\n");
});

story("stops a Git that hangs, and lets the session go on", async (kit) => {
	const { repo } = kit;
	const session = await kit.session();
	repo.write("app/.git/hooks/reference-transaction", "#!/bin/sh\nexec sleep 50\n");
	chmodSync(repo.at("app/.git/hooks/reference-transaction"), 0o755);
	await kit.as(kit.me, async (root) => {
		const own = await configure(session, root);
		const before = Date.now();
		assert.equal(await refusal(own.rename({ from: "main", to: "other" }, root)), "slow");
		assert.ok(Date.now() - before < 45_000);
	});
	assert.equal(repo.git("app", "branch", "--show-current"), "main");
});

/** The same folder through Windows' own network share, where this machine has one. */
const shared = (path: string) => `\\\\localhost\\${path[0]}$${path.slice(2).replaceAll("/", "\\")}`;

if (process.platform === "win32")
	story("deletes nothing behind a junction in place of a submodule, a folder or on a network path", async (kit) => {
		const { repo } = kit;
		repo.git("app", "update-index", "--add", "--cacheinfo", `160000,${repo.git("app", "rev-parse", "HEAD")},sub`);
		repo.git("app", "commit", "-q", "-m", "submodule");
		repo.git("app", "push", "-q", "origin", "main");
		repo.write("app/.git/info/exclude", "links/\n");
		repo.write("outside/keep.txt", "keep\n");
		const kept = () => assert.equal(readFileSync(repo.at("outside/keep.txt"), "utf8"), "keep\n");
		const session = await kit.session();
		await kit.as(kit.me, async (root) => {
			const own = await configure(session, root);
			await own.change(make("one"), root);
			rmSync(repo.at("app-one/sub"), { recursive: true });
			symlinkSync(repo.at("outside"), repo.at("app-one/sub"), "junction");
			assert.equal(repo.git("app-one", "status", "--porcelain"), "");
			assert.equal(await refusal(own.remove(root)), "linkOut");
			kept();
			rmSync(repo.at("app-one/sub"));
			mkdirSync(repo.at("app-one/sub"));

			// The files of a tracked folder, moved to an ignored one and linked back.
			mkdirSync(repo.at("app-one/links"));
			renameSync(repo.at("app-one/apps"), repo.at("app-one/links/apps"));
			symlinkSync(repo.at("app-one/links/apps"), repo.at("app-one/apps"), "junction");
			assert.equal(repo.git("app-one", "status", "--porcelain"), "");
			assert.equal(await refusal(own.remove(root)), "linkOut");
			assert.ok(existsSync(repo.at("app-one/apps/web/b.txt")));
		});
		if (!existsSync(shared(repo.at("app")))) return;
		const network = await kit.session(shared(repo.at("app")));
		await kit.as(kit.me, async (root) => {
			const own = await configure(network, root);
			await own.change(make("two"), root);
			assert.match((await kit.locationOf(network)).folder, /^\\\\localhost/);
			mkdirSync(repo.at("app-two/links"));
			symlinkSync(repo.at("outside"), repo.at("app-two/links/out"), "junction");
			assert.equal(await refusal(own.remove(root)), "linkOut");
			kept();
		});
	});

if (process.platform === "win32")
	story("leaves the session in the repository folder when Windows keeps part of a worktree", async (kit) => {
		const { repo } = kit;
		const session = await kit.session();
		await kit.as(kit.me, async (root) => {
			const own = await configure(session, root);
			const { folder } = await kit.locationOf(session);
			await own.change(make("one"), root);
			const open = spawn(process.execPath, ["-e", "console.log(1); setTimeout(() => {}, 60000)"], {
				cwd: repo.at("app-one/apps/web"),
				windowsHide: true,
			});
			try {
				await once(open.stdout, "data");
				assert.equal(await refusal(own.remove(root)), "leftover");
				assert.equal((await kit.locationOf(session)).folder, folder);
			} finally {
				open.kill();
				await once(open, "exit");
			}
		});
	});
