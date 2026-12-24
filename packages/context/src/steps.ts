/** Which entries belong to finished work, and which runs of whole tool rounds can be replaced by chapters. */
import { chapterSpans, isCoverable } from "./coverage.ts";
import type { ChapterCard, LogEntry, ReplacementCut, StepMarkRecord } from "./types.ts";

export interface Span {
	/** Indexes into the entries, both included. */
	readonly from: number;
	readonly to: number;
}

/** Undefined if an end is not on this branch or the range is reversed. */
function spanOf(index: ReadonlyMap<string, number>, fromEntryId: string, toEntryId: string): Span | undefined {
	const [from, to] = [index.get(fromEntryId), index.get(toEntryId)];
	return from === undefined || to === undefined || from > to ? undefined : { from, to };
}
const indexById = (entries: readonly LogEntry[]) => new Map(entries.map((entry, i) => [entry.id, i]));
const each = ({ from, to }: Span, visit: (i: number) => void) => {
	for (let i = from; i <= to; i++) visit(i);
};

/**
 * A step is finished if the historian or the newest mark says so and neither says otherwise. An open step of the
 * historian is not contradicted by a finished part the historian itself reports inside it, and a completed mark that
 * holds it and ends later supersedes it.
 * The current investigation is what follows the last finished step, or the last request if none is finished. It starts
 * earlier for the open step that reaches furthest, if past that point, and for an open step the newest mark names.
 */
export function stepState(
	entries: readonly LogEntry[],
	chapters: readonly ChapterCard[],
	marks: readonly StepMarkRecord[],
): { done: ReadonlySet<number>; currentFrom: number; known: boolean } {
	const index = indexById(entries);
	const located = (list: readonly Pick<StepMarkRecord, "fromEntryId" | "toEntryId" | "state">[]) =>
		list.flatMap(({ fromEntryId, toEntryId, state }) => {
			const span = spanOf(index, fromEntryId, toEntryId);
			return span ? [{ ...span, state }] : [];
		});
	const reported = located(chapterSpans(entries, chapters).flatMap(({ card }) => card.steps ?? []));
	const marked = located(marks);
	const newest = new Map<number, StepMarkRecord["state"]>();
	for (const mark of marked) each(mark, (i) => newest.set(i, mark.state));
	const reopened = ({ from, to }: Span) => {
		for (let i = from; i <= to; i++) if (newest.get(i) === "open") return true;
		return false;
	};
	const settled = marked.filter((mark) => mark.state === "completed" && !reopened(mark));
	const openSteps = reported.filter(
		(step) => step.state === "open" && !settled.some((mark) => mark.from <= step.from && mark.to > step.to),
	);
	const done = new Set<number>();
	const judge = (unit: (typeof reported)[number], byHistorian: boolean) => {
		if (unit.state !== "completed" || reopened(unit)) return;
		const contradicted = openSteps.some(
			(step) =>
				step.from <= unit.to &&
				step.to >= unit.from &&
				!(byHistorian && step.from <= unit.from && step.to >= unit.to && step.to - step.from > unit.to - unit.from),
		);
		if (!contradicted) each(unit, (i) => done.add(i));
	};
	for (const unit of reported) judge(unit, true);
	for (const unit of marked) judge(unit, false);
	const lastDone = done.size ? Math.max(...done) : -1;
	let currentFrom = lastDone >= 0 ? lastDone + 1 : entries.findLastIndex((entry) => entry.kind === "user");
	if (currentFrom < 0) currentFrom = 0;
	const unfinished = [
		...openSteps,
		...marked.filter((mark) => mark.state === "open" && newest.get(mark.to) === "open"),
	];
	const furthest = unfinished.toSorted((a, b) => b.to - a.to)[0];
	if (furthest && furthest.to >= lastDone) currentFrom = Math.min(currentFrom, furthest.from);
	const newestMark = marked.at(-1);
	if (newestMark?.state === "open") currentFrom = Math.min(currentFrom, newestMark.from);
	return { done, currentFrom, known: reported.length + marked.length > 0 };
}

/** Only assistant and tool entries are ever hidden. Messages of the user and the system always stay. */
export const isHideable = (entry: LogEntry): boolean => entry.kind === "assistant" || entry.kind === "tool-result";

/**
 * Each assistant message with the results of its calls, hidden only together; every other entry alone. Some providers
 * reuse call IDs, so the call of a result is the latest one before it.
 */
export function toolRounds(entries: readonly LogEntry[]): number[][] {
	const rounds = new Map<number, number[]>();
	const latest = new Map<string, number>();
	for (const [i, entry] of entries.entries()) {
		for (const call of entry.toolCalls ?? []) latest.set(call.toolCallId, i);
		const first = (entry.kind === "tool-result" ? latest.get(entry.toolCallId ?? "") : undefined) ?? i;
		const round = rounds.get(first);
		if (round) round.push(i);
		else rounds.set(first, [i]);
	}
	return [...rounds.values()];
}

/** Runs of whole rounds that `may` allows. Kept entries do not end a run, a change of `group` does. */
export function runs(
	entries: readonly LogEntry[],
	may: (i: number) => boolean,
	group: (i: number) => string = () => "",
): Span[] {
	const found: { from: number; to: number; group: string }[] = [];
	let open = false;
	for (const round of toolRounds(entries)) {
		const [first = 0] = round;
		if (!round.every((i) => isHideable(entries[i] as LogEntry))) continue;
		if (!round.every(may)) {
			open = false;
			continue;
		}
		const [key, to] = [group(first), round.at(-1) ?? first];
		const last = found.at(-1);
		if (open && last?.group === key) last.to = Math.max(last.to, to);
		else found.push({ from: first, to, group: key });
		open = true;
	}
	return found;
}

/** The entries each replacement that `holds` hides, as indexes: the whole rounds inside its range. */
export function hiddenBy(
	entries: readonly LogEntry[],
	cuts: readonly ReplacementCut[],
	holds: (cut: ReplacementCut, own: readonly number[]) => boolean = () => true,
): Map<ReplacementCut, number[]> {
	const index = indexById(entries);
	const rounds = toolRounds(entries);
	const taken = new Set<number>();
	const hidden = new Map<ReplacementCut, number[]>();
	for (const cut of cuts) {
		const span = spanOf(index, cut.fromEntryId, cut.toEntryId);
		if (!span) continue;
		const own = rounds
			.filter((round) =>
				round.every((i) => i >= span.from && i <= span.to && !taken.has(i) && isHideable(entries[i] as LogEntry)),
			)
			.flat()
			.sort((a, b) => a - b);
		if (!own.length || !holds(cut, own)) continue;
		for (const i of own) taken.add(i);
		hidden.set(cut, own);
	}
	return hidden;
}

/** Entries that lie in a chapter or hold nothing a chapter could cover. */
export function covered(entries: readonly LogEntry[], chapters: readonly ChapterCard[]): (i: number) => boolean {
	const spans = chapterSpans(entries, chapters);
	return (i) => !isCoverable(entries[i] as LogEntry) || spans.some(({ from, to }) => i >= from && i <= to);
}
