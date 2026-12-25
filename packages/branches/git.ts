// What the plugin does with Git, as plain functions over `Run`: one Git command on the session's machine. Paths are
// Git's own spelling, forward slashes on Windows too. Nothing here forces: a change that would lose work is refused, by
// Git where it can tell and by a check before it where it can't.

import type { MessageData } from "@earendil-works/pi-roam/v1";
import { type Choice, type Look, messages, type Ref } from "./plugin.ts";

/** Runs `git <args>` in `at` (the folder asked about when left out) and answers its stdout; throws `GitError`. */
export type Run = (
	args: readonly string[],
	options?: { readonly at?: string; readonly slow?: true },
) => Promise<string>;

/** A command that failed (`message`: Git's own words), or a request refused before one ran; `said` is for people. */
export class GitError extends Error {
	readonly said: MessageData;
	constructor(message: string, said: MessageData = messages.message("gitSaid", message)) {
		super(message);
		this.said = said;
	}
}

/** Refuses with a message of the plugin's. */
export const refused = (said: MessageData) => new GitError(said.key, said);

/** The most refs a look answers. */
export const REFS_MAX = 1000;

const HEADS = "refs/heads/";

type Place = {
	/** The checkout the folder is in, and the folder below it ("" for the checkout itself, else with a trailing slash). */
	readonly root: string;
	readonly prefix: string;
	/** The checkout made by `git clone` or `git init`; none for a bare repository. */
	readonly repository: string | undefined;
	/** The repository's name and the folder new worktrees go in. */
	readonly name: string;
	readonly parent: string;
	/** Shared by all worktrees of the repository: what one change at a time is counted by. */
	readonly common: string;
	readonly linked: boolean;
	/** Every checkout of the repository. */
	readonly worktrees: readonly string[];
};

/** Where the folder is in its repository, or `undefined` outside one. */
export async function placeIn(run: Run): Promise<Place | undefined> {
	let found: string;
	try {
		found = await run([
			"rev-parse",
			"--path-format=absolute",
			"--show-toplevel",
			"--git-common-dir",
			"--git-dir",
			"--show-prefix",
		]);
	} catch (error) {
		if (error instanceof GitError && /not a git repository|must be run in a work tree/i.test(error.message))
			return undefined;
		throw error;
	}
	const [root = "", common = "", own = "", prefix = ""] = found.split("\n");
	const linked = own !== common;
	const listed = await run(["worktree", "list", "--porcelain"]);
	const worktrees = [...listed.matchAll(/^worktree (.+)$/gm)].map(([, path]) => path as string);
	// The first is the repository's own: for a bare one, and in a submodule, Git names its data folder instead.
	const first = worktrees[0] ?? root;
	const repository = linked ? (first === common ? undefined : first) : root;
	const base = repository ?? common.replace(/\/\.git$/, "");
	const slash = base.lastIndexOf("/");
	return {
		root,
		prefix,
		repository,
		name: base.slice(slash + 1).replace(/\.git$/, ""),
		parent: base.slice(0, slash + 1),
		common,
		linked,
		worktrees: linked ? worktrees : [root, ...worktrees.slice(1)],
	};
}

async function refsOf(run: Run): Promise<Ref[]> {
	const rows = await run([
		"for-each-ref",
		"--sort=-committerdate",
		"--format=%(refname)%00%(worktreepath)%00%(symref)",
		HEADS,
		"refs/remotes/",
	]);
	const refs: Ref[] = [];
	for (const row of rows.split("\n")) {
		const [ref = "", path = "", symbolic = ""] = row.split("\0");
		// `refs/remotes/origin/HEAD` only points at another one.
		if (symbolic !== "" && !ref.startsWith(HEADS)) continue;
		if (ref.startsWith(HEADS)) refs.push({ name: ref.slice(HEADS.length), remote: "", path });
		else {
			const [, , remote = "", ...name] = ref.split("/");
			if (name.length > 0) refs.push({ name: name.join("/"), remote, path: "" });
		}
	}
	return refs;
}

/** Whether `branch` is checked out in `root`: a hook can fail a change that Git has already made. */
export const isAt = async (run: Run, branch: string, root: string) =>
	(await refsOf(run)).some((ref) => ref.remote === "" && ref.name === branch && ref.path === root);

/** The checked-out branch, "" for a detached HEAD. */
async function branchAt(run: Run, at?: string): Promise<string> {
	try {
		return await run(["symbolic-ref", "--quiet", "--short", "HEAD"], at === undefined ? {} : { at });
	} catch (error) {
		if (error instanceof GitError) return "";
		throw error;
	}
}

/** The remote new branches start from: `origin`, else the first. */
async function remoteOf(run: Run): Promise<string | undefined> {
	const remotes = (await run(["remote"])).split("\n").filter(Boolean);
	return remotes.includes("origin") ? "origin" : remotes[0];
}

/** What the picker shows for a folder; `null` outside a repository. Reads only, and never the network. */
export async function look(run: Run): Promise<Look | null> {
	const place = await placeIn(run);
	if (place === undefined) return null;
	const [branch, refs, remote] = await Promise.all([branchAt(run), refsOf(run), remoteOf(run)]);
	const home = place.repository;
	return {
		root: place.root,
		repository: home ?? "",
		name: place.name,
		linked: place.linked,
		branch,
		repositoryBranch: home === undefined ? "" : home === place.root ? branch : await branchAt(run, home),
		remote: remote ?? "",
		refs: refs.slice(0, REFS_MAX),
		more: refs.length > REFS_MAX,
	};
}

/** The folder of a new worktree for `branch`. */
export const worktreeFolder = (place: Pick<Place, "parent" | "name">, branch: string) =>
	`${place.parent}${place.name}-${branch.replaceAll("/", "-")}`;

/** What a choice comes to, before anything changed: the checkout it ends in, and the change to make, if any. */
export type Plan = {
	readonly root: string;
	/** Whether files in an existing checkout change, under whoever works there. */
	readonly switches: boolean;
	readonly run: () => Promise<void>;
};

/**
 * Checks `choice` against the repository as it is now. A fetch may already run here: it only updates what the
 * repository knows about its remote.
 */
export async function planFor(run: Run, place: Place, choice: Choice): Promise<Plan> {
	const { branch, create } = choice;
	if (branch.startsWith("-") || branch === "HEAD") throw refused(messages.message("notAName", branch));
	const refs = await refsOf(run);
	const local = refs.find((ref) => ref.remote === "" && ref.name === branch);
	const inRepository = choice.where === "repository";
	if (inRepository && place.repository === undefined) throw refused(messages.message("bare"));

	if (create !== null) {
		await run(["check-ref-format", `${HEADS}${branch}`]).catch(() => {
			throw refused(messages.message("notAName", branch));
		});
		if (local) throw refused(messages.message("exists", branch));
	}

	if (create === null && local && local.path !== "") {
		// Git holds a worktree by this lock while it fills it. One it was stopped in lacks files that then look deleted.
		const listed = (await run(["worktree", "list", "--porcelain"])).split("\n\n");
		if (listed.some((each) => each.startsWith(`worktree ${local.path}\n`) && /^locked initializing$/m.test(each)))
			throw refused(messages.message("unfinished", local.path));
		await needsFolder(run, place, `${HEADS}${branch}`, branch);
		return { root: local.path, switches: false, run: async () => {} };
	}

	if (inRepository) {
		const at = place.repository as string;
		// From a worktree: its folder may be missing where the new branch starts.
		if (create !== null && place.root !== at)
			await needsFolder(run, place, await run(["rev-parse", "HEAD"], { at }), (await branchAt(run, at)) || "HEAD");
		if (create !== null)
			return {
				root: at,
				switches: true,
				run: async () => void (await run(["switch", "--no-track", "-c", branch], { at, slow: true })),
			};
		const from = local ? undefined : remoteRef(refs, branch);
		await needsFolder(run, place, from ? `refs/remotes/${from}` : `${HEADS}${branch}`, branch);
		// Git switches away from commits no branch or tag has, and nothing but its log would name them then.
		if (
			(await branchAt(run, at)) === "" &&
			(await run(["for-each-ref", "--contains", "HEAD", "--count=1"], { at })) === ""
		)
			throw refused(messages.message("detachedLoss"));
		return {
			root: at,
			switches: true,
			run: async () =>
				// Git overwrites ignored files without a word unless told not to.
				void (await run(
					["switch", "--no-overwrite-ignore", ...(from ? ["--track", "-c", branch, from] : [branch])],
					{ at, slow: true },
				)),
		};
	}

	const root = worktreeFolder(place, branch);
	if (create === null) {
		const from = local ? undefined : remoteRef(refs, branch);
		await needsFolder(run, place, from ? `refs/remotes/${from}` : `${HEADS}${branch}`, branch);
		return {
			root,
			switches: false,
			run: async () =>
				from
					? await addWithBranch(run, "--track", branch, root, from)
					: void (await run(["worktree", "add", root, branch], { slow: true })),
		};
	}
	const base = await baseFor(run, create.base, refs);
	await needsFolder(run, place, base.commit, base.label);
	return {
		root,
		switches: false,
		run: () => addWithBranch(run, "--no-track", branch, root, base.commit),
	};
}

/** The remote branch `branch` names when it has no local one: `origin`'s first. */
function remoteRef(refs: readonly Ref[], branch: string): string {
	const found = refs.filter((ref) => ref.remote !== "" && ref.name === branch);
	const ref = found.find(({ remote }) => remote === "origin") ?? found[0];
	if (!ref) throw refused(messages.message("gone", branch));
	return `${ref.remote}/${ref.name}`;
}

/** The commit a new worktree's branch starts at, fetched first when it is a remote's. */
async function baseFor(
	run: Run,
	base: NonNullable<Choice["create"]>["base"],
	refs: readonly Ref[],
): Promise<{ readonly commit: string; readonly label: string }> {
	const commitOf = async (ref: string, label: string) => ({
		commit: await run(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]),
		label,
	});
	if (base !== null && !refs.some((ref) => ref.name === base.name && ref.remote === base.remote))
		throw refused(messages.message("gone", base.name));
	if (base !== null && base.remote === "") return commitOf(HEADS + base.name, base.name);

	const remote = base?.remote ?? (await remoteOf(run));
	if (remote === undefined) return commitOf("HEAD", "HEAD");
	const name = base?.name ?? (await defaultBranch(run, remote));
	const ref = `refs/remotes/${remote}/${name}`;
	await run(["fetch", "--no-tags", "--end-of-options", remote, `+${HEADS}${name}:${ref}`], { slow: true });
	return commitOf(ref, `${remote}/${name}`);
}

/** The branch the remote itself says is its default: the local note of it is missing or old in many checkouts. */
async function defaultBranch(run: Run, remote: string): Promise<string> {
	const said = await run(["ls-remote", "--symref", "--end-of-options", remote, "HEAD"], { slow: true });
	const name = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(said)?.[1];
	if (name === undefined) throw refused(messages.message("noDefault", remote));
	return name;
}

/** Refuses a commit without the project's folder: the session would start somewhere else than it says. */
async function needsFolder(run: Run, place: Place, commit: string, label: string) {
	if (place.prefix === "") return;
	const folder = place.prefix.slice(0, -1);
	const kind = await run(["cat-file", "-t", `${commit}:${folder}`]).catch(() => "");
	if (kind !== "tree") throw refused(messages.message("noFolder", folder, label));
}

/**
 * Adds a worktree at `root` with new branch `branch` from `from`. When that fails after Git made the branch, the unused
 * branch goes again, so that a retry does not fail on it: only while no checkout has it and it is still at `from`.
 */
async function addWithBranch(run: Run, track: string, branch: string, root: string, from: string) {
	const start = await run(["rev-parse", "--verify", "--end-of-options", `${from}^{commit}`]);
	// A fetch may have taken a while. A branch someone made meanwhile is theirs, not one to clean up below.
	if ((await refsOf(run)).some((ref) => ref.remote === "" && ref.name === branch))
		throw refused(messages.message("exists", branch));
	try {
		await run(["worktree", "add", track, "-b", branch, root, from], { slow: true });
	} catch (error) {
		const left = (await refsOf(run).catch(() => [])).find((ref) => ref.remote === "" && ref.name === branch);
		const now = left && (await run(["rev-parse", "--verify", `${HEADS}${branch}`]).catch(() => ""));
		if (left?.path === "" && now === start) await run(["branch", "-D", branch]).catch(() => {});
		throw error;
	}
}

/** Renames local branch `from`. The folder keeps its name, and so does the branch on the remote. */
export async function rename(run: Run, from: string, to: string): Promise<void> {
	if (from.startsWith("-") || to.startsWith("-")) throw refused(messages.message("notAName", to));
	await run(["branch", "-m", from, to]);
}

/** Refuses to remove the worktree the folder is in while something in it would be lost for good. */
export async function mayRemove(run: Run, place: Place): Promise<void> {
	if (!place.linked) throw refused(messages.message("notAWorktree"));
	if (place.repository === undefined) throw refused(messages.message("bareBack"));
	// Git deletes a worktree inside this one with it, whatever work it holds, when its folder is ignored here.
	const inside = place.worktrees.find((path) => path.startsWith(`${place.root}/`));
	if (inside !== undefined) throw refused(messages.message("nested", inside));
	if ((await branchAt(run, place.root)) === "") throw refused(messages.message("detachedLoss"));
	const changed = (await run(["status", "--porcelain", "--untracked-files=normal"], { at: place.root }))
		.split("\n")
		.filter(Boolean).length;
	if (changed > 0) throw refused(messages.message("dirty", changed));
}

/** Removes the worktree the folder is in. Git checks for changes again; its branch stays. */
export async function removeWorktree(run: Run, place: Place): Promise<void> {
	await run(["worktree", "remove", "--", place.root], { at: place.repository as string, slow: true });
}
