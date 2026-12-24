import { randomUUID } from "node:crypto";
import type { Api, ContextView, Message, Model } from "@earendil-works/pi-roam/v1/worker";
import { chapterSpans } from "./coverage.ts";
import { buildHandoffCut, type ChunkInput, fitToBudget, modelFamily, renderReplacements } from "./historian.ts";
import { artifacts, bind } from "./log.ts";
import * as policy from "./policy.ts";
import { buildPruneCut, entryTokens, findTailStart, planToolPrune, projectEntries } from "./prune.ts";
import { collectFileActivity } from "./read.ts";
import { placeRules, renderRules } from "./rules.ts";
import { covered, hiddenBy, isHideable, runs, type Span, spansOf, stepState } from "./steps.ts";
import type { ContextConfig, CutRecord, HandoffCut, LogEntry, ReplacementCut } from "./types.ts";
import { PI_CONTEXT_TOOLS, PI_CONTEXT_SCHEMA_VERSION as version } from "./types.ts";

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
	const found = artifacts(view.entries, view.head?.id);
	return {
		...found,
		/** The cuts that have a record: any other one in a later `cuts` is new. */
		recorded: new Set(found.cuts.map((cut) => cut.id)),
		...bind(view, messages),
		maxContext,
		/** The working budget of the model. A forced pass lowers `maxContext`, never this. */
		budget: maxContext,
		model,
		config,
		cal,
		cacheCold,
		cwd,
		/** Set where `maxContext` was lowered to make a request fit: how full the real budget is. */
		realPressure: undefined as number | undefined,
		/** Set by a forced pass, which tries shares until one fits: the tail a handoff keeps, as a share of `maxContext`. */
		tailShare: undefined as number | undefined,
		/**
		 * Set by the later forced passes: step cuts that leave a request too large would keep the handoff, which takes more,
		 * from ever running.
		 */
		noStepCuts: false,
	};
}
/** `raw` and `shown` hold the entries after the handoff, as logged and as the model sees them, at the same index. */
/** Counted for tests: a projection reads the whole session, so a reduction may only need a few. */
export let projections = 0;

export function project(scope: ReturnType<typeof loadScope>) {
	projections++;
	const { entries, cuts, undone, overheadChars, config, cal, cwd } = scope;
	const active = cuts.filter(({ id }) => !undone.has(id));
	const handoff = active.findLast(
		(cut): cut is HandoffCut => cut.kind === "handoff" && entries.some((e) => e.id === cut.firstKeptEntryId),
	);
	const start = Math.max(
		0,
		entries.findIndex(({ id }) => id === handoff?.firstKeptEntryId),
	);
	const replacements = active.filter((cut) => cut.kind === "replacement");
	const pruned = active.flatMap((cut) => (cut.kind === "prune" ? cut.pruned : []));
	const state = replacements.length ? stepState(entries, scope.chapters, scope.marks) : undefined;
	// Finished work stays replaced while it is finished, a release until a later mark calls its work open.
	const keeps = (cut: ReplacementCut, i: number): boolean => {
		if (cut.trigger === "step-replace") return state?.done.has(i) === true;
		const mark = state?.newest.get(i);
		return mark?.state !== "open" || mark.timestamp <= cut.timestamp;
	};
	const system = policy.estimateTokens(overheadChars, cal);
	const rebuiltAt = cuts.some(({ id }) => !scope.recorded.has(id)) ? Number.POSITIVE_INFINITY : scope.rebuiltAt;
	const lay = (held: readonly ReplacementCut[]) => {
		const hidden = new Map(
			[...hiddenBy(entries, held, keeps)].flatMap(([cut, own]) => {
				const kept = own.filter((i) => i >= start);
				return kept.length ? [[cut, kept] as const] : [];
			}),
		);
		const gone = new Set([...hidden.values()].flat());
		// The real budget, also in a forced pass, so that the next request renders the same text.
		const inserts = renderReplacements({ ...scope, maxContext: scope.budget }, hidden);
		const raw = entries.slice(start).filter((_, i) => !gone.has(start + i));
		const shown = projectEntries(raw, pruned, config, cwd);
		const sum = (...kinds: LogEntry["kind"][]): number =>
			shown.reduce((total, entry) => total + (kinds.includes(entry.kind) ? entryTokens(entry, cal) : 0), 0);
		const visible = shown.flatMap(({ kind, id }) => (kind === "tool-result" ? [] : [Number.parseInt(id, 10)]));
		const placed = placeRules(scope.lists, rebuiltAt, visible);
		const inserted = [
			handoff?.handoffText,
			...[...inserts.values()].map(({ text }) => text),
			...[...placed.values()].map(({ rules }) => renderRules(rules)),
		];
		const other =
			inserted.reduce((total, text) => total + policy.estimateTokens(text?.length ?? 0, cal), 0) +
			sum("other", "custom");
		const parts = { system, user: sum("user"), assistant: sum("assistant"), toolResults: sum("tool-result"), other };
		const total = Object.values(parts).reduce((a, b) => a + b);
		// The replacements that still hide something: the others no longer apply to the request.
		const hiding = new Set([...hidden.keys()].map(({ id }) => id));
		return { gone, hiding, inserts, placed, raw, shown, tokens: { ...parts, total } };
	};
	const over = (total: number) => scope.maxContext > 0 && total >= config.fallbackCutRatio * scope.maxContext;
	let laid = lay(replacements);
	let pins: ReplacementCut[] = [];
	// The originals of reopened work return if the request stays below the fallback limit with them.
	if (state && over(laid.tokens.total)) {
		// Persisted, so that no later reduction shows and hides them by turns. A budget that a forced pass lowered
		// hides them for this request only: it says nothing about how full the context is.
		const isFull =
			laid.tokens.total >= config.fallbackCutRatio * scope.budget ||
			(scope.realPressure ?? 0) >= config.fallbackCutRatio;
		// Full, only a reopening that no answer has followed stays out. Originals that were back are open work like any
		// other: a release takes them after the rest.
		const answered = entries.findLast((entry) => entry.kind === "assistant")?.timestamp ?? 0;
		const reopened = reopenedPins(scope, replacements, laid.gone, state.newest).filter(
			(pin) => !isFull || pin.timestamp > answered,
		);
		if (reopened.length) {
			let kept = reopened;
			laid = lay([...replacements, ...kept]);
			// The newest reopening comes back first if only some fit.
			for (const pin of reopened.length > 1 ? reopened : []) {
				const rest = kept.filter((other) => other !== pin);
				const tried = lay([...replacements, ...rest]);
				if (!over(tried.tokens.total)) [kept, laid] = [rest, tried];
			}
			if (isFull) pins = kept;
		}
	}
	return { ...scope, handoff, pruned, start, pins, ...laid };
}

/**
 * A release for each run of reopened entries that no replacement holds any more, newest reopening first. It keeps the
 * chapter in their place, labelled. What the user took out of a replacement by undoing it is not among them.
 */
function reopenedPins(
	scope: ReturnType<typeof loadScope>,
	replacements: readonly ReplacementCut[],
	gone: ReadonlySet<number>,
	newest: ReturnType<typeof stepState>["newest"],
): ReplacementCut[] {
	const { entries, cuts, undone, chapters } = scope;
	const undoneCuts = cuts.filter((cut) => cut.kind === "replacement" && undone.has(cut.id)) as ReplacementCut[];
	const restored = new Set([...hiddenBy(entries, undoneCuts).values()].flat());
	const spans = chapterSpans(entries, chapters);
	return [...hiddenBy(entries, replacements)]
		.flatMap(([cut, own]) => {
			const back = own.filter((i) => !gone.has(i) && !restored.has(i));
			return spansOf(entries, back).map(({ from, to }): ReplacementCut => {
				const marked = back.filter((i) => i >= from && i <= to).map((i) => newest.get(i)?.timestamp ?? 0);
				const held = entries.slice(from, to + 1).some((entry) => entry.toolName === PI_CONTEXT_TOOLS.NOTEBOOK);
				const { notebook, ...rest } = cut;
				return {
					...rest,
					id: randomUUID(),
					trigger: "step-release",
					reopened: true,
					// Just after the reopening it answers, so that only a later one returns the originals.
					timestamp: Math.max(cut.timestamp, ...marked) + 1,
					fromEntryId: (entries[from] as LogEntry).id,
					toEntryId: (entries[to] as LogEntry).id,
					chapterIds: spans.filter((span) => span.from <= to && span.to >= from).map((span) => span.card.id),
					...(held && notebook && { notebook }),
				};
			});
		})
		.sort((a, b) => b.timestamp - a.timestamp);
}

/** Below the fallback limit, replacing steps has to save this share of the budget: each pass rewrites the cache. */
const MIN_STEP_SAVINGS = 0.1;
/** A release goes on to this share of the budget, so that the next one is far off. */
const RELEASE_TARGET = 0.75;

/**
 * Replacements of finished steps that a chapter covers, all in one pass. If the view then still reaches the fallback
 * limit for real, the oldest work not known to be finished follows, down to the release target. Each has to shrink
 * the view.
 */
function replaceSteps(view: View, tailFrom: number, timestamp: number): ReplacementCut[] {
	const { entries, chapters, marks, cuts, undone, config, cal, maxContext } = view;
	const limit = config.fallbackCutRatio * maxContext;
	const replacements = cuts.filter((cut) => cut.kind === "replacement") as ReplacementCut[];
	const left = new Set([...hiddenBy(entries, replacements).values()].flat());
	const { done, currentFrom, known, reopened } = stepState(entries, chapters, marks, left);
	const spans = chapterSpans(entries, chapters);
	const chapterOf = (i: number) => spans.find(({ from, to }) => i >= from && i <= to)?.card.id ?? "";
	// The user undid these, so they stay as long as anything else may give way.
	const restored = new Set(
		[
			...hiddenBy(
				entries,
				replacements.filter((cut) => undone.has(cut.id)),
			).values(),
		].flat(),
	);
	const shown = new Map(view.shown.map((entry) => [entry.id, entry]));
	const used = new Set([...view.inserts.values()].flatMap(({ cut }) => cut.chapterIds));
	// A run is only worth it if it shows more than the chapters it adds. Estimated: a projection per run is too slow.
	const toCut = ({ from, to }: Span, trigger: ReplacementCut["trigger"]): ReplacementCut[] => {
		const [first, last, snapshot] = [entries[from], entries[to], entries.at(-1)];
		if (!first || !last || !snapshot) return [];
		const range = entries.slice(from, to + 1);
		const chapterIds = spans.filter((span) => span.from <= to && span.to >= from).map((span) => span.card.id);
		let saved = 0;
		for (const entry of range.filter(isHideable)) {
			const now = shown.get(entry.id);
			if (now) saved += entryTokens(now, cal);
		}
		for (const { card } of spans)
			if (chapterIds.includes(card.id) && !used.has(card.id)) saved -= policy.estimateTokens(card.text.length, cal);
		if (saved <= 0) return [];
		for (const id of chapterIds) used.add(id);
		const held = range.some((entry) => entry.toolName === PI_CONTEXT_TOOLS.NOTEBOOK);
		return [
			{
				...(trigger === "step-release" && reopened.has(from) && { reopened: true as const }),
				version,
				timestamp,
				id: randomUUID(),
				kind: "replacement",
				trigger,
				fromEntryId: first.id,
				toEntryId: last.id,
				chapterIds,
				...(held && view.notebook.content.trim() && { notebook: view.notebook.content }),
				snapshotEntryId: snapshot.id,
				tokensBefore: view.tokens.total,
				tokensAfter: 0,
			},
		];
	};
	const laid = (list: readonly ReplacementCut[]) => project({ ...view, cuts: [...cuts, ...list] });
	const free = (i: number) => i >= view.start && i < tailFrom && !view.gone.has(i);
	const isCovered = covered(entries, chapters);
	const finished = (i: number) => free(i) && done.has(i) && isCovered(i) && !restored.has(i);
	let added = runs(entries, finished, chapterOf).flatMap((run) => toCut(run, "step-replace"));
	let next = added.length ? laid(added) : view;
	if (next.tokens.total >= view.tokens.total) [added, next] = [[], view];
	if (view.tokens.total < limit && view.tokens.total - next.tokens.total < MIN_STEP_SAVINGS * maxContext) return [];
	// A budget lowered to make a request fit must not give up open work: only real pressure does.
	const real = view.realPressure ?? view.tokens.total / maxContext;
	// Without any step nothing tells one span from another: the handoff of the whole prefix, which says more, takes over.
	if (next.tokens.total >= limit && real >= config.fallbackCutRatio && known) {
		const open = (i: number) => free(i) && i < currentFrom && !next.gone.has(i);
		const release = (reopenedOnes: boolean, target: number) => {
			const may = (i: number) => open(i) && reopened.has(i) === reopenedOnes;
			const releases = runs(entries, may, chapterOf).flatMap((run) => toCut(run, "step-release"));
			const all = releases.length ? laid([...added, ...releases]) : next;
			if (all.tokens.total >= next.tokens.total) return;
			// Each further run makes the view smaller, so halving finds the fewest, oldest first, that reach the target.
			let [low, high, reached] = [1, releases.length, all];
			while (low < high) {
				const middle = (low + high) >> 1;
				const tried = laid([...added, ...releases.slice(0, middle)]);
				if (tried.tokens.total <= target) [high, reached] = [middle, tried];
				else low = middle + 1;
			}
			[added, next] = [[...added, ...releases.slice(0, high)], reached];
		};
		release(false, Math.min(RELEASE_TARGET * maxContext, limit - 1));
		// Reopened steps leave last, and only as far as the limit needs.
		if (next.tokens.total >= limit) release(true, limit - 1);
	}
	return added.map((cut) => ({ ...cut, tokensAfter: next.tokens.total }));
}

/** What the view needs next: a cut to apply, a chapter to write, or nothing. */
export function nextStep(view: View, timestamp: number): { cuts?: CutRecord[]; chunk?: ChunkInput } {
	const {
		entries,
		shown,
		config,
		cal,
		maxContext,
		cacheCold,
		tokens: { total, system },
	} = view;
	const over = (ratio: number): boolean => maxContext > 0 && total >= ratio * maxContext;
	// A small budget protects a smaller tail, or no handoff could fit it.
	const fitted = fitToBudget(config, maxContext);
	const canPrune = over(config.warmPruneRatio) || (cacheCold && total >= config.coldPruneMinTokens);
	const planned = canPrune
		? planToolPrune({ ...view, config: fitted, entries: view.raw, alreadyPruned: view.pruned })
		: undefined;
	const plan = planned && planned.totalSavingsTokens > 0 ? planned : undefined;
	const canSwap = over(config.historianSwapRatio);
	const tailIndex = (settings: ContextConfig): number => {
		const id = shown[Math.min(findTailStart(shown, settings, cal), shown.length - 1)]?.id;
		return entries.findIndex((entry) => entry.id === id);
	};
	const from = (index: number) => new Set(entries.slice(index).map(({ id }) => id));
	const tailFrom = tailIndex(fitted);
	const chunk: ChunkInput = { ...view, protectedTailIds: from(tailFrom), flush: canSwap };
	// Only the handoff keeps the share a forced pass asks for. It replaces the configured tail, its turns and the
	// quarter cap, so that it says how much stays. Chapters and finished steps keep the normal tail.
	const { tailShare } = view;
	const protectedTailIds =
		tailShare === undefined
			? chunk.protectedTailIds
			: from(tailIndex({ ...fitted, tailTurns: 0, tailTokens: Math.floor(maxContext * tailShare) }));
	// An undone cut would otherwise come back with the next request. It stops cuts only: chapters are still prepared.
	const isHeld = view.cuts.some((cut) => view.undone.has(cut.id) && total < cut.tokensBefore * 1.1);
	if (isHeld && !over(config.fallbackCutRatio)) return over(config.historianStartRatio) ? { chunk } : {};
	const handoff = (trigger: HandoffCut["trigger"]): HandoffCut | undefined => {
		const fileLists = collectFileActivity(entries, view.cwd);
		const carried = { notebook: view.notebook.content, fileLists, tokensBefore: total, overheadTokens: system };
		return buildHandoffCut({
			...chunk,
			...carried,
			protectedTailIds,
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
	// Negative: a prune that frees nothing must not stand in front of a handoff, whatever minimum is configured.
	const prunableSavings = plan?.totalSavingsTokens ?? -1;
	const gate = { visibleTokens: total, prunableSavings, maxContext, cacheCold, config };
	const { action } = policy.decideAction({ ...gate, historianReady: false });
	const prune = { id: randomUUID(), timestamp, snapshotEntryId: entries.at(-1)?.id ?? "", tokensBefore: total };
	const isPrune = action === "cold-prune" || action === "warm-prune";
	// A forced pass takes any saving before it gives up whole entries, whether or not it pays for the cache rewrite.
	if (plan && (isPrune || (tailShare !== undefined && over(config.fallbackCutRatio))))
		return { cuts: [buildPruneCut({ ...prune, trigger: isPrune ? action : "warm-prune", plan })] };
	const steps = !view.noStepCuts && over(config.historianSwapRatio);
	const replaced = steps ? replaceSteps(view, tailFrom, timestamp) : [];
	const left = replaced.at(-1)?.tokensAfter ?? total;
	const enough = replaced.length > 0 && left < config.fallbackCutRatio * maxContext;
	// The handoff of the whole prefix is the last resort: it also takes the steps that are still open.
	if (enough || action !== "fallback-cut")
		return replaced.length ? { cuts: replaced } : action === "prepare-historian" ? { chunk } : {};
	const swap = handoff("swap-handoff");
	if (swap && isAdequate(swap)) return { cuts: [swap] };
	const fallback = handoff("fallback-cut");
	if (fallback && after(fallback) < left) return { cuts: [fallback] };
	return replaced.length ? { cuts: replaced } : {};
}

export function advance(scope: ReturnType<typeof loadScope>, now: number) {
	let view = project(scope);
	const size = { tokensBefore: view.tokens.total, tokensAfter: view.tokens.total };
	const added: CutRecord[] = view.pins.map((pin) => ({ ...pin, ...size }));
	if (added.length) view = project({ ...scope, cuts: [...scope.cuts, ...added] });
	for (let pass = 0; pass < 8; pass++) {
		const { cuts, chunk } = nextStep(view, now);
		if (!cuts) return { view, added, chunk };
		const next = project({ ...scope, cuts: [...view.cuts, ...cuts] });
		if (next.tokens.total >= view.tokens.total) break;
		const after = next.tokens.total;
		added.push(...cuts.map((cut, i) => (i === cuts.length - 1 ? { ...cut, tokensAfter: after } : cut)));
		view = next;
	}
	return { view, added };
}
export function render(messages: readonly Message[], { order, raw, shown, handoff, inserts, placed }: View): Message[] {
	const output: Message[] = [];
	const lists = new Map(placed);
	const list = (before: number) => {
		const record = lists.get(before);
		lists.delete(before);
		if (record) output.push({ role: "user", timestamp: record.timestamp, content: renderRules(record.rules) });
	};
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
		const replacement = id === null ? undefined : inserts.get(id);
		if (replacement) output.push({ role: "user", timestamp: replacement.cut.timestamp, content: replacement.text });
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
		list(Number.parseInt(id, 10));
		if (message.role !== "toolResult" || !entry.changed) {
			output.push(message);
			return;
		}
		const images = entry.imageCount ? message.content.filter((b) => b.type === "image") : [];
		output.push({ ...message, content: [{ type: "text", text: entry.text }, ...images] });
	});
	list(Number.POSITIVE_INFINITY);
	return output;
}
