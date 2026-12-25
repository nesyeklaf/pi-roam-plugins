// Pi Roam's own `LocationCommand`, replaced: it is the one part of the start screen that gets the chosen folder. This
// one passes the folder on, and offers "Change location…" as the original does.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { type Command, useAction, useCommand } from "@earendil-works/pi-roam/v1/web";
import {
	type LocationCommandProps,
	LocationPage,
	useConversationLocation,
	useSessionAgent,
	useSessionPreset,
} from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect } from "react";
import { notMoved, type StartScreen, startScreen } from "./page-state.ts";
import { messages } from "./plugin.ts";

/** Declared by `pi.sessions`; a handler is found by its id. */
const CHANGE: Command = { id: "pi.sessions.change-location", title: messages.message("location") };

export function LocationCommandView(props: LocationCommandProps) {
	return props.kind === "start" ? <Start {...props} /> : <InSession {...props} />;
}

function Start(props: StartScreen) {
	useEffect(() => {
		startScreen.set(props);
		return () => {
			if (startScreen.get() === props) startScreen.set(undefined);
		};
	}, [props]);
	const { workspace, value, onChange, preset } = props;
	useCommand(CHANGE, () => ({
		page: <LocationPage onChange={onChange} preset={preset} value={value} workspace={workspace} />,
	}));
	return null;
}

const NOTHING = [] as const;

function InSession({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const where = useConversationLocation(session, conversation);
	const agent = useSessionAgent(session, NOTHING);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const { run } = useAction(configure);
	const move =
		configure &&
		(async (location: Location) => {
			notMoved.set(undefined);
			const result = await run((ctx) => configure.moveLocation({ conversation, location }, ctx));
			if (result.kind === "failed") notMoved.set({ session, why: result.error });
		});
	const preset = useSessionPreset(session, move);
	const at = where.kind === "ready" ? where.chosen : undefined;
	useCommand(
		CHANGE,
		at === undefined || move === undefined
			? undefined
			: () => ({
					page: (
						<LocationPage
							onChange={(choice) => {
								if (choice.kind === "folder") void move(choice.location);
								else notMoved.set({ session, why: messages.message("noScratch") });
							}}
							preset={preset}
							value={at && { kind: "folder", location: at }}
							workspace={session}
						/>
					),
				}),
	);
	return null;
}
