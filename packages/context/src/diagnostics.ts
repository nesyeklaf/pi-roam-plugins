/** Historian limits, the durable budget and sanitized diagnostics. Nothing here holds prompts, answers or raw errors. */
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
	/** Calls for one chunk, fallback models included. */
	readonly maxAttemptsPerRun: number;
	readonly maxAttemptsPerCycle: number;
	/** Estimated prompt tokens of one call. */
	readonly maxRequestInputTokens: number;
	readonly maxCycleInputTokens: number;
	readonly maxCycleOutputTokens: number;
}

/** A Claude cycle archives about five chunks. These leave room for that plus a few failures. */
export function resolveHistorianLimits(
	{ historian }: Pick<ContextConfig, "historian">,
	overrides: Partial<HistorianLimits> = {},
): HistorianLimits {
	return {
		timeoutMs: 120_000,
		maxAttemptsPerRun: 3,
		maxAttemptsPerCycle: 12,
		maxRequestInputTokens: Math.ceil(historian.chunkTokens * 1.5) + 2_000,
		maxCycleInputTokens: historian.chunkTokens * 10,
		maxCycleOutputTokens: historian.maxOutputTokens * 16,
		...overrides,
	};
}

/** Plain JSON. Persist it per conversation and hand it to `restore` after a restart. */
export interface HistorianBudget {
	readonly version: 1;
	/** The counters below start over when a run names another cycle. Backoff stays. */
	readonly cycle: string;
	readonly attempts: number;
	/** Reserved before a call, then replaced by the reported usage. A lost call keeps its reservation. */
	readonly inputTokens: number;
	readonly outputTokens: number;
	/** Failed runs in a row, and the end of the pause they caused. */
	readonly failures: number;
	readonly retryAt: number;
}

export const emptyBudget = (cycle = ""): HistorianBudget => ({
	version: 1,
	cycle,
	attempts: 0,
	inputTokens: 0,
	outputTokens: 0,
	failures: 0,
	retryAt: 0,
});

/** Undefined for anything that is not a budget of this version. */
export function parseBudget(value: unknown): HistorianBudget | undefined {
	const saved = value as HistorianBudget | null | undefined;
	if (saved?.version !== 1 || typeof saved.cycle !== "string") return undefined;
	const { cycle, attempts, inputTokens, outputTokens, failures, retryAt } = saved;
	const counts = [attempts, inputTokens, outputTokens, failures, retryAt];
	if (!counts.every((count) => Number.isFinite(count) && count >= 0)) return undefined;
	return { version: 1, cycle, attempts, inputTokens, outputTokens, failures, retryAt };
}

/** How many events `BackgroundHistorian.events` keeps. */
export const HISTORIAN_EVENT_LIMIT = 50;

export type HistorianEventType =
	/** A model was not called: the request does not fit it (`errorClass` "overflow"). */
	| "skipped"
	| "budget-exhausted"
	/** A call starts. The token numbers are the reservation. */
	| "start"
	/** A usable card arrived. */
	| "response"
	| "failed"
	/** `onChapter` returned nothing: the save is not confirmed. */
	| "delivered"
	| "committed"
	/** `onChapter` resolved false: the card was stale or a duplicate. */
	| "discarded";

export interface HistorianEvent {
	readonly type: HistorianEventType;
	readonly at: number;
	readonly cycle: string;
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
