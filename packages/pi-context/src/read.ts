/** Output filter, nested-call extraction and visible-only delta reads. Pure functions: the raw log stays untouched. */
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { DEFAULT_CONFIG } from "./policy.ts";
import type { ContextConfig, LogEntry, NestedCallInfo, ToolCallRef } from "./types.ts";

type Dict = Record<string, unknown>;
const isDict = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Dict[] => (Array.isArray(value) ? value.filter(isDict) : []);

/** Forward slashes, no dot segments, upper-case drive letter. Relative paths stay relative without a `cwd`. */
export function normalizeFilePath(path: string, cwd?: string): string {
	let full = path.trim().replace(/\\/g, "/");
	if (cwd && !/^([a-z]:)?\//i.test(full)) full = `${cwd.replace(/\\/g, "/")}/${full}`;
	// posix.normalize would turn the UNC prefix "//server" into "/server".
	const normalized = (/^\/\/[^/]/.test(full) ? "/" : "") + posix.normalize(full);
	const trimmed = /^([a-z]:)?\/$/i.test(normalized) ? normalized : normalized.replace(/\/$/, "");
	return trimmed.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
}

/** Codemode stores arguments as JSON cut for display, so the short fields are recovered from invalid JSON. */
function parseArgs(raw: unknown): Dict | undefined {
	if (isDict(raw)) return raw;
	if (typeof raw !== "string") return undefined;
	try {
		const parsed: unknown = JSON.parse(raw);
		return typeof parsed === "string" ? parseArgs(parsed) : isDict(parsed) ? parsed : undefined;
	} catch {
		const fields = raw.matchAll(/"(path|file_path|command)":("(?:[^"\\]|\\.)*")/g);
		const found = Object.fromEntries([...fields].reverse().map(([, key, value]) => [key, JSON.parse(value ?? '""')]));
		return Object.keys(found).length > 0 ? found : undefined;
	}
}

/**
 * Calls made inside a Pi tool result, from `nestedCalls` or else codemode's `details.calls`. `output` stays unset:
 * Pi records none, and the parent text does not say which call printed what.
 */
export function extractNestedCalls(toolResult: unknown): NestedCallInfo[] {
	if (!isDict(toolResult)) return [];
	const { nestedCalls, details } = toolResult;
	const shown = list(isDict(details) ? details.calls : undefined);
	const recorded = list(isDict(nestedCalls) ? nestedCalls.calls : nestedCalls);
	return (recorded.length > 0 ? recorded : shown).map((call, index) => {
		// Pi drops oversized arguments from its record. The display copy still starts with the path or command.
		const args = parseArgs(call.arguments ?? call.args) ?? parseArgs(shown.find(({ id }) => id === call.id)?.args);
		return {
			toolCallId: String(call.id ?? call.toolCallId ?? index),
			toolName: String(call.name ?? call.toolName ?? "unknown"),
			status: call.status === "ok" || call.status === "error" ? call.status : "unfinished",
			...(args ? { args } : {}),
		};
	});
}

export function callPath({ args }: { readonly args?: ToolCallRef["args"] }): string | undefined {
	const path = args?.path ?? args?.file_path;
	return typeof path === "string" && path !== "" ? path : undefined;
}

/** The tool call behind a tool result, followed by the calls it made itself. */
export function entryCalls(entry: LogEntry): NestedCallInfo[] {
	if (entry.kind !== "tool-result") return [];
	const { toolCallId = entry.id, toolName = "unknown", args, isError, nestedCalls = [] } = entry;
	return [{ toolCallId, toolName, ...(args ? { args } : {}), status: isError ? "error" : "ok" }, ...nestedCalls];
}

const isSlice = (args: ToolCallRef["args"] | undefined): boolean =>
	args?.limit !== undefined || (args?.offset !== undefined && args.offset !== 1);

export interface FileActivity {
	/** Normalized, in order of first use. A file that was read and changed is in both lists. */
	readFiles: string[];
	modifiedFiles: string[];
	/** Entry id of the newest full read. A slice does not replace what a full read showed. */
	latestReadByPath: Map<string, string>;
}

export function collectFileActivity(entries: readonly LogEntry[], cwd?: string): FileActivity {
	const read = new Set<string>();
	const modified = new Set<string>();
	const latestReadByPath = new Map<string, string>();
	for (const entry of entries) {
		for (const call of entryCalls(entry)) {
			const raw = callPath(call);
			if (raw === undefined || call.status !== "ok") continue;
			const path = normalizeFilePath(raw, cwd);
			if (call.toolName === "edit" || call.toolName === "write") modified.add(path);
			if (call.toolName !== "read") continue;
			read.add(path);
			if (!isSlice(call.args)) latestReadByPath.set(path, entry.id);
		}
	}
	return { readFiles: [...read], modifiedFiles: [...modified], latestReadByPath };
}

export type FilterConfig = Pick<ContextConfig, "outputFilterThresholdChars" | "outputFilterMaxChars">;

const OMITTED = "[omitted lines ";
const countNewlines = (text: string): number => text.split("\n").length - 1;
const splitsPair = (text: string, at: number): boolean => /^[\uDC00-\uDFFF]/.test(text.charAt(at));

/** Largest content of one history_read page. */
export const HISTORY_PAGE_MAX = 15_000;
const HISTORY_READ = /^(?:roamkit__context__tools__)?history_read$/;
const PAGE_HEADER = /\[entry [^\s,\]]+, [^\n]*?, lines \d+-\d+ of \d+, (\d+) chars, sha ([0-9a-f]{12})\]\n/y;
const PAGE_FOOTER = /\n\[[^\n]*lines remain\. Continue: [^\n]*\]/y;
const JSON_STRING = /"[^"\\]*(?:\\.[^"\\]*)*"/y;

type Span = readonly [start: number, end: number];

/**
 * In every page header. A script's result does not record what its history_read calls returned, so this is what tells
 * a page from text that only looks like one.
 */
export const pageDigest = (content: string): string => createHash("sha256").update(content).digest("hex").slice(0, 12);

/** The complete history_read page that starts at `at`, if any. */
function pageAt(text: string, at: number): { end: number; chars: number } | undefined {
	PAGE_HEADER.lastIndex = at;
	const header = PAGE_HEADER.exec(text);
	if (!header) return;
	const chars = Number(header[1]);
	let end = PAGE_HEADER.lastIndex + chars;
	if (end > text.length || pageDigest(text.slice(PAGE_HEADER.lastIndex, end)) !== header[2]) return;
	PAGE_FOOTER.lastIndex = end;
	if (PAGE_FOOTER.test(text)) end = PAGE_FOOTER.lastIndex;
	return { end, chars };
}

/** The same for a page a script returned inside JSON. */
function quotedPageAt(text: string, at: number): { end: number; chars: number } | undefined {
	JSON_STRING.lastIndex = at;
	const literal = JSON_STRING.exec(text)?.[0];
	if (!literal) return;
	try {
		const page = pageAt(JSON.parse(literal) as string, 0);
		return page && { end: at + literal.length, chars: page.chars };
	} catch {
		return;
	}
}

/** Whole history_read pages in a script's output, together at most one full page of content. */
function historyPages(text: string): Span[] {
	const spans: Span[] = [];
	let budget = HISTORY_PAGE_MAX;
	let covered = 0;
	for (const { 0: found, index } of text.matchAll(/^\[entry |"\[entry /gm)) {
		if (index < covered) continue;
		const page = found.startsWith('"') ? quotedPageAt(text, index) : pageAt(text, index);
		if (!page) continue;
		covered = page.end;
		if (page.chars > budget) continue;
		budget -= page.chars;
		spans.push([index, page.end]);
	}
	return spans;
}

/**
 * Head and tail of an oversized output. The markers name the omitted 1-based lines of the raw entry. Cuts fall on line
 * ends unless a line is too long for that; a line shown only in part counts as omitted. The ordered spans in `keep`
 * stay whole and do not count against the limits.
 */
export function filterOutput(
	text: string,
	entryId: string,
	config: FilterConfig,
	keep: readonly Span[] = [],
): { text: string; filtered: boolean; omittedLines: number } {
	const { outputFilterThresholdChars: threshold, outputFilterMaxChars: max } = config;
	let after = 0;
	const gaps = keep.map(([start, end]) => {
		const gap = text.slice(after, start);
		after = end;
		return gap;
	});
	const rest = gaps.join("") + text.slice(after);
	if (rest.length <= Math.max(threshold, max)) return { text, filtered: false, omittedLines: 0 };

	const half = Math.floor(max / 2);
	let headEnd = half > 0 ? rest.lastIndexOf("\n", half - 1) + 1 : 0;
	if (headEnd < half / 2) headEnd = splitsPair(rest, half) ? half - 1 : half;
	let tailStart = rest.indexOf("\n", rest.length - half - 1) + 1;
	if (tailStart === 0 || tailStart > rest.length - half / 2) tailStart = rest.length - half;
	if (splitsPair(rest, tailStart)) tailStart++;

	const inText = (offset: number): number =>
		keep.reduce((at, [start, end]) => (start <= at ? at + end - start : at), offset);
	const shown: Span[] = [[0, inText(headEnd)], ...keep, [inText(tailStart), text.length]];
	let out = "";
	let cursor = 0;
	let omittedLines = 0;
	for (const [start, end] of shown.toSorted((a, b) => a[0] - b[0])) {
		if (start > cursor) {
			const { marker, lines } = omission(text, entryId, cursor, start);
			out += `${out && !out.endsWith("\n") ? "\n" : ""}${marker}\n`;
			omittedLines += lines;
			cursor = start;
		}
		if (end > cursor) {
			out += text.slice(cursor, end);
			cursor = end;
		}
	}
	return { text: out, filtered: true, omittedLines };
}

/** The marker for the omitted slice `from`-`to`. */
function omission(text: string, entryId: string, from: number, to: number): { marker: string; lines: number } {
	const head = text.slice(0, from);
	const cutInHead = head !== "" && !head.endsWith("\n");
	const cutInTail = to < text.length && text[to - 1] !== "\n";
	const startLine = countNewlines(head) + 1;
	const endLine = countNewlines(text.slice(0, to)) + (text[to - 1] === "\n" ? 0 : 1);
	const column = cutInHead ? ` startColumn=${from - head.lastIndexOf("\n")}` : "";
	const partial = cutInHead || cutInTail ? ", first or last of them partly shown" : "";
	const marker =
		`${OMITTED}${startLine}-${endLine} of ${countNewlines(text) + 1}, ${to - from} chars${partial}; use ` +
		`history_read entryId=${entryId} startLine=${startLine} endLine=${endLine}${column} or history_search]`;
	return { marker, lines: endLine - startLine + 1 };
}

const UNCHANGED = "[unchanged: ";
const DELTA = "[delta: ";
const DEFAULT_MAX_BASELINE = DEFAULT_CONFIG.outputFilterThresholdChars;
const MAX_DIFF_CELLS = 250_000;

/** Longest-common-subsequence diff of the lines between the common start and end. Undefined when too large. */
function diffLines(before: readonly string[], after: readonly string[]): string[] | undefined {
	let start = 0;
	while (start < before.length && start < after.length && before[start] === after[start]) start++;
	let [endA, endB] = [before.length, after.length];
	while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) [endA, endB] = [endA - 1, endB - 1];
	const [a, b] = [before.slice(start, endA), after.slice(start, endB)];
	if (a.length * b.length > MAX_DIFF_CELLS) return undefined;
	const width = b.length + 1;
	const common = new Uint32Array((a.length + 1) * width);
	const at = (i: number, j: number): number => common[i * width + j] ?? 0;
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			common[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
	const out: string[] = [];
	for (let i = 0, j = 0; i < a.length || j < b.length; ) {
		if (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
		else if (i < a.length && (j === b.length || at(i + 1, j) >= at(i, j + 1)))
			out.push(`-${start + ++i}| ${a[i - 1]}`);
		else out.push(`+${start + ++j}| ${b[j - 1]}`);
	}
	return out;
}

export interface VisibleDeltaReadInput {
	readonly path: string;
	readonly text: string;
	readonly entryId: string;
	/** Raw, unpruned entries in log order. Only those before `entryId` can be a baseline. */
	readonly visibleEntries: readonly LogEntry[];
	readonly cwd?: string | undefined;
	/** Longer outputs were shown filtered, so they are no baseline. */
	readonly maxBaselineChars?: number;
}

/** Shortens a repeated full read against the newest visible read of the same path, else returns `text` unchanged. */
export function applyVisibleDeltaRead(input: VisibleDeltaReadInput): { text: string; isDelta: boolean } {
	const { path, text, entryId, visibleEntries, cwd, maxBaselineChars: maxChars = DEFAULT_MAX_BASELINE } = input;
	const target = normalizeFilePath(path, cwd);
	const own = visibleEntries.findIndex(({ id }) => id === entryId);
	const full = { text, isDelta: false };
	if (isSlice(visibleEntries[own]?.args)) return full;
	const readsTarget = (call: NestedCallInfo): boolean =>
		call.toolName === "read" && call.status === "ok" && normalizeFilePath(callPath(call) ?? "", cwd) === target;
	const delta = (result: string) =>
		result.length < Math.min(text.length / 2, maxChars) ? { text: result, isDelta: true } : full;

	for (let i = (own < 0 ? visibleEntries.length : own) - 1; i >= 0; i--) {
		const entry = visibleEntries[i];
		if (!entry || entry.text.length > maxChars || entry.text.includes(OMITTED)) continue;
		const [direct, ...nested] = entryCalls(entry);
		const same = delta(`${UNCHANGED}${path} is identical to the read in entry ${entry.id} above]`);
		// A script may print anything, so a nested read counts only when this exact text is in the parent output.
		const escaped = nested.some(readsTarget) ? JSON.stringify(text).slice(1, -1) : undefined;
		if (escaped !== undefined && (entry.text.includes(text) || entry.text.includes(escaped))) return same;
		if (!direct || !readsTarget(direct) || isSlice(direct.args) || entry.imageCount) continue;
		if (entry.text === text) return same;
		const changes = diffLines(entry.text.split("\n"), text.split("\n"));
		const note = `${DELTA}${path} against the read in entry ${entry.id} above. "-" old, "+" new, rest unchanged]`;
		return changes ? delta([note, ...changes].join("\n")) : full;
	}
	return full;
}

/** What the model sees of an unpruned tool result. Depends only on earlier visible entries, so it is cache-stable. */
export function projectToolResult(
	entry: LogEntry,
	visibleEntries: readonly LogEntry[],
	config: FilterConfig,
	cwd?: string,
): string {
	const path = entry.toolName === "read" && !entry.isError && !entry.imageCount ? callPath(entry) : undefined;
	if (path !== undefined) {
		const source = { path, text: entry.text, entryId: entry.id, visibleEntries, cwd };
		const read = applyVisibleDeltaRead({ ...source, maxBaselineChars: config.outputFilterThresholdChars });
		if (read.isDelta) return read.text;
	}
	const paged = entryCalls(entry).some(({ toolName }) => HISTORY_READ.test(toolName));
	return filterOutput(entry.text, entry.id, config, paged ? historyPages(entry.text) : []).text;
}
