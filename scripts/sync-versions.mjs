import { writeFileSync } from "node:fs";
import { packages, text } from "./packages.mjs";

// Changesets versions package.json. Roam also reads plugin.json and expects bracketed release headings.
for (const { dir, pkg, plugin } of packages()) {
	if (pkg.version === plugin.version) continue;
	const changelog = `${dir}/CHANGELOG.md`;
	const notes = text(changelog).replace(/^## (\d+\.\d+\.\d+\S*)$/gm, "## [$1]");
	if (!notes.includes(`## [${pkg.version}]`)) throw new Error(`${dir}: missing release notes`);
	writeFileSync(changelog, notes);
	writeFileSync(`${dir}/plugin.json`, `${JSON.stringify({ ...plugin, version: pkg.version }, null, "\t")}\n`);
}
