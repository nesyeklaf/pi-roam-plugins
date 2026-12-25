// What the parts of one page share: the composer's button is not told the start screen's folder, and the choice made
// there outlives the start screen until the new session has it.

import type { MessageData, SessionId } from "@earendil-works/pi-roam/v1";
import type { LocationCommandProps } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSyncExternalStore } from "react";
import type { Choice } from "./plugin.ts";

export type StartScreen = Extract<LocationCommandProps, { readonly kind: "start" }>;

/** A choice the server keeps under `draft`, made for sessions of `workspace` in `folder` of `machine`. */
export type Chosen = {
	readonly draft: string;
	readonly workspace: string;
	readonly machine: string;
	readonly folder: string;
	readonly choice: Choice;
};

function shared<T>(first: T) {
	let value = first;
	const listeners = new Set<() => void>();
	const follow = (listener: () => void) => {
		listeners.add(listener);
		return () => void listeners.delete(listener);
	};
	return {
		get: () => value,
		set(next: T) {
			value = next;
			for (const listener of listeners) listener();
		},
		use: () =>
			useSyncExternalStore(
				follow,
				() => value,
				() => first,
			),
	};
}

export const startScreen = shared<StartScreen | undefined>(undefined);
export const chosen = shared<Chosen | undefined>(undefined);
/** Why the last Change location… of a session did nothing. */
export const notMoved = shared<{ readonly session: SessionId; readonly why: MessageData | string } | undefined>(
	undefined,
);
