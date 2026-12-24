import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildName, command, fingerprint, replace, selected, upstream, verify } from "./build-id.mjs";

const sha = "a".repeat(40),
	digest = "b".repeat(64),
	repo = { repo: upstream, branch: "main", sha };
function fixture(t) {
	const dir = mkdtempSync(join(tmpdir(), "pi-roam-updater-"));
	t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
	return dir;
}
test("stock and Dismiss builds coexist, even on one upstream revision", () => {
	const old = `main-${sha.slice(0, 12)}`,
		id = buildName(sha, digest);
	assert.notEqual(old, id);
	assert.notEqual(buildName(sha, "c".repeat(64)), id);
	verify(old, repo);
	verify(id, { ...repo, dismissPatch: digest });
	for (const name of [old, id, "main-aaaaaaaa"]) assert.equal(selected(command(name)), name);
	assert.throws(() => verify(id, repo));
	assert.throws(() => verify(id, { ...repo, dismissPatch: "a".repeat(64) }));
	assert.throws(() => verify(old, { ...repo, dismissPatch: digest }));
	assert.throws(() => command("../other"));
	assert.throws(() => selected(`${command(old)}\r\nexit`));
});
test("a stale write cannot replace a concurrently changed launcher", (t) => {
	const dir = fixture(t),
		launcher = join(dir, "pi-roam.cmd");
	const before = command("main-aaaaaaaa"),
		after = command(buildName(sha, digest));
	writeFileSync(launcher, before);
	replace(launcher, before, after);
	assert.throws(() => replace(launcher, before, before));
	assert.equal(readFileSync(launcher, "utf8"), after);
	assert.deepEqual(readdirSync(dir), ["pi-roam.cmd"]);
	replace(launcher, after, before);
	assert.equal(readFileSync(launcher, "utf8"), before);
});
test("a patch conflict or wrong revision never writes a partial change", (t) => {
	const dir = fixture(t),
		tool = join(dir, "patch.mjs"),
		patch = join(dir, "dismiss.patch"),
		repoDir = join(dir, "repo");
	const git = (...args) =>
		execFileSync("git", ["-c", "core.autocrlf=false", ...args], {
			cwd: dir,
			windowsHide: true,
			encoding: "utf8",
		}).trim();
	copyFileSync(join(import.meta.dirname, "../compat/pi-roam/patch.mjs"), tool);
	git("init", "-q", "repo");
	git("-C", "repo", "config", "core.autocrlf", "false");
	writeFileSync(join(repoDir, "a"), "before\n");
	git("-C", "repo", "add", "a");
	git(
		"-C",
		"repo",
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.invalid",
		"-c",
		"commit.gpgSign=false",
		"commit",
		"-qm",
		"fixture",
	);
	const head = git("-C", "repo", "rev-parse", "HEAD");
	const run = (mode, id = head) =>
		execFileSync(process.execPath, [tool, repoDir, mode, id], { windowsHide: true, stdio: "pipe" });
	const change = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-before\n+after\n";
	writeFileSync(patch, change + change.replaceAll("a/a", "a/missing").replaceAll("b/a", "b/missing"));
	const broken = fingerprint(patch);
	assert.throws(() => run("--apply"));
	assert.equal(readFileSync(join(repoDir, "a"), "utf8"), "before\n");
	writeFileSync(patch, change);
	assert.notEqual(fingerprint(patch), broken);
	assert.throws(() => run("--apply", sha));
	run("--check");
	assert.equal(git("-C", "repo", "status", "--porcelain"), "");
	run("--apply");
	assert.equal(readFileSync(join(repoDir, "a"), "utf8"), "after\n");
	assert.throws(() => run("--apply"));
});
