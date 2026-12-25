import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { x } from "tar";
import { json, packages, sdk } from "./packages.mjs";

const cli = resolve("node_modules", sdk, "dist/pi-roam.js");
const npm = process.env.npm_execpath;
assert.ok(npm, "Run with npm run verify:packages");
const temp = mkdtempSync(join(tmpdir(), "roam-verify-"));
function run(file, args) {
	return execFileSync(process.execPath, [file, ...args], {
		encoding: "utf8",
		timeout: 120_000,
		stdio: ["ignore", "pipe", "pipe"],
	});
}
// Never run a command against the default Pi or log the owner's start link.
function install(folder, id, dir) {
	const pi = (...args) => run(cli, [...args, "--dir", dir]);
	try {
		pi("start", "--port", "0");
		pi("plugin", "install", folder, "--yes");
		const { plugins } = JSON.parse(pi("plugin", "list", "--json"));
		assert.deepEqual(
			plugins.filter((p) => p.origin === "yours").map((p) => [p.name, p.state]),
			[[id, "loaded"]],
		);
	} finally {
		pi("stop");
	}
}
try {
	for (const { slug, dir, pkg, plugin } of packages()) {
		const [packed] = JSON.parse(
			run(npm, ["pack", `--workspace=${pkg.name}`, "--ignore-scripts", "--json", "--pack-destination", temp]),
		);
		const expected = [
			"package.json",
			"plugin.json",
			"README.md",
			"CHANGELOG.md",
			"LICENSE",
			...readdirSync(dir).filter((f) => /\.(tsx?|css)$/.test(f)),
			...(pkg.files.includes("fonts") ? readdirSync(`${dir}/fonts`).map((f) => `fonts/${f}`) : []),
			...(pkg.files.includes("src") ? readdirSync(`${dir}/src`).map((f) => `src/${f}`) : []),
		];
		for (const asset of ["assets/demo.gif", "assets/screenshot.png"]) {
			if (pkg.files.includes(asset)) expected.push(asset);
		}
		assert.deepEqual(
			packed.files.map((f) => f.path).sort(),
			expected.sort(),
			`Unexpected contents of ${packed.filename}`,
		);
		const folder = join(temp, slug);
		mkdirSync(folder);
		await x({ file: join(temp, packed.filename), cwd: folder, strip: 1, strict: true });
		assert.equal(json(join(folder, "package.json")).version, plugin.version);
		assert.deepEqual(json(join(folder, "plugin.json")), plugin);
		install(`./${dir}`, plugin.name, join(temp, `local-${slug}`));
		install(folder, plugin.name, join(temp, `packed-${slug}`));
		console.log(`${packed.filename}: both the checkout and the extracted package loaded alone`);
	}
} finally {
	rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
