// The signed-in person's actionable requests. The server filters dismissed requests before pagination and
// changes revision on dismiss/restore. Publish all pages together so a partial read can never drive Dismiss all.
import type { Context, RequestId, RequestInbox, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Held, useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import type { Prompt, Waiting } from "./grouping.ts";

const NONE: Waiting = new Map();
const PAGE = 100;

// Stock Pi exposes neither method. Test the held reference, not the package version or the presence of requests.
type Change = (args: { requests: RequestId[] }, ctx: Context) => Promise<null>;
type Native = Held<typeof RequestInbox, readonly ["revision"]>;
export type Inbox = Omit<Native, "plain"> & {
	readonly plain: Pick<Native["plain"], "actionablePage"> & { readonly dismiss?: Change; readonly restore?: Change };
};
export type Dismiss = (requests: RequestId[]) => void;

async function readWaiting(inbox: Inbox, current: () => boolean, ctx: Context): Promise<Waiting> {
	const sessions = new Map<WorkspaceId, { newest: number; requests: Prompt[] }>();
	let after: RequestId | undefined;
	do {
		const page = await inbox.plain.actionablePage({ limit: PAGE, ...(after === undefined ? {} : { after }) }, ctx);
		for (const { conversation, workspace, raisedAt, request, description, why, type } of page.rows) {
			const session = (conversation?.session ?? workspace) as WorkspaceId;
			const group = sessions.get(session) ?? { newest: raisedAt, requests: [] };
			group.newest = Math.max(group.newest, raisedAt);
			group.requests.push({ request, label: description.trim() || why.trim() || type });
			sessions.set(session, group);
		}
		after = page.next;
	} while (after !== undefined && current());
	return sessions;
}

export function useWaiting(inbox: Inbox | undefined) {
	const { overlap } = useAction(inbox);
	const [read, setRead] = useState<{ inbox: Inbox; waiting: Waiting; error?: string }>();
	const [retry, setRetry] = useState(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Retry explicitly reloads the same revision.
	useEffect(() => {
		if (inbox === undefined) return;
		let current = true;
		void overlap((ctx) => readWaiting(inbox, () => current, ctx)).then((result) => {
			if (!current) return;
			if (result.kind === "done") setRead({ inbox, waiting: result.value });
			else setRead({ inbox, waiting: NONE, error: result.error });
		});
		return () => {
			current = false;
		};
	}, [inbox, overlap, retry]);

	// A revision gives a new snapshot, but plain stays stable for the life of this person's reference. Keep the
	// previous groups during a refresh, never across references. Don't act on old IDs while new pages arrive.
	const plain = inbox?.plain;
	const snapshot = read?.inbox.plain === plain ? read : undefined;
	const fresh = snapshot?.inbox === inbox && snapshot?.error === undefined;
	const { run, pending, error } = useAction(inbox);
	const [last, setLast] = useState<{ owner: Inbox["plain"]; requests: RequestId[] }>();
	const dismiss = useCallback(
		(requests: RequestId[]) => {
			const change = plain?.dismiss;
			if (!plain || !change) return;
			void run((ctx) => change({ requests }, ctx)).then((result) => {
				if (result.kind === "done") setLast({ owner: plain, requests });
			});
		},
		[plain, run],
	);
	const undo = () => {
		const restore = plain?.restore;
		if (!restore || !last || last.owner !== plain) return;
		void run((ctx) => restore({ requests: last.requests }, ctx)).then((result) => {
			if (result.kind === "done") setLast(undefined);
		});
	};
	return {
		waiting: snapshot?.waiting ?? NONE,
		fresh,
		dismiss: typeof plain?.dismiss === "function" && typeof plain.restore === "function" ? dismiss : undefined,
		busy: pending || !fresh,
		dismissed: last && last.owner === plain ? last.requests.length : 0,
		undo,
		forget: () => setLast(undefined),
		error: snapshot?.error ?? error,
		retry: snapshot?.error === undefined ? undefined : () => setRetry(retry + 1),
	};
}
