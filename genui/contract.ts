// The Generative UI tools kind (`superdao.genui.tools`): whether a place's agents are told of the live components and get
// the tools for writing them (`superdao__genui__tools__guide`, `…__validate`), one switch each. The plugin seeds one in
// Pi, so every session has them unless a place hides it or a nearer one overrides it.

import {
	bool,
	EpochMs,
	type IdOf,
	listOf,
	method,
	obj,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { genuiPlugin } from "./plugin.ts";

/** The tools' switches, in the order Settings shows them. */
export const GENUI_SWITCHES = ["guide", "validate"] as const;

/** The tools: one switch per tool; Use gives the agents those switched on. */
export const GenuiToolsKind = genuiPlugin.thing("tools", toolSwitches(GENUI_SWITCHES, "Generative UI"));

/** A Generative UI tools thing's id. */
export type GenuiToolsId = IdOf<typeof GenuiToolsKind>;

/** A transcript row and fence ordinal within its conversation. Only the digest of the revision crosses the wire. */
export const PromptFields = {
	conversation: ConversationKey,
	source: str({ pattern: "^a:[1-9][0-9]{0,15}:(0|[1-9][0-9]{0,8})$", max: 28 }),
	revision: str({ pattern: "^[a-f0-9]{64}$", max: 64 }),
};
export const Dismissal = obj({ ...PromptFields, at: EpochMs });
export type Dismissal = Static<typeof Dismissal>;
export type PromptId = Omit<Dismissal, "at">;

/** A person's live, session-local list. GenUI prompts aren't requests and have no message or answer endpoint. */
export const Dismissals = genuiPlugin.remote("dismissals", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { dismissed: listOf(Dismissal) },
	methods: { set: method(obj({ ...PromptFields, dismissed: bool() })) },
});
