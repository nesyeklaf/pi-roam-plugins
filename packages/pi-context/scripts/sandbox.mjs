// A temporary directory with a copy of one Pi Roam's node_modules and the committed plugin source, for the scripts
// that need a whole harness. Nothing outside it is written.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repository = resolve(import.meta.dirname, "../../..");

const run = (command, args, cwd) => {
	const done = spawnSync(command, args, { cwd, encoding: "utf8" });
	if (done.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${done.stderr || done.error}`);
	return done.stdout.trim();
};

/** `host` holds the node_modules to run on: the repository (default) or an installed build. `new` is `ref`. */
export function sandbox(prefix, { host, ref }) {
	const from = resolve(host ?? repository);
	const dir = mkdtempSync(join(tmpdir(), prefix));
	// Windows can hold a file for a moment after its process ended.
	const retry = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
	const close = () => rmSync(dir, retry);
	try {
		// Links are left out: they would lead back into the source, and nothing here needs them.
		const unused = /[\\/]node_modules[\\/](@biomejs|@typescript|typescript)$/;
		// A second attempt: copying thousands of files fails now and then on Windows.
		const copy = () =>
			cpSync(join(from, "node_modules"), join(dir, "node_modules"), {
				recursive: true,
				force: true,
				filter: (path) => !unused.test(path) && !lstatSync(path).isSymbolicLink(),
			});
		try {
			copy();
		} catch {
			copy();
		}
		run("git", ["archive", "-o", join(dir, "new.tar"), ref, "packages/pi-context"], repository);
		mkdirSync(join(dir, "export"));
		// Relative names only: GNU tar reads "C:" as a remote host.
		run("tar", ["-xf", "../new.tar"], join(dir, "export"));
		cpSync(join(dir, "export", "packages", "pi-context"), join(dir, "new"), { recursive: true });
		writeFileSync(join(dir, "package.json"), '{"type":"module"}');
		const roam = JSON.parse(readFileSync(join(dir, "node_modules/@earendil-works/pi-roam/package.json"), "utf8"));
		const build = join(from, "build-info.json");
		const sha = existsSync(build) ? JSON.parse(readFileSync(build, "utf8")).sha.slice(0, 12) : "npm package";
		const commit = run("git", ["rev-parse", "--short", ref], repository);
		const label = `Pi Roam ${roam.version} (${sha}), source ${commit}, Node ${process.version}`;
		/** Runs the test file `file` of this directory, copied from scripts/ under `name`. */
		const test = (file, env = {}) => {
			cpSync(join(import.meta.dirname, file), join(dir, "case.test.mjs"));
			cpSync(join(import.meta.dirname, "request.mjs"), join(dir, "request.mjs"));
			const args = [
				"--disable-warning=ExperimentalWarning",
				"--import",
				"@earendil-works/pi-roam/v1/testing/register",
			];
			args.push("--test", "--test-timeout=3600000", "--test-force-exit", "case.test.mjs");
			const done = spawnSync(process.execPath, args, {
				cwd: dir,
				stdio: "inherit",
				env: { ...process.env, ...env },
			});
			return done.status ?? 1;
		};
		/** Replaces `find`, which must be there, in a file of this directory. */
		const patch = (file, find, replacement) => {
			const path = join(dir, file);
			const text = readFileSync(path, "utf8");
			if (!text.includes(find)) throw new Error(`${file} no longer holds: ${find}`);
			writeFileSync(
				path,
				text.replace(find, () => replacement),
			);
		};
		return { dir, label, test, patch, close };
	} catch (error) {
		close();
		throw error;
	}
}
