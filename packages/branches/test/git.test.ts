import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, it } from "node:test";
import { GitError, look, mayRemove, placeIn, planFor, type Run, removeWorktree, rename } from "../git.ts";
import type { Choice } from "../plugin.ts";
import { repository } from "./repository.ts";

let repo: ReturnType<typeof repository>;
beforeEach(() => {
	repo = repository();
});
afterEach(() => repo.remove());

const open = (where: Choice["where"], branch: string): Choice => ({ where, branch, create: null });
const make = (where: Choice["where"], branch: string, base: NonNullable<Choice["create"]>["base"] = null): Choice => ({
	where,
	branch,
	create: { base },
});

async function place(run: Run) {
	const found = await placeIn(run);
	assert.ok(found);
	return found;
}
const plan = async (choice: Choice, run = repo.run()) => planFor(run, await place(run), choice);
async function apply(choice: Choice, run = repo.run()) {
	const made = await plan(choice, run);
	await made.run();
	return made.root;
}
const refusedWith = (key: string) => (error: unknown) => {
	assert.ok(error instanceof GitError);
	assert.equal(error.said.key.split(".").at(-1), key, error.message);
	return true;
};
const branch = (folder: string) => repo.git(folder, "branch", "--show-current");
const head = (folder: string, ref = "HEAD") => repo.git(folder, "rev-parse", ref);

it("shows a repository from any folder in it, and nothing outside one", async () => {
	repo.git("app", "branch", "old");
	repo.git("app", "worktree", "add", "-q", "-b", "feat/x", repo.at("app-feat-x"));
	const seen = await look(repo.run("app/apps/web"));
	assert.ok(seen);
	assert.deepEqual(
		{ ...seen, refs: undefined },
		{
			root: repo.at("app"),
			repository: repo.at("app"),
			name: "app",
			linked: false,
			branch: "main",
			repositoryBranch: "main",
			remote: "origin",
			refs: undefined,
			more: false,
		},
	);
	assert.deepEqual(
		seen.refs.toSorted((a, b) => `${a.remote}${a.name}`.localeCompare(`${b.remote}${b.name}`)),
		[
			{ name: "feat/x", remote: "", path: repo.at("app-feat-x") },
			{ name: "main", remote: "", path: repo.at("app") },
			{ name: "old", remote: "", path: "" },
			{ name: "main", remote: "origin", path: "" },
		],
	);
	const linked = await look(repo.run("app-feat-x"));
	assert.equal(linked?.linked, true);
	assert.equal(linked?.repository, repo.at("app"));
	assert.equal(linked?.branch, "feat/x");
	assert.equal(linked?.repositoryBranch, "main");
	assert.equal(await look(repo.run("")), null);
});

it("makes a new worktree beside the repository from the remote's default branch, fetched first", async () => {
	// The remote moved on, and its default branch is not the one checked out here.
	repo.git("", "clone", "-q", repo.at("origin.git"), "other");
	repo.git("other", "switch", "-q", "-c", "trunk");
	repo.write("other/new.txt", "new\n");
	repo.commit("other", "newer");
	repo.git("other", "push", "-q", "origin", "trunk");
	repo.git("origin.git", "symbolic-ref", "HEAD", "refs/heads/trunk");
	repo.write("app/a.txt", "uncommitted\n");

	const planned = await plan(make("worktree", "feat/y"));
	assert.equal(planned.switches, false);
	assert.equal(existsSync(repo.at("app-feat-y")), false);
	await planned.run();
	assert.equal(planned.root, repo.at("app-feat-y"));
	assert.equal(head("app-feat-y"), head("other"));
	assert.equal(branch("app-feat-y"), "feat/y");
	assert.throws(() => repo.git("app-feat-y", "rev-parse", "@{upstream}"));
	assert.equal(branch("app"), "main");
	assert.equal(readFileSync(repo.at("app/a.txt"), "utf8"), "uncommitted\n");
	// From inside a worktree the next one still goes beside the repository.
	assert.equal((await plan(make("worktree", "b"), repo.run("app-feat-y"))).root, repo.at("app-b"));
});

it("starts a new worktree at a chosen base, and at the current commit without a remote", async () => {
	repo.git("app", "switch", "-q", "-c", "base");
	repo.write("app/a.txt", "two\n");
	repo.commit("app", "second");
	const base = head("app");
	repo.git("app", "switch", "-q", "main");
	await apply(make("worktree", "one", { name: "base", remote: "" }));
	assert.equal(head("app-one"), base);
	repo.git("app", "remote", "remove", "origin");
	await apply(make("worktree", "two"));
	assert.equal(head("app-two"), head("app"));
});

it("opens the worktree a branch already has instead of making a second", async () => {
	repo.git("app", "worktree", "add", "-q", "-b", "feat/x", repo.at("elsewhere"));
	for (const where of ["repository", "worktree"] as const)
		assert.equal(await apply(open(where, "feat/x")), repo.at("elsewhere"));
	assert.equal(repo.git("app", "worktree", "list").split("\n").length, 2);
	assert.equal(await apply(open("worktree", "main")), repo.at("app"));
});

it("tracks a branch only the remote has, in a worktree and in the repository folder", async () => {
	for (const name of ["r1", "r2"]) repo.git("app", "push", "-q", "origin", `main:${name}`);
	assert.equal(await apply(open("worktree", "r1")), repo.at("app-r1"));
	assert.equal(repo.git("app-r1", "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/r1");
	assert.equal(await apply(open("repository", "r2")), repo.at("app"));
	assert.equal(repo.git("app", "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/r2");
});

it("creates and switches branches in the repository folder and keeps uncommitted changes", async () => {
	repo.write("app/a.txt", "uncommitted\n");
	const planned = await plan(make("repository", "feat/z"));
	assert.equal(planned.switches, true);
	await planned.run();
	assert.equal(branch("app"), "feat/z");
	assert.equal(readFileSync(repo.at("app/a.txt"), "utf8"), "uncommitted\n");
	await apply(open("repository", "main"));
	assert.equal(branch("app"), "main");
	assert.equal(readFileSync(repo.at("app/a.txt"), "utf8"), "uncommitted\n");
});

it("refuses a switch that would overwrite changes or ignored files", async () => {
	repo.git("app", "switch", "-q", "-c", "other");
	repo.write("app/a.txt", "other\n");
	repo.write("app/.gitignore", "");
	repo.write("app/.env", "tracked\n");
	repo.commit("app", "other");
	repo.git("app", "switch", "-q", "main");

	repo.write("app/a.txt", "uncommitted\n");
	await assert.rejects(apply(open("repository", "other")), refusedWith("gitSaid"));
	assert.equal(readFileSync(repo.at("app/a.txt"), "utf8"), "uncommitted\n");
	repo.git("app", "restore", "a.txt");

	repo.write("app/.env", "SECRET\n");
	await assert.rejects(apply(open("repository", "other")), refusedWith("gitSaid"));
	assert.equal(readFileSync(repo.at("app/.env"), "utf8"), "SECRET\n");
	assert.equal(branch("app"), "main");
});

it("refuses names Git does not take, taken names and missing branches before it changes anything", async () => {
	const before = repo.git("app", "for-each-ref");
	for (const name of ["-f", "a b", "a..b", "HEAD", "x.lock"])
		await assert.rejects(plan(make("worktree", name)), refusedWith("notAName"));
	await assert.rejects(plan(make("worktree", "main")), refusedWith("exists"));
	await assert.rejects(plan(open("repository", "nope")), refusedWith("gone"));
	await assert.rejects(plan(make("worktree", "x", { name: "nope", remote: "" })), refusedWith("gone"));
	assert.equal(repo.git("app", "for-each-ref"), before);
});

it("keeps the project's subfolder, and refuses a branch without it", async () => {
	repo.git("app", "switch", "-q", "--orphan", "empty");
	repo.write("app/c.txt", "c\n");
	repo.git("app", "add", "c.txt");
	repo.git("app", "commit", "-q", "-m", "no web");
	repo.git("app", "switch", "-q", "main");
	const run = repo.run("app/apps/web");
	assert.equal((await place(run)).prefix, "apps/web/");
	for (const choice of [
		open("repository", "empty"),
		open("worktree", "empty"),
		make("worktree", "x", { name: "empty", remote: "" }),
	])
		await assert.rejects(plan(choice, run), refusedWith("noFolder"));
	assert.equal(await apply(make("worktree", "ok"), run), repo.at("app-ok"));
	assert.ok(existsSync(repo.at("app-ok/apps/web/b.txt")));
});

it("leaves no branch behind when the worktree can't be made, so a retry works", async () => {
	repo.write("app-feat-x/keep.txt", "mine\n");
	await assert.rejects(apply(make("worktree", "feat/x")), refusedWith("gitSaid"));
	assert.equal(repo.git("app", "branch", "--list", "feat/x"), "");
	assert.equal(readFileSync(repo.at("app-feat-x/keep.txt"), "utf8"), "mine\n");
	// `feat/x` and `feat-x` want the same folder.
	await apply(make("worktree", "a/b"));
	await assert.rejects(apply(make("worktree", "a-b")), refusedWith("gitSaid"));
	assert.equal(repo.git("app", "branch", "--list", "a-b"), "");
	assert.equal(branch("app-a-b"), "a/b");
});

it("renames a branch and leaves its folder and the remote's branch alone", async () => {
	await apply(make("worktree", "one"));
	repo.git("app-one", "push", "-q", "-u", "origin", "one");
	await rename(repo.run("app-one"), "one", "two");
	assert.equal(branch("app-one"), "two");
	assert.match(repo.git("app", "ls-remote", "--heads", "origin"), /refs\/heads\/one$/m);
	await assert.rejects(rename(repo.run("app-one"), "two", "main"), refusedWith("gitSaid"));
	await assert.rejects(rename(repo.run("app-one"), "two", "-D"), refusedWith("notAName"));
	assert.equal(branch("app-one"), "two");
});

it("removes only a clean worktree on a branch, and keeps the branch", async () => {
	await apply(make("worktree", "one"));
	const run = repo.run("app-one");
	repo.write("app-one/untracked.txt", "x\n");
	repo.write("app-one/a.txt", "changed\n");
	await assert.rejects(mayRemove(run, await place(run)), refusedWith("dirty"));
	// Git itself refuses as well: nothing here forces.
	await assert.rejects(removeWorktree(repo.run(), await place(run)), refusedWith("gitSaid"));
	assert.equal(readFileSync(repo.at("app-one/untracked.txt"), "utf8"), "x\n");
	repo.commit("app-one", "work");
	const work = head("app-one");
	repo.git("app-one", "switch", "-q", "--detach");
	await assert.rejects(mayRemove(run, await place(run)), refusedWith("detachedLoss"));
	repo.git("app-one", "switch", "-q", "one");
	const found = await place(run);
	await mayRemove(run, found);
	await removeWorktree(repo.run(), found);
	assert.equal(existsSync(repo.at("app-one")), false);
	assert.equal(head("app", "one"), work);
	await assert.rejects(mayRemove(repo.run(), await place(repo.run())), refusedWith("notAWorktree"));
});

it("offers only worktrees of a bare repository", async () => {
	repo.git("", "clone", "-q", "--bare", repo.at("origin.git"), "bare.git");
	repo.git("bare.git", "worktree", "add", "-q", repo.at("bare-main"), "main");
	const run = repo.run("bare-main");
	const seen = await look(run);
	assert.equal(seen?.repository, "");
	assert.equal(seen?.name, "bare");
	await assert.rejects(plan(make("repository", "x"), run), refusedWith("bare"));
	await assert.rejects(mayRemove(run, await place(run)), refusedWith("bareBack"));
	assert.equal(await apply(make("worktree", "x", { name: "main", remote: "" }), run), repo.at("bare-x"));
});

it("keeps a worktree that holds another one, whose work Git would delete", async () => {
	repo.write("app/.gitignore", ".env\n.trees/\n");
	repo.commit("app", "ignore");
	repo.git("app", "push", "-q", "origin", "main");
	await apply(make("worktree", "outer"));
	repo.git("app-outer", "worktree", "add", "-q", "-b", "inner", repo.at("app-outer/.trees/inner"));
	repo.write("app-outer/.trees/inner/a.txt", "uncommitted\n");
	const run = repo.run("app-outer");
	await assert.rejects(mayRemove(run, await place(run)), refusedWith("nested"));
	assert.equal(readFileSync(repo.at("app-outer/.trees/inner/a.txt"), "utf8"), "uncommitted\n");
});

it("does not switch the repository folder to a commit without the session's folder", async () => {
	await apply(make("worktree", "one"));
	repo.write("app-one/pkg/x.txt", "x\n");
	repo.commit("app-one", "package");
	await assert.rejects(plan(make("repository", "two"), repo.run("app-one/pkg")), refusedWith("noFolder"));
	assert.equal(branch("app"), "main");
	assert.equal(repo.git("app", "branch", "--list", "two"), "");
});

it("does not switch away from commits no branch has", async () => {
	repo.git("app", "branch", "other");
	repo.git("app", "switch", "-q", "--detach");
	// Nothing is lost while a branch has the commit.
	await apply(open("repository", "other"));
	repo.git("app", "switch", "-q", "--detach");
	repo.write("app/a.txt", "two\n");
	repo.commit("app", "on no branch");
	const work = head("app");
	await assert.rejects(plan(open("repository", "other")), refusedWith("detachedLoss"));
	assert.equal(head("app"), work);
	// A new branch keeps them.
	await apply(make("repository", "kept"));
	assert.equal(head("app", "kept"), work);
	await apply(open("repository", "other"));
});

it("does not open a worktree Git was stopped in before it was complete", async () => {
	await apply(make("worktree", "one"));
	// What `git worktree add` leaves when it is killed.
	repo.write("app/.git/worktrees/app-one/locked", "initializing");
	await assert.rejects(plan(open("worktree", "one")), refusedWith("unfinished"));
	repo.write("app/.git/worktrees/app-one/locked", "on a stick");
	assert.equal(await apply(open("worktree", "one")), repo.at("app-one"));
});
