// CLI smoke test. Never operate on a real profile, copy credentials, or print an owner link.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { tmpdir } from "node:os";

const args = process.argv.slice(2);
if (args.length !== 4)
	throw new Error(
		"Usage: node smoke.mjs <stock-cli.js> <patched-cli.js> <original-threads> <original-genui>",
	);
const [stock, patched, threads, genui] = args.map((a) => resolve(a));
const root = resolve(import.meta.dirname, "../..");
for (const path of [stock, patched, threads, genui])
	assert.ok(existsSync(path), path);
const temp = mkdtempSync(join(tmpdir(), "pi-dismiss-test-"));
const dir = join(temp, "profile");
const pi = (cli, ...flags) => {
	try {
		return execFileSync(process.execPath, [cli, ...flags, "--dir", dir], {
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
			encoding: "utf8",
			timeout: 120_000,
		});
	} catch (error) {
		throw new Error(
			flags[0] +
				" failed: " +
				error.stderr?.replace(/https?:\/\/\S+/g, "[redacted]").slice(-800),
		);
	}
};
function source(name, path) {
	const copy = join(dir, "plugins", name);
	rmSync(copy, { recursive: true, force: true });
	cpSync(path, copy, {
		recursive: true,
		filter: (f) =>
			!["node_modules", ".git", ".env", "test", "screenshots"].includes(
				basename(f),
			),
	});
	return JSON.parse(readFileSync(join(copy, "plugin.json"), "utf8"));
}
function tryBuild(cli, originals) {
	const expected = [
		source("threads", originals ? threads : join(root, "threads")),
		source("genui", originals ? genui : join(root, "genui")),
	];
	try {
		pi(cli, "start", "--port", "0");
		const { plugins } = JSON.parse(pi(cli, "plugin", "list", "--json"));
		for (const { name, title } of expected) {
			const rows = plugins.filter((p) => p.name === name);
			assert.equal(rows.length, 1, name);
			assert.equal(rows[0].title, title);
			assert.equal(rows[0].state, "loaded", name);
		}
		assert.deepEqual(
			plugins.filter((p) => p.state === "failed").map((p) => p.name),
			[],
		);
		console.log(
			originals ? "Upstream" : "Forks",
			"loaded once; no failed plugins.",
		);
	} finally {
		pi(cli, "stop", "--wait", "25");
	}
}
try {
	tryBuild(stock, true);
	tryBuild(patched, false);
	tryBuild(patched, false);
	tryBuild(stock, true);
} catch (error) {
	console.error("Check the temporary profile before cleanup:", dir);
	throw error;
}
rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
