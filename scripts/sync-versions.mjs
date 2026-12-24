import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { packages, text } from "./packages.mjs";

// Changesets versions package.json. Roam also reads plugin.json and expects bracketed release headings.
for (const { dir, pkg, plugin } of packages()) {
	if (pkg.version === plugin.version) continue;
	const changelog = `${dir}/CHANGELOG.md`;
	const notes = text(changelog).replace(/^## (\d+\.\d+\.\d+\S*)$/gm, "## [$1]");
	if (!notes.includes(`## [${pkg.version}]`)) throw new Error(`${dir}: missing release notes`);
	writeFileSync(changelog, notes);
	// Keep the checked-in formatting, including inline arrays in the manifest.
	const file = `${dir}/plugin.json`;
	const updated = text(file).replace(/("version"\s*:\s*)"[^"]+"/, (_, prefix) => prefix + JSON.stringify(pkg.version));
	assert.deepEqual(JSON.parse(updated), { ...plugin, version: pkg.version });
	writeFileSync(file, updated);
}
