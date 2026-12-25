import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitError, type Run } from "../git.ts";

// The person's own Git settings must not decide a test.
const env = {
	...process.env,
	GIT_CONFIG_GLOBAL: join(tmpdir(), "roamkit-no-such-config"),
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_AUTHOR_NAME: "Test",
	GIT_AUTHOR_EMAIL: "test@example.com",
	GIT_COMMITTER_NAME: "Test",
	GIT_COMMITTER_EMAIL: "test@example.com",
	GIT_TERMINAL_PROMPT: "0",
	LC_ALL: "C",
};

const slashes = (path: string) => path.replaceAll("\\", "/");

/** A repository `app` on `main` with folder `apps/web`, a file `.env` it ignores, and a remote `origin` beside it. */
export function repository() {
	const temp = realpathSync.native(mkdtempSync(join(tmpdir(), "branches-")));
	const at = (path: string) => slashes(join(temp, path));
	const git = (folder: string, ...args: string[]) =>
		execFileSync("git", args, { cwd: at(folder), env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const write = (path: string, text: string) => {
		mkdirSync(join(temp, path, ".."), { recursive: true });
		writeFileSync(join(temp, path), text);
	};
	const commit = (folder: string, message: string) => {
		git(folder, "add", ".");
		git(folder, "commit", "-m", message);
	};
	git("", "init", "-q", "--bare", "-b", "main", "origin.git");
	git("", "init", "-q", "-b", "main", "app");
	// The server runs Git with the settings of this machine: both must read the files alike.
	git("app", "config", "core.autocrlf", "false");
	write("app/a.txt", "one\n");
	write("app/apps/web/b.txt", "web\n");
	write("app/.gitignore", ".env\n");
	commit("app", "first");
	git("app", "remote", "add", "origin", at("origin.git"));
	git("app", "push", "-q", "-u", "origin", "main");
	return {
		temp,
		at,
		git,
		write,
		commit,
		/** `Run` as the server gives it, for `folder`. */
		run:
			(folder = "app"): Run =>
			async (args, { at: cwd = at(folder) } = {}) => {
				try {
					return execFileSync("git", args, {
						cwd,
						env,
						encoding: "utf8",
						stdio: ["ignore", "pipe", "pipe"],
					}).replace(/\n$/, "");
				} catch (error) {
					throw new GitError((error as { stderr: string }).stderr);
				}
			},
		remove: () => rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }),
	};
}
