/** Which raw entries stored chapter cards really stand for. A card's end alone says nothing about what precedes it. */
import type { ChapterCard, LogEntry } from "./types.ts";

export interface ChapterSpan {
	readonly card: ChapterCard;
	/** Indexes into the entries, both included. */
	readonly from: number;
	readonly to: number;
}

/** Entries with content a chapter or a handoff can lose. An empty one never needs a chapter. */
export const isCoverable = (entry: LogEntry): boolean =>
	entry.kind !== "custom" &&
	entry.kind !== "system" &&
	Boolean(entry.text || entry.imageCount || entry.toolCalls?.length || entry.nestedCalls?.length);

/** Cards with both ends on this branch, in log order. */
export function chapterSpans(entries: readonly LogEntry[], chapters: readonly ChapterCard[]): ChapterSpan[] {
	const index = new Map(entries.map((entry, i) => [entry.id, i]));
	return chapters
		.flatMap((card) => {
			const [from, to] = [index.get(card.fromEntryId), index.get(card.toEntryId)];
			return from === undefined || to === undefined || from > to ? [] : [{ card, from, to }];
		})
		.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Index after the last entry that chapters cover without a gap from the first entry on. */
export function coveredEnd(entries: readonly LogEntry[], chapters: readonly ChapterCard[]): number {
	let end = 0;
	for (const { from, to } of chapterSpans(entries, chapters)) {
		if (entries.slice(end, from).some(isCoverable)) break;
		end = Math.max(end, to + 1);
	}
	return end;
}

/** Every run of entries before `end` that no card covers, as indexes into the entries, both included. */
export function uncoveredRanges(
	entries: readonly LogEntry[],
	chapters: readonly ChapterCard[],
	end: number,
): { from: number; to: number }[] {
	const spans = chapterSpans(entries, chapters);
	const ranges: { from: number; to: number }[] = [];
	let open = false;
	for (const [i, entry] of entries.slice(0, end).entries()) {
		if (!isCoverable(entry)) continue;
		const last = ranges.at(-1);
		if (spans.some(({ from, to }) => i >= from && i <= to)) open = false;
		else if (open && last) last.to = i;
		else {
			ranges.push({ from: i, to: i });
			open = true;
		}
	}
	return ranges;
}
