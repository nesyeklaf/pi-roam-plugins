import { method, obj, Session, SessionId, str, unknown } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { contextPlugin } from "./plugin.ts";
import type { HistorianBudget, HistorianEvent } from "./src/diagnostics.ts";
import type { TokenBreakdown } from "./src/types.ts";
/** Why Pi Context ended a request without sending it. */
export type StopReason = "too-large" | "unverifiable" | "history-changed" | "summary-failed" | "overflow";
/** A transcript entry without a model message: the person sees it, no model request and no history search holds it. */
export const Stop = contextPlugin.entry<{ version: 2; timestamp: number; reason: StopReason }>("stop");
export type Status = {
	/** Set until a later request is sent. */
	stop?: StopReason | undefined;
	model: string;
	max: number;
	tokens: TokenBreakdown;
	ratio: number;
	samples: number;
	chapters: number;
	bytes: number;
	hidden: number;
	ids: string[];
	cuts: { id: string; before: number; after: number; trigger: string; undone: boolean }[];
	running: boolean;
	warning: string;
	/** Sanitized metadata only: no prompts, answers or provider errors. */
	historian?: {
		events: readonly HistorianEvent[];
		budget: HistorianBudget;
		/** Since when the totals of `budget` and the two counts add up, across restarts. */
		since?: number | undefined;
		/** Set while the model order stored in the settings turns the historian off: unreadable or invalid. */
		off?: "stored-models" | undefined;
		candidates: number;
		used: number;
	};
};
export const Inspector = contextPlugin.remote("inspector", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		report: method(obj({ conversation: ConversationKey }), unknown()),
		undo: method(obj({ conversation: ConversationKey, id: str({ min: 1, max: 64 }) }), unknown()),
	},
	ticks: { configure: { gives: ["report", "undo"] } },
});
