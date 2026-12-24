import { randomUUID } from "node:crypto";
import type { Api, ContextView, Message, Model } from "@earendil-works/pi-roam/v1/worker";
import { buildHandoffCut, type ChunkInput, fitToBudget, modelFamily } from "./historian.ts";
import { artifacts, bind } from "./log.ts";
import * as policy from "./policy.ts";
import { buildPruneCut, entryTokens, findTailStart, planToolPrune, projectEntries } from "./prune.ts";
import { collectFileActivity } from "./read.ts";
import type { ContextConfig, CutRecord, HandoffCut, LogEntry } from "./types.ts";

/** Share of the prompt a swap must free if it stays over the swap limit. */
const MIN_SWAP_SAVINGS = 0.1;

export type View = ReturnType<typeof project>;
export function loadScope(
	view: ContextView,
	messages: readonly Message[],
	model: Pick<Model<Api>, "id" | "provider" | "contextWindow">,
	config: ContextConfig,
	cacheCold: boolean,
	cal = policy.createCalibration(),
	cwd?: string,
) {
	const maxContext = policy.resolveMaxContext(config, modelFamily(model), model.contextWindow);
	return {
		...artifacts(view.entries, view.head?.id),
		...bind(view, messages),
		maxContext,
		model,
		config,
		cal,
		cacheCold,
		cwd,
	};
}
/** `raw` and `shown` hold the entries after the handoff, as logged and as the model sees them, at the same index. */
export function project(scope: ReturnType<typeof loadScope>) {
	const { entries, cuts, undone, overheadChars, config, cal, cwd } = scope;
	const active = cuts.filter(({ id }) => !undone.has(id));
	const handoff = active.findLast(
		(cut): cut is HandoffCut => cut.kind === "handoff" && entries.some((e) => e.id === cut.firstKeptEntryId),
	);
	const start = Math.max(
		0,
		entries.findIndex(({ id }) => id === handoff?.firstKeptEntryId),
	);
	const raw = entries.slice(start);
	const pruned = active.flatMap((cut) => (cut.kind === "prune" ? cut.pruned : []));
	const shown = projectEntries(raw, pruned, config, cwd);
	const sum = (...kinds: LogEntry["kind"][]): number =>
		shown.reduce((total, entry) => total + (kinds.includes(entry.kind) ? entryTokens(entry, cal) : 0), 0);
	const system = policy.estimateTokens(overheadChars, cal);
	const other = policy.estimateTokens(handoff?.handoffText.length ?? 0, cal) + sum("other", "custom");
	const parts = { system, user: sum("user"), assistant: sum("assistant"), toolResults: sum("tool-result"), other };
	const total = Object.values(parts).reduce((a, b) => a + b);
	return { ...scope, handoff, pruned, raw, shown, tokens: { ...parts, total } };
}

/** What the view needs next: a cut to apply, a chapter to write, or nothing. */
export function nextStep(view: View, timestamp: number): { cut?: CutRecord | undefined; chunk?: ChunkInput } {
	const {
		entries,
		shown,
		config,
		cal,
		maxContext,
		cacheCold,
		tokens: { total, system },
	} = view;
	const over = (ratio: number): boolean => total >= ratio * maxContext;
	// A small budget protects a smaller tail, or no handoff could fit it.
	const fitted = fitToBudget(config, maxContext);
	const canPrune = over(config.warmPruneRatio) || (cacheCold && total >= config.coldPruneMinTokens);
	const planned = canPrune
		? planToolPrune({ ...view, config: fitted, entries: view.raw, alreadyPruned: view.pruned })
		: undefined;
	const plan = planned && planned.totalSavingsTokens > 0 ? planned : undefined;
	const canSwap = over(config.historianSwapRatio);
	const tailId = shown[Math.min(findTailStart(shown, fitted, cal), shown.length - 1)]?.id;
	const tail = entries.slice(entries.findIndex(({ id }) => id === tailId));
	const chunk: ChunkInput = { ...view, protectedTailIds: new Set(tail.map(({ id }) => id)), flush: canSwap };
	// An undone cut would otherwise come back with the next request. It stops cuts only: chapters are still prepared.
	const isHeld = view.cuts.some((cut) => view.undone.has(cut.id) && total < cut.tokensBefore * 1.1);
	if (isHeld && !over(config.fallbackCutRatio)) return over(config.historianStartRatio) ? { chunk } : {};
	const handoff = (trigger: HandoffCut["trigger"]): HandoffCut | undefined => {
		const fileLists = collectFileActivity(entries, view.cwd);
		const carried = { notebook: view.notebook.content, fileLists, tokensBefore: total, overheadTokens: system };
		return buildHandoffCut({
			...chunk,
			...carried,
			trigger,
			previousFirstKeptEntryId: view.handoff?.firstKeptEntryId,
		});
	};
	// A cut counts only with what the next request would really hold.
	const after = (cut: CutRecord) => project({ ...view, cuts: [...view.cuts, cut] }).tokens.total;
	// Over the fallback limit a swap has to get below it. Below, it has to be worth rewriting the cached prefix.
	const isAdequate = (cut: CutRecord): boolean => {
		const left = after(cut);
		if (left >= total || left >= config.fallbackCutRatio * maxContext) return false;
		return left < config.historianSwapRatio * maxContext || total - left >= total * MIN_SWAP_SAVINGS;
	};
	const candidate = canSwap ? handoff("swap-handoff") : undefined;
	const swap = candidate && isAdequate(candidate) ? candidate : undefined;
	// Negative: a prune that frees nothing must not stand in front of a handoff, whatever minimum is configured.
	const prunableSavings = plan?.totalSavingsTokens ?? -1;
	const gate = { visibleTokens: total, prunableSavings, maxContext, cacheCold, config };
	const { action } = policy.decideAction({ ...gate, historianReady: swap !== undefined });
	const prune = { id: randomUUID(), timestamp, snapshotEntryId: entries.at(-1)?.id ?? "", tokensBefore: total };
	if (plan && (action === "cold-prune" || action === "warm-prune"))
		return { cut: buildPruneCut({ ...prune, trigger: action, plan }) };
	if (action === "swap-handoff") return { cut: swap };
	if (action === "fallback-cut") {
		const fallback = handoff("fallback-cut");
		return fallback && after(fallback) < total ? { cut: fallback } : {};
	}
	return action === "prepare-historian" ? { chunk } : {};
}

export function advance(scope: ReturnType<typeof loadScope>, now: number) {
	let view = project(scope);
	const added: CutRecord[] = [];
	for (let pass = 0; pass < 8; pass++) {
		const { cut, chunk } = nextStep(view, now);
		if (!cut) return { view, added, chunk };
		const next = project({ ...scope, cuts: [...view.cuts, cut] });
		if (next.tokens.total >= view.tokens.total) break;
		added.push({ ...cut, tokensAfter: next.tokens.total });
		view = next;
	}
	return { view, added };
}
export function render(messages: readonly Message[], { order, raw, shown, handoff }: View): Message[] {
	const output: Message[] = [];
	let inserted = false;
	// Calls the view dropped. Their results must go too, also synthetic errors that have no log entry.
	const orphaned = new Set<string>();
	const visible = new Map(
		shown.map((e, i) => [e.id, { ...e, changed: e.text !== raw[i].text || e.imageCount !== raw[i].imageCount }]),
	);
	messages.forEach((message, index) => {
		const id = order[index];
		if (id !== null && handoff && !inserted) {
			output.push({ role: "user", timestamp: handoff.timestamp, content: handoff.handoffText });
			inserted = true;
		}
		const gone = id !== null && !visible.has(id);
		if (message.role === "assistant")
			for (const block of message.content)
				if (block.type === "toolCall") orphaned[gone ? "add" : "delete"](block.id);
		if (message.role === "toolResult" && orphaned.has(message.toolCallId)) return;
		if (id === null) {
			output.push(message);
			return;
		}
		const entry = visible.get(id);
		if (!entry) return;
		if (message.role !== "toolResult" || !entry.changed) {
			output.push(message);
			return;
		}
		const images = entry.imageCount ? message.content.filter((b) => b.type === "image") : [];
		output.push({ ...message, content: [{ type: "text", text: entry.text }, ...images] });
	});
	return output;
}
