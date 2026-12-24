import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { startTransition, useOptimistic } from "react";
import { type Mode, type ModePatch, SessionMode, StartMode } from "./plugin.ts";

const READ = ["mode"] as const;

export type Where =
	| { readonly kind: "session"; readonly workspace: WorkspaceId }
	| { readonly kind: "start" }
	| undefined;

export type ModeControl = {
	readonly mode: Mode;
	/** Absent for a reader who may not configure the session. */
	readonly set: ((patch: ModePatch) => void) | undefined;
	readonly error: string | undefined;
};

/** The mode a composer sends with. `undefined` outside a composer (Settings) and until it is known. */
export function useMode(where: Where): ModeControl | undefined {
	const session: SessionId | undefined = where?.kind === "session" ? sessionOf(where.workspace) : undefined;
	const own = useHeld(SessionMode, session === undefined ? undefined : { session }, READ);
	const start = useHeld(StartMode, where?.kind === "start" ? {} : undefined, READ);
	const action = useAction();
	const known = own.kind === "ready" ? own.held.data.mode : start.kind === "ready" ? start.held.data.mode : undefined;
	const [mode, guess] = useOptimistic(known, (now: Mode | undefined, patch: ModePatch) =>
		now === undefined ? now : ({ ...now, ...patch } as Mode),
	);
	if (mode === undefined) return undefined;
	const write =
		own.kind === "ready" ? own.held.can.configure?.set : start.kind === "ready" ? start.held.plain.set : undefined;
	return {
		mode,
		error: action.error,
		set:
			write &&
			((patch) =>
				startTransition(async () => {
					guess(patch);
					await action.overlap((ctx) => write(patch, ctx));
				})),
	};
}
