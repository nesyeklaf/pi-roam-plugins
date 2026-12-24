// Build beside the existing installation. The only activation step is an atomic launcher replacement.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path, { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	buildName,
	command,
	fingerprint,
	upstream as origin,
	replace,
	selected,
	validName,
	verify,
} from "./build-id.mjs";

const here = import.meta.dirname,
	node = process.execPath,
	root = path.dirname(node),
	install = path.dirname(root),
	builds = join(install, "pi-roam");
const launcher = join(install, "bin", "pi-roam.cmd");
const compat = join(here, "../compat/pi-roam");
const patch = join(compat, "dismiss.patch");
const read = (f) => fs.readFileSync(f, "utf8");
const json = (f) => JSON.parse(read(f));
const save = (f, o) => fs.writeFileSync(f, `${JSON.stringify(o, null, 2)}\n`, { flag: "wx" });
const log = console.log;
function requireThat(ok, msg) {
	if (!ok) throw new Error(msg);
}
function clean(dir) {
	try {
		fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
	} catch {
		console.warn("Manual cleanup required:", dir);
	}
}
function temporary() {
	return fs.mkdtempSync(join(install, "tmp-"));
}
function run(cmd, args, cwd, { quiet = false, timeout = 900000, privateOutput = false } = {}) {
	const result = spawnSync(cmd, args, {
		cwd,
		encoding: "utf8",
		windowsHide: true,
		timeout,
		maxBuffer: 32 * 1024 * 1024,
		stdio: ["ignore", quiet ? "pipe" : "inherit", quiet ? "pipe" : "inherit"],
	});
	if (result.error) throw result.error;
	if (result.status !== 0) {
		if (quiet && !privateOutput && result.stderr) console.error(result.stderr.trim().slice(-1600));
		throw new Error(`${path.basename(cmd)} ${path.basename(args[0])}: Exit ${result.status ?? result.signal}`);
	}
	return result.stdout?.trim();
}
function git(args, cwd = here) {
	return run("git.exe", args, cwd, { quiet: true, timeout: 180000 });
}
function tip() {
	const sha = git(["ls-remote", "--exit-code", `${origin}.git`, "refs/heads/main"]).split(/\s/)[0];
	requireThat(/^[a-f0-9]{40}$/.test(sha), "Invalid upstream revision");
	return sha;
}
function buildInfo(id) {
	requireThat(validName(id), "Invalid build ID");
	const info = json(join(builds, id, "build-info.json"));
	verify(id, info);
	return info;
}
function current() {
	const raw = read(launcher),
		id = selected(raw);
	return { ...buildInfo(id), id, raw };
}
function switchTo(old, id) {
	replace(launcher, old.raw, command(id));
	log(`${old.id} -> ${id}. Activate externally: pi-roam restart`);
}
async function smoke(dir, expected) {
	const exe = join(dir, "node/bin/node.exe"),
		scope = join(dir, "node_modules/@earendil-works");
	const cli = join(scope, "pi-roam/dist/pi-roam.js");
	const test = temporary(),
		profile = join(test, "test-pi");
	const pi = (...a) =>
		run(exe, [cli, ...a, "--dir", profile], test, { quiet: true, timeout: 150000, privateOutput: true });
	let started = false;
	const finish = () => {
		if (started) {
			try {
				pi("stop", "--wait", "25");
			} catch (err) {
				console.error("Check test profile manually:", profile);
				throw err;
			}
		}
		clean(test);
	};
	try {
		const version = run(exe, [cli, "--version"], test, { quiet: true });
		requireThat(version === json(join(scope, "pi-roam/package.json")).version, "Version mismatch");
		for (const name of ["main", "worker"]) {
			const src = read(join(scope, "pi-roam/dist", `${name}.js`));
			requireThat(
				/['"]serve['"],\s*['"]--token['"][^;]{0,300}windowsHide\s*:\s*(true|!0)/.test(src),
				`No windowsHide on daemon spawn in ${name}.js`,
			);
			if (expected && name === "main")
				requireThat(
					src.includes("dismissedPage") && src.includes("setInboxDismissed"),
					"Dismiss API missing from server bundle",
				);
		}
		if (expected)
			requireThat(
				read(join(scope, "pi-roam/dist/src/things/request-contract.js")).includes("dismissedPage:"),
				"Dismiss API missing from SDK",
			);
		const { nodeNpm } = await import(pathToFileURL(join(scope, "pi-roam/dist/src/plugin-sources/commands.js")));
		const npm = nodeNpm(exe);
		requireThat(npm, "npm not detected");
		const nv = run(npm[0], [npm[1], "--version"], test, { quiet: true });
		// Use only the isolated profile. Never print the temporary sign-in link.
		started = true;
		pi("start", "--port", "0");
		const plugins = JSON.parse(pi("plugin", "list", "--json")).plugins;
		const loaded = plugins.filter((p) => p.state === "loaded").map((p) => p.name);
		requireThat(
			["pi.control", "pi.sessions", "pi.runner", "pi.tools", "pi.things", "pi.coding"].every((n) =>
				loaded.includes(n),
			) && !plugins.some((p) => p.state === "failed"),
			"Plugin startup failed",
		);
		run(exe, [join(here, "daemon-test.mjs"), scope], test, { timeout: 30000 });
		log(
			`Isolated profile: Pi ${version}, npm ${nv}, ${loaded.length} plugins loaded. Dismiss: ${expected ? "patched" : "stock"}.`,
		);
	} finally {
		finish();
	}
}
async function build(repo, out, old, sha, digest) {
	const npmPath = join(builds, old.id, "node/bin/node_modules/npm");
	const npmCli = join(npmPath, "bin/npm-cli.js");
	requireThat(fs.existsSync(npmCli), "Missing npm in current build");
	const npm = (cwd, args, quiet = false) =>
		run(node, [npmCli, ...args, "--ignore-scripts", "--no-fund", "--no-audit", "--loglevel=error"], cwd, { quiet });
	log("1/5 Fetch GitHub main");
	git([
		"-c",
		"core.longpaths=true",
		"-c",
		"core.autocrlf=false",
		"clone",
		"--quiet",
		"--depth=1",
		"--single-branch",
		"--branch",
		"main",
		`${origin}.git`,
		repo,
	]);
	requireThat(git(["rev-parse", "HEAD"], repo) === sha, "main changed during checkout; retry.");
	log("2/5 Check and apply Dismiss before installing any dependencies");
	run(node, [join(compat, "patch.mjs"), repo, "--apply", sha], repo);
	requireThat(fingerprint(patch) === digest, "Patch changed while preparing checkout");
	npm(repo, ["ci", "--prefer-offline"]);
	const fromRepo = (name) => import(pathToFileURL(join(repo, "apps/roam/scripts", name)));
	const { workspaceDependencies } = await fromRepo("release-local.ts");
	const { releaseLock } = await fromRepo("release-lock.ts");
	const roam = join(repo, "apps/roam"),
		app = json(join(roam, "package.json"));
	const deps = await workspaceDependencies(app.dependencies);
	const ai = join(repo, "packages/ai");
	npm(ai, ["run", "hydrate-model-data"], true);
	log("3/5 Build daemon and workspace packages");
	const env = join(repo, "packages/env"),
		daemon = join(env, "daemon");
	run("cargo.exe", ["build", "--quiet", "--locked", "--release"], daemon);
	const native = join(env, "bin/pi-env-windows-x64");
	fs.mkdirSync(native, { recursive: true });
	fs.copyFileSync(join(daemon, "target/release/pi-env.exe"), join(native, "pi-env.exe"));
	for (const d of deps) {
		log(`  ${d.name}`);
		npm(d.directory, ["run", d.scripts["build:offline"] ? "build:offline" : "build"], true);
	}
	const logs = join(repo, ".dismiss-tests");
	fs.mkdirSync(join(logs, "test/things"), { recursive: true });
	run(node, ["scripts/test.ts", "--logs", logs, "test/things/request-inbox.test.ts"], roam);
	run(node, ["apps/roam/scripts/build-release.ts"], repo);
	log("4/5 Pack and install local workspace");
	const tar = join(out, "tarballs");
	fs.mkdirSync(tar, { recursive: true });
	const own = new Map();
	for (const directory of [roam, ...deps.map((d) => d.directory)]) {
		const [pkg] = JSON.parse(npm(directory, ["pack", "--json", "--pack-destination", tar], true));
		own.set(pkg.name, { spec: `file:tarballs/${pkg.filename}`, integrity: pkg.integrity });
	}
	save(join(out, "package.json"), {
		private: true,
		type: "module",
		dependencies: { [app.name]: own.get(app.name).spec },
		overrides: Object.fromEntries(deps.map((d) => [d.name, own.get(d.name).spec])),
	});
	save(join(out, "package-lock.json"), releaseLock(json(join(repo, "package-lock.json")), "apps/roam", own));
	npm(out, ["ci", "--omit=dev", "--prefer-offline"]);
	const bin = join(out, "node/bin");
	fs.mkdirSync(join(bin, "node_modules"), { recursive: true });
	fs.copyFileSync(node, join(bin, "node.exe"));
	// A real npm copy: no junction chain through earlier builds, no reliance on a later nvm switch.
	fs.cpSync(fs.realpathSync(npmPath), join(bin, "node_modules/npm"), { recursive: true });
	save(join(out, "build-info.json"), {
		repo: origin,
		branch: "main",
		sha,
		dismissPatch: digest,
		version: app.version,
		platform: process.platform,
		arch: process.arch,
		node: process.version,
		built: new Date().toISOString(),
		previous: old.id,
	});
}
async function main(mode) {
	const old = current();
	log(`Default: ${old.id}`);
	if (mode === "--test") return smoke(join(builds, old.id), old.dismissPatch);
	if (mode === "--rollback") {
		requireThat(old.previous, "No previous build recorded.");
		const info = buildInfo(old.previous);
		await smoke(join(builds, old.previous), info.dismissPatch);
		return switchTo(old, old.previous);
	}
	const sha = tip(),
		digest = fingerprint(patch);
	const id = buildName(sha, digest),
		out = join(builds, id);
	log(`Target:  ${id}`);
	if (sha === old.sha && old.dismissPatch === digest) {
		log("Already current.");
		return;
	}
	if (mode === "--check") {
		log("Update available. Run pi-roam-update to apply and test it.");
		return;
	}
	if (fs.existsSync(out)) {
		const info = buildInfo(id);
		requireThat(
			info.sha === sha && info.dismissPatch === digest && info.previous === old.id,
			`Existing build has a different identity or predecessor. Kept: ${out}`,
		);
		await smoke(out, digest);
	} else {
		const tmp = temporary();
		try {
			const stage = join(tmp, "build");
			await build(join(tmp, "repo"), stage, old, sha, digest);
			log("5/5 Test packaged build in a temporary profile");
			await smoke(stage, digest);
			fs.renameSync(stage, out);
		} finally {
			clean(tmp);
		}
	}
	switchTo(old, id);
}
const mode = process.argv[2] ?? "";
if (process.argv.length > 3 || !["", "--test", "--check", "--rollback", "--help"].includes(mode)) {
	console.error("Unknown option. See pi-roam-update --help");
	process.exitCode = 2;
} else if (mode === "--help") {
	log(`pi-roam-update             Patch, build, test and select GitHub main
pi-roam-update --check     Compare upstream revision and patch digest
pi-roam-update --test      Smoke-test the selected build in a fresh profile
pi-roam-update --rollback  Test and select the previous build (not user data)
No automatic restart. To activate: pi-roam restart`);
} else {
	const lock = join(root, "update.lock");
	let held = false;
	try {
		requireThat(
			process.platform === "win32" &&
				process.arch === "x64" &&
				path.basename(root) === "updater" &&
				path.basename(install) === "install",
			"Run via the installed Windows x64 launcher.",
		);
		process.env.PATH = `${root};${process.env.PATH}`;
		process.env.GIT_TERMINAL_PROMPT = "0";
		try {
			fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
			held = true;
		} catch (e) {
			if (e.code !== "EEXIST") throw e;
			throw new Error(`Updater locked by PID ${read(lock)}: ${lock}`);
		}
		await main(mode);
	} catch (e) {
		console.error("Stopped:", e.message);
		process.exitCode = 1;
	} finally {
		if (held) fs.unlinkSync(lock);
	}
}
