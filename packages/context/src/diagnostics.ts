/** Historian limits, the durable usage and pause state, and sanitized diagnostics. No prompts, answers or raw errors. */
import type { ContextConfig } from "./types.ts";

export type HistorianErrorClass =
	| "timeout"
	| "aborted"
	| "auth"
	| "rate-limit"
	| "overflow"
	| "provider"
	| "truncated"
	| "validation"
	| "storage";

/** The only error the historian throws or reports. The provider's message is classified, then dropped. */
export class HistorianError extends Error {
	override readonly name = "HistorianError";
	readonly errorClass: HistorianErrorClass;
	constructor(errorClass: HistorianErrorClass, modelKey?: string) {
		super(modelKey ? `historian ${modelKey}: ${errorClass}` : `historian: ${errorClass}`);
		this.errorClass = errorClass;
	}
}

export function classifyProviderError(raw: unknown): HistorianErrorClass {
	const text = String(raw instanceof Error ? raw.message : (raw ?? ""));
	if (/context.{0,20}(length|window)|prompt is too long|too many tokens|maximum context|\b413\b/i.test(text))
		return "overflow";
	if (/\b429\b|rate.?limit|quota|overloaded|\b529\b/i.test(text)) return "rate-limit";
	if (/\b40[13]\b|unauthori[sz]ed|forbidden|api.?key|authenticat|credential|oauth/i.test(text)) return "auth";
	return /timed? ?out/i.test(text) ? "timeout" : "provider";
}

export interface HistorianLimits {
	/** Deadline of one provider call. */
	readonly timeoutMs: number;
	/** Calls for one chunk. A shorter model list starts over. */
	readonly maxAttemptsPerRun: number;
	/** Estimated prompt tokens of one call. */
	readonly maxRequestInputTokens: number;
}

/** There is no hourly or token total: each source range yields at most one chapter, and failures pause the historian. */
export function resolveHistorianLimits(
	{ historian }: Pick<ContextConfig, "historian">,
	overrides: Partial<HistorianLimits> = {},
): HistorianLimits {
	return {
		timeoutMs: 120_000,
		maxAttemptsPerRun: 3,
		maxRequestInputTokens: Math.ceil(historian.chunkTokens * 1.5) + 2_000,
		...overrides,
	};
}

const PAUSE_REASONS = ["failures", "cancelled", "storage", "unreadable"] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** Plain JSON. Persist it per conversation and hand it to `restore` after a restart. */
export interface HistorianBudget {
	readonly version: 1;
	/** Calls made in this conversation. Counted before the call, so a lost one is included. */
	readonly attempts: number;
	/** Totals the providers reported. */
	readonly inputTokens: number;
	readonly outputTokens: number;
	/** Failed calls in a row, and the end of the pause they caused. A call counts from before it is made. */
	readonly failures: number;
	readonly retryAt: number;
	/** Calls in a row whose result the session no longer wanted. */
	readonly aborted?: number;
	/** What set `retryAt`. Absent after a success. */
	readonly pausedBy?: PauseReason;
}

/** `retryAt` of a state that could not be read: the latest valid `Date`, so no paid call follows. */
export const UNTRUSTED_RETRY_AT = 8.64e15;

export const emptyBudget = (): HistorianBudget => ({
	version: 1,
	attempts: 0,
	inputTokens: 0,
	outputTokens: 0,
	failures: 0,
	retryAt: 0,
	aborted: 0,
});

/** Undefined for anything that is not a budget of this version. */
export function parseBudget(value: unknown): HistorianBudget | undefined {
	const saved = value as HistorianBudget | null | undefined;
	if (saved?.version !== 1) return undefined;
	const { attempts, inputTokens, outputTokens, failures, retryAt, aborted = 0, pausedBy } = saved;
	const counts = [attempts, inputTokens, outputTokens, failures, retryAt, aborted];
	if (!counts.every((count) => Number.isFinite(count) && count >= 0)) return undefined;
	const reason = pausedBy && PAUSE_REASONS.includes(pausedBy) ? { pausedBy } : {};
	return { version: 1, attempts, inputTokens, outputTokens, failures, retryAt, aborted, ...reason };
}

/** How many events `BackgroundHistorian.events` keeps. */
export const HISTORIAN_EVENT_LIMIT = 50;

export type HistorianEventType =
	/** A model was not called: the request does not fit it (`errorClass` "overflow"). */
	| "skipped"
	/** A call starts. The token numbers are the estimate and the output limit. */
	| "start"
	/** A usable card arrived. */
	| "response"
	| "failed"
	| "committed"
	/** `onChapter` resolved false: the card was stale or a duplicate. */
	| "discarded";

export interface HistorianEvent {
	readonly type: HistorianEventType;
	readonly at: number;
	readonly fromEntryId: string;
	readonly toEntryId: string;
	readonly modelKey?: string;
	/** Number of this call within its run, from 1. */
	readonly attempt?: number;
	readonly inputTokens?: number;
	readonly outputTokens?: number;
	readonly durationMs?: number;
	readonly stopReason?: string;
	readonly errorClass?: HistorianErrorClass;
}
