// Who works in a folder: every live session of the Pi, read as the server. Only counts leave here, never a name: the
// person asking may not see the other sessions.

import {
	type Ctx,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	pathBelow,
	SelectionList,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { foldersNow, PlaceFoldersOf } from "@earendil-works/pi-roam/v1/server/files";
import { type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { branches } from "./plugin.ts";

/** Every session that is not archived. */
export const LiveSessions = branches.selection("live-sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [],
});

/** Which of `roots` holds `folder`: the innermost, as a worktree may lie inside another checkout. */
export function rootOf(roots: readonly string[], folder: string): string | undefined {
	return roots
		.filter((root) => pathBelow(root, folder) !== undefined)
		.reduce<string | undefined>(
			(deepest, root) => (root.length > (deepest?.length ?? -1) ? root : deepest),
			undefined,
		);
}

/** The sessions besides `session` working in checkout `root`, and how many of them have an agent running. */
export async function othersIn(
	root: string,
	roots: readonly string[],
	machine: MachineId,
	session: SessionId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly sessions: number; readonly running: number }> {
	let sessions = 0;
	let running = 0;
	const rows = (await liveSessions(ctx)).filter(({ row }) => sessionOf(row as WorkspaceId) !== session);
	for (let at = 0; at < rows.length; at += 20)
		await Promise.all(
			rows.slice(at, at + 20).map(async ({ row, summary }) => {
				const place = await ctx.get(PlaceFoldersOf, { workspace: row as WorkspaceId, machine });
				try {
					const folders = await foldersNow(place, ctx);
					if (!folders.some((folder) => rootOf(roots, folder) === root)) return;
					sessions++;
					if (((summary as SessionSummary | null)?.busy ?? 0) > 0) running++;
				} finally {
					place.release();
				}
			}),
		);
	return { sessions, running };
}

async function liveSessions(ctx: Ctx<PiRoamPrincipal>): Promise<readonly SelectionRow[]> {
	const list = await ctx.get(SelectionList, {
		screen: branches.id("others"),
		selection: LiveSessions.name,
		workspace: PI_WORKSPACE,
	});
	// A list has a window only while followed.
	const followed = await list.list.watch(ctx);
	followed.start(async () => {});
	try {
		while (followed.value.moreAfter) await list.more(ctx);
		return followed.value.rows;
	} finally {
		await followed.stop();
		list.release();
	}
}
