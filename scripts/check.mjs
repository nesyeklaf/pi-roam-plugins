import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { json, packages, repo, sdk, text } from "./packages.mjs";

const catalog = text("README.md");
const host = json("package.json").devDependencies[sdk];
const workspaces = packages();
assert.ok(workspaces.length > 0, "Missing plugin workspaces");
for (const { slug, dir, pkg, plugin } of workspaces) {
	const doc = text(`${dir}/README.md`);
	assert.ok(
		![doc, pkg.description, text(`${dir}/CHANGELOG.md`)].some((s) => s.includes("TODO:")),
		`${dir}: unfinished template`,
	);
	assert.match(slug, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
	assert.equal(pkg.name, `@nesyeklaf/pi-roam-${slug}`);
	assert.equal(plugin.name, `roamkit.${slug}`);
	assert.equal(pkg.version, plugin.version, `${dir}: synchronize package and plugin versions`);
	assert.equal(pkg.description, plugin.description);
	assert.equal(pkg.license, "MIT");
	assert.ok(!pkg.private && pkg.publishConfig.access === "public", `${dir}: expected public npm package`);
	assert.equal(pkg.repository.url, `git+https://github.com/${repo}.git`);
	assert.equal(pkg.repository.directory, dir);
	assert.equal(pkg.peerDependencies[sdk], `^${host}`);
	assert.equal(pkg.devDependencies[sdk], host);
	assert.ok(
		text(`${dir}/CHANGELOG.md`).includes(`## [${pkg.version}]`),
		`${dir}: missing changelog for ${pkg.version}`,
	);
	assert.equal(text(`${dir}/LICENSE`), text("LICENSE"));
	assert.ok(
		readdirSync(`${dir}/test`).some((name) => name.endsWith(".test.ts")),
		`${dir}: missing tests`,
	);
	for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
		for (const name of Object.keys(pkg[field] ?? {}))
			assert.ok(!workspaces.some((w) => w.pkg.name === name), `${dir}: sibling dependency ${name}`);
	}
	for (const section of [
		"Install",
		"Updates",
		"Compatibility",
		"Usage",
		"Permissions and privacy",
		"Limits",
		"Development",
		"Credits",
		"License",
	]) {
		assert.ok(doc.split("\n").includes(`## ${section}`), `${dir}: missing ${section} section`);
	}
	for (const command of [`pi-roam plugin install npm:${pkg.name}`, `pi-roam plugin install ./${dir}`]) {
		assert.ok(doc.includes(command) && catalog.includes(command), `Document in catalog and ${dir}: ${command}`);
	}
	assert.doesNotMatch(doc, /\]\(\.\.\//, "A link escapes the standalone package");
	assert.ok(doc.includes(host), `${dir}: document the supported version`);
	if (pkg.files.includes("assets/screenshot.png")) {
		assert.ok(doc.includes(`https://raw.githubusercontent.com/${repo}/main/${dir}/assets/screenshot.png`));
		const image = readFileSync(`${dir}/assets/screenshot.png`);
		assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
		assert.ok(image.length < 2 * 1024 * 1024, `${dir}: compress the screenshot`);
	} else assert.ok(!readdirSync(dir).some((f) => /^web\.tsx?$/.test(f)), `${dir}: missing UI screenshot`);
	console.log(`${pkg.name}@${pkg.version}: metadata and docs OK`);
}
