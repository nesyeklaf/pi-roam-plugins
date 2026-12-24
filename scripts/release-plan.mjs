import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync } from "node:fs";
import { packages, repo } from "./packages.mjs";

// A plain merge, a missing package on npm or an empty changeset directory is not a publish request.
const { BASE, GITHUB_OUTPUT, GITHUB_SHA, GITHUB_REPOSITORY } = process.env;
assert.equal(GITHUB_REPOSITORY, repo);
assert.match(BASE, /^[0-9a-f]{40}$/);
assert.match(GITHUB_SHA, /^[0-9a-f]{40}$/);
const prs = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/commits/${GITHUB_SHA}/pulls`], { encoding: "utf8" }));
const merged = prs.some(
	(pr) =>
		pr.merged_at &&
		pr.merge_commit_sha === GITHUB_SHA &&
		pr.base.ref === "main" &&
		pr.head.repo?.full_name === repo &&
		pr.head.ref === "changeset-release/main",
);
const pending = readdirSync(".changeset").some((f) => f.endsWith(".md") && f !== "README.md");
const plan = [];
if (merged) {
	// Compare just this merge, not all changes since the last deployment.
	const parent = execFileSync("git", ["rev-parse", `${GITHUB_SHA}^1`], { encoding: "utf8" }).trim();
	assert.equal(parent, BASE, "Expected a single release merge on main");
	for (const {
		dir,
		pkg: { name, version },
	} of packages()) {
		const before = JSON.parse(execFileSync("git", ["show", `${BASE}:${dir}/package.json`], { encoding: "utf8" }));
		assert.equal(name, before.name);
		if (version === before.version) continue;
		assert.match(name, /^@nesyeklaf\/pi-roam-[a-z0-9-]+$/);
		assert.match(version, /^\d+\.\d+\.\d+$/);
		const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
			signal: AbortSignal.timeout(15000),
		});
		assert.ok(res.ok, `${name} needs a separately approved initial release or npm is unavailable (${res.status})`);
		const { versions } = await res.json();
		if (!Object.hasOwn(versions, version)) plan.push({ name, version });
	}
}
const mode = plan.length ? "publish" : pending ? "version" : "none";
appendFileSync(GITHUB_OUTPUT, `mode=${mode}\npackages=${JSON.stringify(plan)}\n`);
console.log({ mode, plan });
