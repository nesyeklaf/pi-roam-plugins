import { method, obj, Session, SessionId, str, unknown } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { contextPlugin } from "./plugin.ts";
import type { HistorianBudget, HistorianEvent } from "./src/diagnostics.ts";
import type { TokenBreakdown } from "./src/types.ts";
export type Warning = "config-invalid" | "diagnostics-unsaved" | "historian-unavailable";
/** Why Pi Context ended a request without sending it. */
export type StopReason =
	| "too-large"
	| "unverifiable"
	| "history-changed"
	| "summary-failed"
	| "overflow"
	| "prompt-too-large"
	/** Nothing was held back: the model tried to add a standing rule to a full list. */
	| "rules-full";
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
	/** `from` and `to` are the first and last entry a step replacement hides. */
	cuts: {
		id: string;
		before: number;
		after: number;
		trigger: string;
		undone: boolean;
		from?: string | undefined;
		to?: string | undefined;
		/** A reopened step whose original did not fit: it hides nothing that was not hidden before. */
		reopened?: true | undefined;
	}[];
	/** Chapters that requests only name in the index, with the entries they cover. */
	archived?: { id: string; from: string; to: string }[] | undefined;
	running: boolean;
	/** Empty without one; the pane words each. */
	warning: "" | Warning;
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
/** A standing rule. `sourceEntryId` is the user message the model cited; a rule typed in the pane may have none. */
export type Rule = {
	id: string;
	text: string;
	author: "user" | "model";
	sourceEntryId?: string | undefined;
	/** The cited message around the quote, at most 200 characters with "…" at cuts. Only on model rules. */
	excerpt?: string | undefined;
};
/** The current rules in display order, and their size in tokens against the limit. */
export type Rules = { rules: Rule[]; used: number; limit: number };
/** `gone`: the rule was removed or replaced meanwhile. */
export type RuleRejection = "full" | "empty" | "gone";
export type RuleChange = Rules & { rejected?: RuleRejection | undefined };
const Id = str({ min: 1, max: 64 });
const RuleText = str({ min: 1, max: 20_000 });
export const Inspector = contextPlugin.remote("inspector", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		report: method(obj({ conversation: ConversationKey }), unknown()),
		undo: method(obj({ conversation: ConversationKey, id: Id }), unknown()),
		rules: method(obj({ conversation: ConversationKey }), unknown()),
		addRule: method(obj({ conversation: ConversationKey, text: RuleText }), unknown()),
		editRule: method(obj({ conversation: ConversationKey, id: Id, text: RuleText }), unknown()),
		removeRule: method(obj({ conversation: ConversationKey, id: Id }), unknown()),
	},
	ticks: {
		// Whoever reads the session sees the rules; the rest of the pane stays with its editors.
		read: { gives: ["rules"] },
		configure: { gives: ["report", "undo", "rules", "addRule", "editRule", "removeRule"] },
	},
});
