// Which pull requests a shell command links to its session, and when one is asked about again.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { hue, initials } from "../project-badge.ts";
import { dueAt, pullsNamed, pullsRun } from "../pulls.ts";
import { readOf } from "../pulls-server.ts";

const A = "https://github.com/acme/web-shop/pull/482";
const B = "https://github.com/acme/billing/pull/97";

const CASES: readonly (readonly [string, string, string, readonly string[]])[] = [
	["one it opened", "git push && gh pr create --fill", `Creating pull request\n\n${A}\n`, [A]],
	["one opened in a loop", `for r in a b; do gh pr create -R $r; done`, `${A}\n${B}\n`, [A, B]],
	["one it named", `gh pr merge ${A} --squash`, "", [A]],
	["one it only looked at", `gh pr view ${A}`, `${A}\n`, []],
	["a list beside a create", "gh pr create --fill; gh pr list", `${A}\n${B}\n`, []],
	["a link inside a sentence", "gh pr create --fill", `see ${A} for more\n`, []],
	["the command as text", `echo "gh pr create"`, `${A}\n`, []],
	["any other command", "cat notes.md", `${A}\n`, []],
];

describe("pullsRun", () => {
	for (const [name, script, output, urls] of CASES)
		it(name, () => assert.deepEqual(pullsRun(script, output).urls, urls));

	it("says when a state may have changed", () => {
		assert.equal(pullsRun("gh pr merge 12 --squash", "").changed, true);
		assert.equal(pullsRun("gh pr view 12", "").changed, false);
	});
});

it("takes each link in a message once, without what follows the number", () => {
	assert.deepEqual(pullsNamed(`babysit ${A}/files and ${B}#issuecomment-1, then ${A}.`), [A, B]);
});

it("never asks about a merged pull request again", () => {
	const syncedAt = 1000 as EpochMs;
	assert.equal(dueAt({ state: "merged", syncedAt }), Number.POSITIVE_INFINITY);
	assert.ok(dueAt({ state: "open", syncedAt }) < dueAt({ state: "closed", syncedAt }));
});

it("reads a draft apart from an open pull request", () => {
	const answer = (state: string, isDraft: boolean) => readOf(JSON.stringify({ title: "T", state, isDraft }))?.state;
	assert.equal(answer("OPEN", true), "draft");
	assert.equal(answer("OPEN", false), "open");
	assert.equal(answer("MERGED", false), "merged");
});

it("gives a project its letters and always the same colour", () => {
	assert.deepEqual(["web-shop", "billing", "x", ""].map(initials), ["WS", "BG", "X", ""]);
	assert.equal(hue("billing"), hue("billing"));
});
