import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { json, repo, sdk, text } from "./packages.mjs";

const slug = process.argv[2] ?? "";
assert.match(slug, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, "Use npm run new:plugin -- example-name");
const dir = `packages/${slug}`;
mkdirSync(dir); // Fail before writing anything if this name is taken.
const title = slug
	.split("-")
	.map((x) => x[0].toUpperCase() + x.slice(1))
	.join(" ");
const version = "0.1.0";
const host = json("package.json").devDependencies[sdk];
const description = `TODO: Describe ${title}.`;
const url = `https://github.com/${repo}`;
for (const entry of readdirSync("templates/plugin", { recursive: true, withFileTypes: true })) {
	if (!entry.isFile()) continue;
	const source = `${entry.parentPath}/${entry.name}`;
	const target = join(dir, relative("templates/plugin", source));
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(
		target,
		text(source).replaceAll("__slug__", slug).replaceAll("__title__", title).replaceAll("__sdk__", host),
	);
}
const write = (file, data) => writeFileSync(`${dir}/${file}`, `${JSON.stringify(data, null, "\t")}\n`);
write("plugin.json", {
	$schema: "https://pi.dev/schemas/pi-roam-plugin.schema.json",
	name: `roamkit.${slug}`,
	version,
	title,
	description,
	requires: [],
});
write("package.json", {
	name: `@nesyeklaf/pi-roam-${slug}`,
	version,
	description,
	license: "MIT",
	type: "module",
	keywords: ["pi-roam", "pi-roam-plugin", slug],
	repository: { type: "git", url: `git+${url}.git`, directory: dir },
	homepage: `${url}/tree/main/${dir}#readme`,
	bugs: { url: `${url}/issues` },
	publishConfig: { access: "public" },
	files: ["plugin.json", "*.ts", "*.tsx", "*.css", "assets/screenshot.png", "CHANGELOG.md", "LICENSE", "README.md"],
	engines: json("package.json").engines,
	peerDependencies: { [sdk]: `^${host}` },
	scripts: {
		check: "biome ci . && tsc -p . && pi-roam plugin check .",
		test: 'node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=90000 "test/*.test.ts"',
	},
	devDependencies: { [sdk]: host },
});
copyFileSync("LICENSE", `${dir}/LICENSE`);
mkdirSync(`${dir}/assets`);
writeFileSync(`${dir}/CHANGELOG.md`, `# ${title}\n\n## [${version}]\n\n- TODO: Describe the initial release.\n`);
console.log(
	`Created ${dir}. Run npm install --ignore-scripts. Replace TODOs, add behavior, tests, screenshot and catalog entry before review.`,
);
