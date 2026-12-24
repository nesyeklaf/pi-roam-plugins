// The conversation a block shows in, as the person reading it holds it: where a press goes, and what of its session the
// block can open beside the transcript.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSyncExternalStore } from "react";
import type { FenceProps } from "../host-api.ts";
import { useDraft } from "./composer.tsx";
import type { FencePlace } from "./fences.ts";

/** Check access only; no conversation method is called. */
const NO_READ = [] as const;

/** Conversation `conversation` of `session`; none named: its main one. */
export function useConversation(session: SessionId, conversation: ConversationKey | undefined) {
	const main = useMainConversation(session);
	const shown = conversation ?? (main.kind === "ready" ? main.main : undefined);
	const feed = useHeld(AgentConversation, shown === undefined ? undefined : { session, conversation: shown }, NO_READ);
	const draft = useDraft(session, shown, feed.kind === "ready" && feed.held.can.send !== undefined);
	return { key: shown === undefined ? undefined : `${session}/${shown}`, shown, ...draft };
}

/** What a session's area opens beside its transcript, given by the panel's commands while the area shows. */
export type Beside = {
	readonly openPanel: () => void;
	readonly openFile: FenceProps["openFile"];
};

const besides = new Map<string, Beside>();
const listeners = new Set<() => void>();

/** Gives `session`'s blocks `beside` until the returned function is called. */
export function provideBeside(session: SessionId, beside: Beside): () => void {
	besides.set(session, beside);
	for (const listener of listeners) listener();
	return () => {
		if (besides.get(session) !== beside) return;
		besides.delete(session);
		for (const listener of listeners) listener();
	};
}

/** What `session`'s area opens; `undefined` where it shows without one. */
export function useBeside(session: SessionId): Beside | undefined {
	return useSyncExternalStore(follow, () => besides.get(session));
}

function follow(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** `place` as ids, checked no further: they come from the page's own frames, and every hold is admitted by the server. */
export function idsOf(place: FencePlace): {
	readonly session: SessionId | undefined;
	readonly conversation: ConversationKey | undefined;
} {
	return {
		session: place.session as SessionId | undefined,
		conversation: place.conversation as ConversationKey | undefined,
	};
}
