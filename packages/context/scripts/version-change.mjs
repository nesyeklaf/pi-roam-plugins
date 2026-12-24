// Changes the plugin's version in one real harness session: the old source, the committed new one, and back.
// Usage: node scripts/version-change.mjs <old-source> [--host <dir holding node_modules>] [--ref <git ref>]
//
// --host picks the Pi Roam to run on: this repository (the default), or an installation such as
// %LOCALAPPDATA%/Pi/install/pi-roam/main-35a7bfff. Everything runs from copies in a temporary directory.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: { host: { type: "string" }, ref: { type: "string", default: "HEAD" } },
});
const repository = resolve(import.meta.dirname, "../../..");
const host = resolve(values.host ?? repository);
const old = positionals[0] && resolve(positionals[0]);
if (!old || !existsSync(join(old, "plugin.json"))) {
	console.error("usage: node scripts/version-change.mjs <old-source> [--host <dir>] [--ref <git ref>]");
	process.exit(2);
}
const run = (command, args, cwd) => {
	const done = spawnSync(command, args, { cwd, encoding: "utf8" });
	if (done.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${done.stderr || done.error}`);
	return done.stdout.trim();
};

const dir = mkdtempSync(join(tmpdir(), "context-version-"));
try {
	// Links are left out: they would lead back into the source, and nothing here needs them.
	const unused = /[\\/]node_modules[\\/](@biomejs|@typescript|typescript)$/;
	cpSync(join(host, "node_modules"), join(dir, "node_modules"), {
		recursive: true,
		filter: (path) => !unused.test(path) && !lstatSync(path).isSymbolicLink(),
	});
	run("git", ["archive", "-o", join(dir, "new.tar"), values.ref, "packages/context"], repository);
	mkdirSync(join(dir, "export"));
	// Relative names only: GNU tar reads "C:" as a remote host.
	run("tar", ["-xf", "../new.tar"], join(dir, "export"));
	cpSync(join(dir, "export", "packages", "context"), join(dir, "new"), { recursive: true });
	cpSync(old, join(dir, "old"), {
		recursive: true,
		filter: (path) => !/[\\/](node_modules|test|\.git)$/.test(path),
	});
	cpSync(join(import.meta.dirname, "version-change.case.mjs"), join(dir, "case.test.mjs"));
	writeFileSync(join(dir, "package.json"), '{"type":"module"}');
	const build = join(host, "build-info.json");
	const roam = JSON.parse(readFileSync(join(dir, "node_modules/@earendil-works/pi-roam/package.json"), "utf8"));
	console.log(
		`Pi Roam ${roam.version} (${existsSync(build) ? JSON.parse(readFileSync(build, "utf8")).sha : "npm package"}), ` +
			`new source ${run("git", ["rev-parse", "--short", values.ref], repository)}, old source ${old}, Node ${process.version}`,
	);
	const test = spawnSync(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=600000",
			"--test-force-exit",
			"case.test.mjs",
		],
		{ cwd: dir, stdio: "inherit" },
	);
	process.exitCode = test.status ?? 1;
} finally {
	rmSync(dir, { recursive: true, force: true });
}
