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
 * The current investigation is the open step that reaches furthest, if past the last step that was ever finished, and
 * everything after it, so older open work can give way. Without such a step it is what follows the last finished one, or
 * the last request if none was finished. Reopening is not part of that: a reopened step, finished or gone from the view before (`left`), and the step
 * the newest mark calls open keep only their own entries, which a release takes last (`reopened`).
 */
export function stepState(
	entries: readonly LogEntry[],
	chapters: readonly ChapterCard[],
	marks: readonly StepMarkRecord[],
	left: ReadonlySet<number> = new Set(),
): {
	done: ReadonlySet<number>;
	currentFrom: number;
	known: boolean;
	/** The newest mark of each marked entry. */
	newest: ReadonlyMap<number, StepMarkRecord>;
	reopened: ReadonlySet<number>;
} {
	const index = indexById(entries);
	const located = <T extends Pick<StepMarkRecord, "fromEntryId" | "toEntryId" | "state">>(list: readonly T[]) =>
		list.flatMap((record) => {
			const span = spanOf(index, record.fromEntryId, record.toEntryId);
			return span ? [{ ...span, state: record.state, record }] : [];
		});
	const reported = located(chapterSpans(entries, chapters).flatMap(({ card }) => card.steps ?? []));
	const marked = located(marks);
	const newest = new Map<number, StepMarkRecord>();
	for (const mark of marked) each(mark, (i) => newest.set(i, mark.record));
	const reopened = ({ from, to }: Span) => {
		for (let i = from; i <= to; i++) if (newest.get(i)?.state === "open") return true;
		return false;
	};
	const settled = marked.filter((mark) => mark.state === "completed" && !reopened(mark));
	const openSteps = reported.filter(
		(step) => step.state === "open" && !settled.some((mark) => mark.from <= step.from && mark.to > step.to),
	);
	const done = new Set<number>();
	const reopenedDone = new Set<number>();
	const judge = (unit: Span & { state: StepMarkRecord["state"] }, byHistorian: boolean) => {
		if (unit.state !== "completed") return;
		const contradicted = openSteps.some(
			(step) =>
				step.from <= unit.to &&
				step.to >= unit.from &&
				!(byHistorian && step.from <= unit.from && step.to >= unit.to && step.to - step.from > unit.to - unit.from),
		);
		const into = reopened(unit) ? reopenedDone : done;
		if (!contradicted) each(unit, (i) => into.add(i));
	};
	for (const unit of reported) judge(unit, true);
	for (const unit of marked) judge(unit, false);
	const lastDone = Math.max(-1, ...done, ...reopenedDone);
	let currentFrom = lastDone >= 0 ? lastDone + 1 : entries.findLastIndex((entry) => entry.kind === "user");
	if (currentFrom < 0) currentFrom = 0;
	const gone = ({ from, to }: Span) => {
		for (let i = from; i <= to; i++) if (reopenedDone.has(i) || left.has(i)) return true;
		return false;
	};
	const unfinished = [
		...openSteps,
		...marked.filter((mark) => mark.state === "open" && newest.get(mark.to)?.state === "open" && !gone(mark)),
	];
	// Of two that reach equally far, the outer one.
	const furthest = unfinished.toSorted((a, b) => b.to - a.to || a.from - b.from)[0];
	if (furthest && furthest.to >= lastDone) currentFrom = furthest.from;
	const reopenedNow = new Set(reopenedDone);
	const newestMark = marked.at(-1);
	if (newestMark?.state === "open") each(newestMark, (i) => reopenedNow.add(i));
	for (const i of done) reopenedNow.delete(i);
	return { done, currentFrom, known: reported.length + marked.length > 0, newest, reopened: reopenedNow };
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

/** Runs of entries that nothing but entries which are never hidden separates. */
export function spansOf(entries: readonly LogEntry[], indexes: readonly number[]): Span[] {
	const spans: { from: number; to: number }[] = [];
	for (const i of indexes) {
		const last = spans.at(-1);
		if (last && !entries.slice(last.to + 1, i).some(isHideable)) last.to = i;
		else spans.push({ from: i, to: i });
	}
	return spans;
}

/** The entries each replacement hides, as indexes: the whole rounds inside its range that it `keeps`. */
export function hiddenBy(
	entries: readonly LogEntry[],
	cuts: readonly ReplacementCut[],
	keeps: (cut: ReplacementCut, i: number) => boolean = () => true,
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
				round.every(
					(i) =>
						i >= span.from &&
						i <= span.to &&
						!taken.has(i) &&
						isHideable(entries[i] as LogEntry) &&
						keeps(cut, i),
				),
			)
			.flat()
			.sort((a, b) => a - b);
		if (!own.length) continue;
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
