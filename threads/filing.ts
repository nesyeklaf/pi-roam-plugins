// Filing a session: its marks, written one after another (`MyMarks` sets one a call). `Filed` goes first, so a write
// that stops halfway leaves the session in a list that shows it (see `groupOf` for a snooze with no time yet).
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { FailedBefore, Filed, FiledAt, Pinned, SnoozedUntil } from "./contract.ts";
import type { SessionFacts } from "./grouping.ts";

/** The one call of `MyMarks` used here. */
export type SetMark = (
	args: {
		readonly workspace: WorkspaceId;
		readonly row: WorkspaceId;
		readonly mark: string;
		readonly value: boolean | number | string;
	},
	ctx: Context,
) => Promise<unknown>;

type Change = readonly [mark: { readonly name: string }, value: boolean | number | string];

async function write(set: SetMark, session: WorkspaceId, changes: readonly Change[], ctx: Context): Promise<void> {
	for (const [mark, value] of changes) await set({ workspace: session, row: session, mark: mark.name, value }, ctx);
}

export function snooze(set: SetMark, session: WorkspaceId, failed: boolean, until: number, ctx: Context) {
	return write(
		set,
		session,
		[
			[FailedBefore, failed],
			[Filed, "snoozed"],
			[FiledAt, Date.now()],
			[SnoozedUntil, until],
		],
		ctx,
	);
}

/** Settles it; as in T3 Code, that ends its snooze and its pin. */
export function settle(set: SetMark, session: WorkspaceId, facts: SessionFacts, ctx: Context) {
	return write(
		set,
		session,
		[
			[Filed, "settled"],
			// Never before its newest message, whose time is another machine's clock.
			[FiledAt, Math.max(Date.now(), facts.touchedAt)],
			[SnoozedUntil, 0],
			[Pinned, false],
		],
		ctx,
	);
}

/** Back to the Inbox, standing at `at`. */
export function giveBack(set: SetMark, session: WorkspaceId, at: number, ctx: Context) {
	return write(
		set,
		session,
		[
			[Filed, "returned"],
			[FiledAt, at],
			[SnoozedUntil, 0],
		],
		ctx,
	);
}

export function pin(set: SetMark, session: WorkspaceId, pinned: boolean, ctx: Context) {
	return write(set, session, [[Pinned, pinned]], ctx);
}
