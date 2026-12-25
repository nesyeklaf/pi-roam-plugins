import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync } from "node:fs";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT,
	type Context,
	type FolderPath,
	sleep,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { repository } from "./repository.ts";

const START = "[data-coding-start-composer]";
const FOOT = "[data-main-foot]";
const PANEL = "[data-branches-panel]";
/** Where a turn of the scripted agent ran, and on which branch. */
const RAN = callAnswer("bash", { command: "git branch --show-current >> ran-here.txt" });
/** The same after a while, in which its agent counts as running. */
const RAN_SLOWLY = callAnswer("bash", { command: "sleep 14; git branch --show-current >> ran-here.txt" });

type Kit = Awaited<ReturnType<typeof kit>>;

async function kit(turns: number, ran: string | readonly string[], ctx: Context) {
	const repo = repository();
	const page = await openPage(
		{
			leaveOut: ["ssh"],
			idleMs: 120_000,
			plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: DESKTOP,
		},
		ctx,
	);
	const { browser, server, as } = page;
	const make = (name: string, folder: string) =>
		server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const workspace = await things.pi({}, root);
			const by = { kind: "person", person: as.person } as const;
			return (
				await makeWorkspace(
					things,
					Project,
					{ workspace, name, by, input: { folder: repo.at(folder) as FolderPath } },
					root,
				)
			).workspace;
		}, ctx);
	const project = await make("App", "app");
	const provider = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const script =
			typeof ran === "string" ? Array.from({ length: turns }, (_, at) => [ran, `Answer ${at + 1}.`]).flat() : ran;
		return testModelProvider(server, { by: as, workspace, script }, ctx);
	}, ctx);
	/** Clicks once the element stays where it is: the panel moves when what it holds changes. */
	const click = async (selector: string) => {
		await seen(selector);
		await browser.settled(selector);
		await browser.wait(
			`(() => { const at = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); const now = [at.x, at.y].join(); const same = window.lastSpot === now; window.lastSpot = now; return same; })()`,
		);
		await browser.click(selector);
	};
	const seen = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)})`);
	const text = (selector: string) =>
		browser.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ""`);
	const chip = (at: string, branch: string, state = "current") =>
		seen(`${at} [data-branches][data-branch="${branch}"][data-state="${state}"]`);
	return {
		repo,
		page,
		browser,
		server,
		provider,
		project,
		make,
		seen,
		text,
		chip,
		ran: (folder: string) =>
			existsSync(repo.at(`${folder}/ran-here.txt`)) ? readFileSync(repo.at(`${folder}/ran-here.txt`), "utf8") : "",
		/** The start screen of the project, its branch button drawn. */
		async start(at: WorkspaceId = project, branch = "main") {
			await browser.click(`[data-coding-row="${at}"]`);
			await chip(START, branch);
		},
		async choose(at: string, where: "repository" | "worktree", branch: string, make = false) {
			await browser.click(`${at} [data-branches]`);
			await seen(`${PANEL} [data-branches-search]`);
			await browser.settled(PANEL);
			await click(`${PANEL} [data-where="${where}"]`);
			await browser.type(`${PANEL} [data-branches-search]`, branch);
			const press = make ? "[data-branches-create]" : `[data-branches-ref="${branch}"]`;
			await click(`${PANEL} ${press}`);
		},
		async send(at: string, words = "Do it") {
			await browser.type(`${at} [data-message]`, words);
			await browser.click(`${at} [data-composer-send]`);
		},
		answered: (turn: number) =>
			browser.wait(`document.querySelector("[data-transcript]")?.innerText.includes("Answer ${turn}.")`),
		press: (selector: string) => click(`${PANEL} ${selector}:not([disabled])`),
		error: (words: string) =>
			browser.wait(`document.querySelector('${PANEL}')?.innerText.includes(${JSON.stringify(words)})`),
		clean() {
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		},
	};
}

/** One story on a Pi of its own, with `turns` answers of the agent. */
function story(
	name: string,
	turns: number,
	tell: (kit: Kit, ctx: Context) => Promise<void>,
	ran: string | readonly string[] = RAN,
) {
	it(name, { skip: BROWSER_SKIP, timeout: 90_000 }, async () => {
		const ctx = withAbortSignal(AbortSignal.timeout(60_000), BACKGROUND_CONTEXT);
		const own = await kit(turns, ran, ctx);
		try {
			await own.page.open("/?app=pi.coding.app");
			await own.seen(`[data-coding-row="${own.project}"]`);
			await tell(own, ctx);
		} catch (error) {
			console.error(await own.text("body").catch(() => ""), own.server.errors, own.browser.errors);
			throw error;
		} finally {
			await own.page.close(BACKGROUND_CONTEXT);
			own.repo.remove();
		}
	});
}

story("changes nothing without a choice", 1, async (own) => {
	await own.start();
	await own.send(START);
	await own.answered(1);
	await own.chip(FOOT, "main");
	assert.equal(own.ran("app"), "main\n");
	assert.equal(own.repo.git("app", "worktree", "list").split("\n").length, 1);
	assert.equal(own.repo.git("app", "branch", "--format=%(refname:short)"), "main");
	own.clean();
});

story("starts in a new worktree, made only when the message is sent", 1, async (own) => {
	const { repo } = own;
	repo.write("app/a.txt", "uncommitted\n");
	await own.start();
	await own.choose(START, "worktree", "feat/x", true);
	await own.chip(START, "feat/x", "chosen");
	assert.equal(repo.git("app", "branch", "--list", "feat/x"), "");
	assert.equal(existsSync(repo.at("app-feat-x")), false);
	await own.send(START);
	await own.answered(1);
	await own.chip(FOOT, "feat/x");
	assert.equal(own.ran("app-feat-x"), "feat/x\n");
	assert.equal(own.ran("app"), "");
	assert.equal(readFileSync(repo.at("app/a.txt"), "utf8"), "uncommitted\n");
	own.clean();
});

story("keeps the agent waiting for Git however long it takes", 1, async (own, ctx) => {
	// Longer than the 10 seconds after which Pi Roam stops waiting for a plugin by itself.
	own.repo.write("app/.git/hooks/post-checkout", "#!/bin/sh\nsleep 13\n");
	chmodSync(own.repo.at("app/.git/hooks/post-checkout"), 0o755);
	await own.start();
	await own.choose(START, "worktree", "slow", true);
	await own.chip(START, "slow", "chosen");
	await own.send(START);
	await own.chip(FOOT, "slow", "working");
	await sleep(11_000, ctx);
	await own.chip(FOOT, "slow", "working");
	assert.equal(own.ran("app") + own.ran("app-slow"), "");
	assert.doesNotMatch(await own.text("[data-transcript]"), /Answer/);
	await own.answered(1);
	assert.equal(own.ran("app-slow"), "slow\n");
	assert.equal(own.ran("app"), "");
	own.clean();
});

story("holds the agent when Git fails, through a stop, until a retry works", 1, async (own, ctx) => {
	const { repo } = own;
	repo.write("app-feat-x/keep.txt", "mine\n");
	await own.start();
	await own.choose(START, "worktree", "feat/x", true);
	await own.chip(START, "feat/x", "chosen");
	await own.send(START);
	await own.seen(`${PANEL} [data-branches-waiting="failed"]`);
	await own.error("already exists");
	await own.press('[data-branches-settle="stop"]');
	await own.browser.wait(`!document.querySelector('${PANEL}')`);
	await sleep(1500, ctx);
	assert.equal(own.ran("app"), "");
	// The next message is held for the same decision.
	await own.send(FOOT, "Again");
	await sleep(3000, ctx);
	assert.equal(own.ran("app"), "");
	assert.doesNotMatch(await own.text("[data-transcript]"), /Answer/);
	await own.browser.click(`${FOOT} [data-branches]`);
	rmSync(repo.at("app-feat-x"), { recursive: true });
	await own.press('[data-branches-settle="choice"]');
	await own.answered(1);
	assert.equal(own.ran("app-feat-x"), "feat/x\n");
	assert.equal(own.ran("app"), "");
	own.clean();
});

story("asks when the page closed before its choice arrived", 2, async (own, ctx) => {
	await own.start();
	await own.choose(START, "worktree", "feat/x", true);
	await own.chip(START, "feat/x", "chosen");
	for (const [settle, folder, branch] of [
		["choice", "app-feat-x", "feat/x"],
		["folder", "app", "main"],
	] as const) {
		// A new page knows nothing of the choice. The server does.
		await own.page.open("/?app=pi.coding.app");
		await own.start();
		await own.send(START);
		await own.seen(`${PANEL} [data-branches-waiting="ask"]`);
		await sleep(1000, ctx);
		assert.equal(own.ran(folder), "");
		await own.press(`[data-branches-settle="${settle}"]`);
		await own.browser.wait(`document.querySelector("[data-transcript]")?.innerText.includes("Answer")`);
		await own.chip(FOOT, branch);
		assert.equal(own.ran(folder), `${branch}\n`);
	}
	own.clean();
});

story("switches, creates, renames and removes inside a session", 5, async (own) => {
	const { repo } = own;
	await own.start();
	await own.send(START);
	await own.answered(1);

	// A new branch in the repository folder.
	await own.choose(FOOT, "repository", "one", true);
	await own.chip(FOOT, "one");
	// A new worktree. The agent goes on there.
	await own.choose(FOOT, "worktree", "two", true);
	await own.chip(FOOT, "two");
	await own.send(FOOT);
	await own.answered(2);
	assert.equal(own.ran("app-two"), "two\n");

	// Its folder and the remote's branch keep their names.
	await own.browser.click(`${FOOT} [data-branches]`);
	await own.press('[data-branches-act="rename"]');
	await own.seen(`${PANEL} [data-branches-name]`);
	await own.browser.evaluate(`document.querySelector('${PANEL} [data-branches-name]').select()`);
	await own.browser.call("Input.insertText", { text: "three" });
	await own.press('[data-branches-act="rename-now"]');
	await own.chip(FOOT, "three");
	assert.equal(repo.git("app-two", "branch", "--show-current"), "three");

	// Changes are in the way of a removal, which moves nothing.
	await own.browser.click(`${FOOT} [data-branches]`);
	await own.press('[data-branches-act="remove"]');
	await own.press('[data-branches-act="remove-now"]');
	await own.error("1 uncommitted change would be lost");
	assert.equal(own.ran("app-two"), "two\n");
	repo.commit("app-two", "work");
	await own.press('[data-branches-act="remove-now"]');
	await own.chip(FOOT, "one");
	assert.equal(existsSync(repo.at("app-two")), false);
	assert.match(repo.git("app", "log", "--format=%s", "three"), /^work/);
	await own.send(FOOT);
	await own.answered(3);
	assert.equal(own.ran("app"), "main\none\n");
	own.clean();
});

story("leaves a folder alone that another session uses", 1, async (own) => {
	const { repo } = own;
	repo.git("app", "worktree", "add", "-q", "-b", "two", repo.at("app-two"));
	const other = await own.make("Other", "app-two");
	await own.start(other, "two");
	await own.send(START);
	await own.answered(1);
	repo.commit("app-two", "work");
	await own.start();
	await own.choose(START, "worktree", "two");
	await own.chip(START, "two", "chosen");
	await own.send(START);
	// The scripted model begins again in every session.
	await own.answered(1);
	assert.equal(own.ran("app-two"), "two\ntwo\n");
	repo.commit("app-two", "more");

	await own.chip(FOOT, "two");
	await own.browser.click(`${FOOT} [data-branches]`);
	await own.press('[data-branches-act="remove"]');
	await own.press('[data-branches-act="remove-now"]');
	await own.error("Another session uses this folder");
	assert.ok(existsSync(repo.at("app-two/a.txt")));
	assert.equal(repo.git("app-two", "branch", "--show-current"), "two");
	own.clean();
});

story("still offers Change location… on the start screen and in a session", 2, async (own) => {
	await own.make("Other", "origin.git");
	own.repo.git("app", "worktree", "add", "-q", "-b", "two", own.repo.at("app-two"));
	const { browser } = own;
	const change = async (folder: string) => {
		for (const type of ["keyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", {
				type,
				key: "k",
				code: "KeyK",
				modifiers: 2,
				windowsVirtualKeyCode: 75,
			});
		const option = (words: string) =>
			`[...document.querySelectorAll('[role=option]')].find((each) => each.innerText.includes(${JSON.stringify(words)}))`;
		await browser.wait("document.activeElement?.matches('input')");
		await browser.call("Input.insertText", { text: "Change location" });
		await browser.wait(option("Change location"));
		await browser.evaluate(`${option("Change location")}.click()`);
		// The page empties the field once it knows the machine and the folder.
		await browser.wait(option("Browse"));
		await browser.call("Input.insertText", { text: own.repo.at(folder) });
		await browser.wait(option(folder));
		await browser.evaluate(`${option(folder)}.click()`);
	};
	await own.start();
	await change("app-two");
	await own.chip(START, "two");
	await own.send(START);
	await own.answered(1);
	assert.equal(own.ran("app-two"), "two\n");
	await change("app");
	await own.chip(FOOT, "main");
	await own.send(FOOT);
	await own.answered(2);
	assert.equal(own.ran("app"), "main\n");
	own.clean();
});

story("starts on a new and on an existing branch in the repository folder", 1, async (own) => {
	const { repo } = own;
	repo.write("app/a.txt", "uncommitted\n");
	await own.start();
	await own.choose(START, "repository", "one", true);
	await own.chip(START, "one", "chosen");
	assert.equal(repo.git("app", "branch", "--show-current"), "main");
	await own.send(START);
	await own.answered(1);
	await own.chip(FOOT, "one");
	await own.start(own.project, "one");
	await own.choose(START, "repository", "main");
	await own.chip(START, "main", "chosen");
	await own.send(START);
	await own.answered(1);
	await own.chip(FOOT, "main");
	assert.equal(own.ran("app"), "one\nmain\n");
	assert.equal(readFileSync(repo.at("app/a.txt"), "utf8"), "uncommitted\n");
	own.clean();
});

story("never runs in another folder when the page closes right after sending", 1, async (own, ctx) => {
	await own.start();
	await own.choose(START, "worktree", "feat/x", true);
	await own.chip(START, "feat/x", "chosen");
	const session = `[data-coding-row]:not([data-coding-row="${own.project}"])`;
	await own.send(START);
	// The session exists. Whether it has the choice yet is up to the race.
	await own.seen(session);
	const id = await own.browser.evaluate<string>(`document.querySelector('${session}').dataset.codingRow`);
	await own.page.open("about:blank").catch(() => {});
	await sleep(4000, ctx);
	assert.equal(own.ran("app"), "");
	await own.page.open(`/at/w/${id}?app=pi.coding.app`);
	// The choice arrived in time, or the session asks for it.
	const decided = `document.querySelector('${PANEL} [data-branches-waiting="ask"]') || document.querySelector("[data-transcript]")?.innerText.includes("Answer 1.")`;
	const empty = `document.querySelector("[data-transcript]")?.innerText.trim() === "Start of conversation"`;
	await own.browser.wait(`${decided} || ${empty}`);
	// Pi Roam keeps a message in its page until it is delivered: this one went with the page. The next one is asked about.
	if (await own.browser.evaluate(`!(${decided}) && ${empty}`)) {
		await sleep(1000, ctx);
		if (await own.browser.evaluate(`!(${decided}) && ${empty}`)) await own.send(FOOT);
	}
	await own.browser.wait(decided);
	if (await own.browser.evaluate(`!!document.querySelector('${PANEL} [data-branches-waiting="ask"]')`))
		await own.press('[data-branches-settle="choice"]');
	await own.answered(1);
	assert.equal(own.ran("app-feat-x"), "feat/x\n");
	assert.equal(own.ran("app"), "");
	own.clean();
});

story("asks in a session whose first message was lost with its page", 1, async (own, ctx) => {
	const { server, page, project, provider } = own;
	await own.start();
	await own.choose(START, "worktree", "feat/x", true);
	await own.chip(START, "feat/x", "chosen");
	await page.open("about:blank").catch(() => {});
	// What such a page leaves behind: the session it made, without a message.
	const session = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const by = { kind: "person", person: page.as.person } as const;
		const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } } as const;
		return (await makeWorkspace(things, SessionWorkspace, { workspace: project, name: "One", by, input }, root))
			.workspace;
	}, ctx);
	await page.open(`/at/w/${session}?app=pi.coding.app`);
	await own.chip(FOOT, "main");
	await own.send(FOOT);
	await own.seen(`${PANEL} [data-branches-waiting="ask"]`);
	await sleep(1000, ctx);
	assert.equal(own.ran("app"), "");
	await own.press('[data-branches-settle="choice"]');
	await own.answered(1);
	assert.equal(own.ran("app-feat-x"), "feat/x\n");
	assert.equal(own.ran("app"), "");
	own.clean();
});

story("starts as before outside a Git repository", 1, async (own) => {
	own.repo.write("plain/a.txt", "a\n");
	const plain = await own.make("Plain", "plain");
	await own.browser.evaluate(`void (() => {
		window.chips = 0;
		new MutationObserver(() => { if (document.querySelector("[data-branches], [data-coding-start-composer] [data-branches-folder]")) window.chips++; }).observe(document, { childList: true, subtree: true });
	})()`);
	await own.browser.click(`[data-coding-row="${plain}"]`);
	await own.browser.wait("document.body.innerText.includes('Change folder')");
	await own.send(START);
	await own.answered(1);
	// Not even for a moment: the buttons beside it would move.
	assert.equal(await own.browser.evaluate("window.chips"), 0);
	assert.ok(existsSync(own.repo.at("plain/ran-here.txt")));
	own.clean();
});

story(
	"refuses to change a folder while an agent runs in it",
	1,
	async (own) => {
		const { repo } = own;
		await own.start();
		await own.send(START);
		await own.browser.wait(`document.querySelector("[data-transcript]")?.innerText.includes("sleep 14")`);
		await own.choose(FOOT, "repository", "one", true);
		await own.error("An agent of this session is running");
		// Another session may not switch the folder under it either, and its own agent does not start.
		await own.start();
		await own.choose(START, "repository", "two", true);
		await own.chip(START, "two", "chosen");
		await own.send(START);
		await own.seen(`${PANEL} [data-branches-waiting="failed"]`);
		await own.error("An agent of another session is running in this folder");
		assert.equal(own.ran("app"), "");
		assert.equal(repo.git("app", "branch", "--format=%(refname:short)"), "main");
		await own.press('[data-branches-settle="stop"]');
		own.clean();
	},
	RAN_SLOWLY,
);

story(
	"refuses to change a folder while only a subagent runs in it",
	1,
	async (own, ctx) => {
		const { repo } = own;
		await own.start();
		await own.send(START);
		await own.answered(1);
		while (!existsSync(repo.at("helper.txt"))) await sleep(100, ctx);
		await own.choose(FOOT, "repository", "one", true);
		await own.error("An agent of this session is running");
		assert.equal(repo.git("app", "branch", "--show-current"), "main");
		// The subagent ends where it began. Then the change goes through.
		while (!readFileSync(repo.at("helper.txt"), "utf8").includes("after")) await sleep(100, ctx);
		assert.equal(readFileSync(repo.at("helper.txt"), "utf8"), "before main\nafter main\n");
		await sleep(1500, ctx);
		await own.press("[data-branches-create]");
		await own.chip(FOOT, "one");
		own.clean();
	},
	[
		callAnswer("codemode", {
			code: 'return await tools.pi__subagents__tools__spawn({ name: "helper", task: "work" })',
		}),
		// Every conversation goes through the script: the main agent takes the folder first and answers at once.
		callAnswer("bash", {
			command: `mkdir ../main 2>/dev/null && exit 0; echo "before $(git branch --show-current)" >> ../helper.txt; sleep 14; echo "after $(git branch --show-current)" >> ../helper.txt`,
		}),
		"Answer 1.",
	],
);

story("moves a session to another folder, in a Git repository or not", 4, async (own) => {
	const { browser, repo } = own;
	repo.write("plain/a.txt", "a\n");
	repo.write("other/a.txt", "a\n");
	const plain = await own.make("Plain", "plain");
	const option = (words: string) =>
		`[...document.querySelectorAll('[role=option]')].find((each) => each.innerText.includes(${JSON.stringify(words)}))`;
	const pick = async (folder: string) => {
		await browser.wait(`${option("Browse")} && document.activeElement?.matches("input")`);
		await browser.call("Input.insertText", { text: repo.at(folder) });
		await browser.wait(option(folder));
		await browser.evaluate(`${option(folder)}.click()`);
	};
	const outside = `${FOOT} [data-branches-folder]`;
	const says = (folder: string) =>
		browser.wait(`document.querySelector('${outside}')?.innerText.includes("${folder}")`);
	const runs = async (turn: number, folder: string, text: string) => {
		await own.send(FOOT);
		await own.answered(turn);
		assert.equal(own.ran(folder), text);
	};
	await browser.click(`[data-coding-row="${plain}"]`);
	await browser.wait("document.body.innerText.includes('Change folder')");
	await own.send(START);
	await own.answered(1);
	assert.ok(existsSync(repo.at("plain/ran-here.txt")));
	// From one folder without Git to another, on into a repository, and out again.
	await says("plain");
	await browser.click(outside);
	await pick("other");
	await says("other");
	await own.send(FOOT);
	await own.answered(2);
	assert.ok(existsSync(repo.at("other/ran-here.txt")));
	await browser.click(outside);
	await pick("app");
	await own.chip(FOOT, "main");
	await runs(3, "app", "main\n");
	await browser.click(`${FOOT} [data-branches]`);
	await own.press('[data-branches-act="folder"]');
	await pick("plain");
	await says("plain");
	await own.send(FOOT);
	await own.answered(4);
	assert.equal(own.ran("app"), "main\n");
	own.clean();
});
