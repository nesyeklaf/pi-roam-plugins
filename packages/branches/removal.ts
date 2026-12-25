// What Git deletes with a worktree without a word: its own check sees neither edits it was told to ignore nor what lies
// in ignored folders, and on Windows it empties folders outside that a junction in the worktree leads to.

import { type Context, pathBelow } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { GitError, type Run, refused } from "./git.ts";
import { messages } from "./plugin.ts";

type Files = MachineHost["env"];

/** How many folders are read at once. */
const AT_ONCE = 32;

/**
 * Refuses to delete the worktree at `root` while that would lose work nobody was told about. Answers the links in it
 * that Git for Windows stumbles over (pnpm makes them): it deletes the folder behind one, then stops at the link.
 */
export async function losesNothing(run: Run, files: Files, root: string, context: Context): Promise<readonly string[]> {
	const tracked = await noHiddenEdits(run, files, root, context);
	const links: string[] = [];
	// `C:/…`, or `//server/share/…` on a network.
	const windows = /^([a-z]:|\/\/)/i.test(root);
	const home = await files.canonicalPath(root, context);
	if (!home.ok) throw new GitError(home.error.message);

	let folders = [root];
	while (folders.length > 0) {
		const deeper: string[] = [];
		for (let at = 0; at < folders.length; at += AT_ONCE)
			await Promise.all(
				folders.slice(at, at + AT_ONCE).map(async (folder) => {
					const listed = await files.listDir(folder, context);
					if (!listed.ok) {
						if (listed.error.code === "not_found") return;
						throw new GitError(listed.error.message);
					}
					for (const { name, path, kind } of listed.value) {
						// The worktree's own `.git` aside, this is another repository, with work of its own.
						if (name.toLowerCase() === ".git" && folder !== root)
							throw refused(messages.message("repositoryInside", folder));
						if (kind === "directory") deeper.push(path);
						else if (kind === "symlink" && windows) {
							const own = path.slice(root.length + 1).replaceAll("\\", "/");
							// A real symbolic link, which Git deletes without following it.
							if (tracked.links.has(own)) continue;
							// In place of a tracked folder: without the link Git would miss its files and stop.
							if (tracked.folders.has(own)) throw refused(messages.message("linkOut", path));
							await staysInside(files, home.value, path, context);
							links.push(path);
						}
					}
				}),
			);
		folders = deeper;
	}
	return links;
}

/** Deletes `links`, not what is behind them. A locked worktree keeps them, as Git will refuse to remove it. */
export async function unlink(run: Run, files: Files, root: string, links: readonly string[], context: Context) {
	if (links.length === 0) return;
	const lock = await files.exists(
		await run(["rev-parse", "--path-format=absolute", "--git-path", "locked"], { at: root }),
		context,
	);
	if (!lock.ok || lock.value) return;
	for (const link of links) {
		const gone = await files.remove(link, { recursive: false, force: true }, context);
		if (!gone.ok) throw new GitError(gone.error.message);
	}
}

/** Refuses a link that leads out of `home`: Git for Windows deletes what is in the folder behind a junction. */
async function staysInside(files: Files, home: string, link: string, context: Context) {
	const target = await files.canonicalPath(link, context);
	if (target.ok ? pathBelow(home, target.value) !== undefined : target.error.code === "not_found") return;
	throw refused(messages.message("linkOut", link));
}

/** What Git tracks in the worktree: its symbolic links, and the folders above its files, by path. */
type Tracked = { readonly links: ReadonlySet<string>; readonly folders: ReadonlySet<string> };

/** Refuses while a file is there that Git was told not to look at (`--skip-worktree`, `--assume-unchanged`). */
async function noHiddenEdits(run: Run, files: Files, root: string, context: Context): Promise<Tracked> {
	const links = new Set<string>();
	const folders = new Set<string>();
	for (const entry of (await run(["ls-files", "-v", "-s", "-z"], { at: root })).split("\0")) {
		// `<tag> <mode> <object> <stage><tab><path>`
		const [, tag = "", mode, file = ""] = /^(\S) (\d+) \S+ \d\t(.*)$/s.exec(entry) ?? [];
		if (mode === "120000") links.add(file);
		for (
			let at = file.lastIndexOf("/");
			at > 0 && !folders.has(file.slice(0, at));
			at = file.lastIndexOf("/", at - 1)
		)
			folders.add(file.slice(0, at));
		// "S": left out of a sparse checkout, so usually not there; a lowercase letter: assumed unchanged.
		if (!/[a-zS]/.test(tag)) continue;
		const there = await files.exists(`${root}/${file}`, context);
		if (!there.ok || there.value) throw refused(messages.message("hiddenEdits", file));
	}
	return { links, folders };
}
