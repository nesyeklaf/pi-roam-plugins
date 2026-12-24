// Ends a session's snooze once its agent's wait is over: mounted, showing nothing, for each snoozed session.
import { MyMarks, type SelectionRow, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { SessionWaits } from "./contract.ts";
import { giveBack } from "./filing.ts";
import { wokenAt } from "./grouping.ts";

const READ = ["ended"] as const;
const NO_READ = [] as const;

export function WaitOver({ row }: { readonly row: SelectionRow<WorkspaceId> }) {
	// Cast: a session is a workspace, by the same id.
	const session = row.row as unknown as SessionId;
	const waits = useHeld(SessionWaits, { session }, READ);
	const ended = waits.kind === "ready" ? waits.held.data.ended.rows[0]?.at : undefined;
	const hold = useHeld(MyMarks, {}, NO_READ);
	const marks = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(marks);
	const at = wokenAt(row, ended);
	/** The wait last stored as a return: a refused write isn't repeated. */
	const asked = useRef<number>(undefined);
	useEffect(() => {
		if (marks === undefined || at === undefined || asked.current === at) return;
		asked.current = at;
		void overlap((ctx) => giveBack((args, each) => marks.plain.set(args, each), row.row, at, ctx));
	}, [marks, overlap, row.row, at]);
	return null;
}
