// Which pull requests a session is about, read from what its agents ran and what its people wrote, and when one's
// state is worth asking GitHub for again. Plain functions: the worker finds, the page and the server refresh.
import type { Pull } from "./contract.ts";

const URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\b/g;
const URL_LINE = /^\s*(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+)\s*$/gm;

/** Where a shell starts a command, past `NAME=value` and the usual wrappers (T3 Code's rule). */
const START = String.raw`(?:^|[;&|({\n]|\b(?:do|then|else)\s)\s*(?:(?:\w+=\S*|env|time|nohup|timeout\s+\S+)\s+)*`;
const command = (words: string) => new RegExp(`${START}gh\\s+pr\\s+(?:${words})\\b([^\\n;&|]*)`, "g");
/** They print the pull request's address on a line of its own. */
const PRINTS = command("create|edit");
/** They act on the pull request they name. */
const ACTS = command("edit|ready|merge|close|reopen|checkout|review|comment|update-branch");
/** They leave a pull request in another state than before. */
const CHANGES = command("edit|ready|merge|close|reopen");
/** These print other pull requests' addresses, so output beside them proves nothing. */
const LISTS = /\bgh\s+(?:pr\s+(?:list|status)|search\s+prs|api)\b/;

export const urlOf = (repo: string, number: number | string) => `https://github.com/${repo}/pull/${number}`;

/** The pull requests `text` links to, each once. */
export function pullsNamed(text: string): readonly string[] {
	return [...new Set([...text.matchAll(URL)].map(([, repo = "", number = ""]) => urlOf(repo, number)))];
}

/** The pull requests a shell command opened or acted on, and whether it may have changed one's state. */
export function pullsRun(script: string, output: string): { readonly urls: readonly string[]; changed: boolean } {
	const urls = [...script.matchAll(ACTS)].flatMap(([, rest = ""]) => pullsNamed(rest));
	if (script.search(PRINTS) !== -1 && !LISTS.test(script))
		urls.push(...[...output.matchAll(URL_LINE)].flatMap(([line]) => pullsNamed(line)));
	return { urls: [...new Set(urls)], changed: script.search(CHANGES) !== -1 };
}

const MINUTE = 60_000;

/** When `pull` is next worth reading; a merged one is final. */
export function dueAt({ state, syncedAt }: Pick<Pull, "state" | "syncedAt">): number {
	if (state === "merged") return Number.POSITIVE_INFINITY;
	return syncedAt + (state === "closed" ? 60 : 5) * MINUTE;
}
