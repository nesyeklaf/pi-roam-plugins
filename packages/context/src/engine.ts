import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type {
	Api,
	AssistantMessage,
	ContextView,
	Conversation,
	ConversationId,
	HookApi,
	Message,
	Model,
	Models,
	TaskId,
	Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { InboxDoc, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type RuleChange, type Rules, type Status, Stop, type StopReason, type Warning } from "../own.ts";
import {
	assess,
	type Counter,
	measure,
	type OutputOptions,
	pendingSystem,
	requiredOutput,
	sendLimit,
	summaryRequestBound,
} from "./budget.ts";
import { BackgroundHistorian, type ChunkInput, modelFamily, selectNextChapterChunk } from "./historian.ts";
import { append, artifacts, bind, contextWithNotebook } from "./log.ts";
import { setFormerIds } from "./names.ts";
import type { ContextConfigInput } from "./policy.ts";
import * as policy from "./policy.ts";
import { commitAt, emptyLog, loadLog, saveLog, sentChapters, withEvent, withUsed } from "./record.ts";
import {
	cite,
	emptyRules,
	modelRule,
	type RuleOutcome,
	type RuleRequest,
	type RuleState,
	renderRules,
	rulesRecord,
	ruleTokens,
	type UserChange,
	userMessages,
	userRule,
} from "./rules.ts";
import { stopTask } from "./stop.ts";
import { applyNotebookAction } from "./tools.ts";
import {
	type ChapterCard,
	type ContextConfig,
	type CutRecord,
	type LogEntry,
	type StepMarkRecord,
	type TokenCalibration,
	PI_CONTEXT_SCHEMA_VERSION as version,
} from "./types.ts";
import { advance, loadScope, project, render, type View } from "./view.ts";

type ModelInfo = Pick<Model<Api>, "id" | "provider" | "contextWindow">;
/** The tail a forced pass keeps, longest first, as shares of its lowered budget. */
const TAIL_SHARES = [0.7, 0.55, 0.4, 0.3, 0.2, 0.1];
/**
 * The passes, in order: each tail share, then a few of them again with the lowered budget lowered further. The text of a
 * handoff is sized by that budget, and beside large instructions it can be what does not fit. Passes that only prune do
 * not differ by tail, so the lowered budgets try long tails too.
 */
const FORCED_PASSES = [
	...TAIL_SHARES.map((tailShare) => ({ tailShare, scale: 1 })),
	...[0.5, 0.25].flatMap((scale) => [0.7, 0.4, 0.1].map((tailShare) => ({ tailShare, scale }))),
];
/** What the hook API carries beyond its v1 type: it is the task runtime. */
type Runtime = HookApi & { readonly settings?: { readonly stream?: OutputOptions } };
const keyOf = (m: ModelInfo) => `${m.provider}/${m.id}`;
/** Only a missing file means defaults: a broken one may have turned the paid historian off. */
function settings(): { config: ContextConfig; warning: "" | "config-invalid" } {
	try {
		const text = readFileSync(join(homedir(), ".pi", "agent", "pi-context.json"), "utf8").replace(/^\uFEFF/, "");
		const input = JSON.parse(text) as ContextConfigInput | null;
		setFormerIds((input as { formerPluginIds?: unknown } | null)?.formerPluginIds);
		const config = policy.resolveConfig(input);
		// The policy turns the historian off for settings it cannot follow; only the file says whether that was asked for.
		if (input === null || (!config.historian.enabled && input.historian?.enabled !== false))
			throw new Error("not the expected shape");
		return { config, warning: "" };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { config: policy.resolveConfig(), warning: "" };
		console.warn(
			"Pi Context: pi-context.json is unreadable or invalid: the historian is off until you fix it and reload.",
		);
		return { config: policy.resolveConfig({ historian: { enabled: false } }), warning: "config-invalid" };
	}
}
class State {
	historian = new BackgroundHistorian();
	calibrated = new Map<string, TokenCalibration>();
	/** Tokens per byte the provider last reported, by model. */
	density = new Map<string, number>();
	stopped?: StopReason | undefined;
	request?: {
		key: string;
		chars: number;
		images: number;
		task: number;
		head: number | undefined;
		/** Chapter cards the request holds. */
		chapters: readonly string[];
		/** UTF-8 size of the request, for the density the provider's count shows. */
		bytes?: number;
	};
	conv?: Conversation;
	log = emptyLog();
	loaded?: Promise<void> | undefined;
	saving = false;
	/** Moves with every abort, so that an older job neither calls a model nor saves. */
	epoch = 0;
	lastRequestAt?: number;
	lastModelKey?: string;
	model?: ModelInfo;
	head?: number;
	warning: "" | Warning = "";
	// Serialize notebook writes and undo with projection commits, not with inference.
	pending = Promise.resolve();
	serialize<T>(fn: () => Promise<T>) {
		const result = this.pending.then(fn);
		this.pending = result.then(
			() => {},
			() => {},
		);
		return result;
	}
	stop() {
		this.epoch++;
		this.historian.abort();
	}
}
export interface StepRequest {
	readonly title: string;
	readonly state: "completed" | "open";
	readonly from?: string | undefined;
	readonly to?: string | undefined;
	readonly correction?: string | undefined;
}
const TITLE = 120;
/** A title as a mark stores it: a long one is shortened, the same way each time, so that it matches again. */
export function stepTitle(title: string): string {
	const chars = [...title.trim()];
	return chars.length > TITLE ? `${chars.slice(0, TITLE - 1).join("")}…` : chars.join("");
}
const key = (name: string | undefined) => name?.trim().toLowerCase();
/**
 * The title of a step that was reopened, or announced before its work, and not completed since: the work that follows
 * such a report may be its own.
 */
function awaited(
	entries: readonly LogEntry[],
	marks: readonly StepMarkRecord[],
	reported: readonly { title: string; state: StepMarkRecord["state"] }[],
	title: string,
) {
	const at = (id: string) => entries.findIndex((entry) => entry.id === id);
	// The messages that only carried a report are no work of the step that follows them.
	const reports = new Set(marks.map((mark) => at(mark.toEntryId) + (mark.state === "completed" ? 1 : 0)));
	const waiting = new Map<string | undefined, string | undefined>();
	const states = new Map<string | undefined, string>(reported.map((step) => [key(step.title), step.state]));
	for (const mark of marks) {
		const name = key(mark.title);
		const [from, to] = [at(mark.fromEntryId), at(mark.toEntryId)];
		const worked = entries.slice(from, to).some((entry, i) => entry.toolCalls?.length && !reports.has(from + i));
		if (mark.state === "open" && (states.get(name) === "completed" || waiting.has(name) || !worked))
			waiting.set(name, mark.title);
		else waiting.delete(name);
		states.set(name, mark.state);
	}
	waiting.delete(key(title));
	return [...waiting.values()][0];
}
/**
 * The entries a step mark covers, or why a completion records none. Without IDs: a finished step that is reopened
 * as it was, else the work since the latest user message, or for a completion since the open mark of the same title.
 * Never before the end of a report of another step, so an inferred range closes none and takes none of its work. Where
 * it could reach other work, it takes less, which keeps originals. An open mark starts no earlier than the current
 * investigation would without it: a wider one could leave nothing to release and force a handoff.
 */
export function stepRange(
	entries: readonly LogEntry[],
	marks: readonly StepMarkRecord[],
	chapters: readonly ChapterCard[],
	{ title, state, from, to }: StepRequest,
) {
	const at = (id: string) => entries.findIndex((entry) => entry.id === id);
	const range = (a: number, b: number) => {
		const [first, last] = [entries[a], entries[b]];
		if (!first || !last || a > b)
			throw new Error("from and to must be entry IDs of this conversation, in order; history_search returns them.");
		return { fromEntryId: first.id, toEntryId: last.id };
	};
	if (from !== undefined || to !== undefined) return range(at(from ?? to!), at(to ?? from!));
	// The message that holds this call is not part of the step.
	const calling = entries.findLastIndex((entry) => entry.toolCalls?.length);
	const end = Math.max(0, (calling < 0 ? entries.length : calling) - 1);
	const titled = (step: { title?: string }) => key(step.title) === key(title);
	const mark = marks.findLastIndex(titled);
	const reported = chapters.flatMap((card) => card.steps ?? []);
	const earlier = marks[mark] ?? reported.findLast(titled);
	const [a, b] = earlier ? [at(earlier.fromEntryId), at(earlier.toEntryId)] : [-1, -1];
	const known = a >= 0 && b >= 0;
	if (state === "open" && earlier?.state === "completed" && known) return range(a, b);
	// Completing an open step takes it from its start, while no other step was reported since.
	const extended = state === "completed" && earlier?.state === "open" && known && marks.slice(mark + 1).every(titled);
	const waiting = state === "completed" && !extended ? awaited(entries, marks, reported, title) : undefined;
	if (waiting !== undefined) return `step "${waiting}" is still open; complete it first, or give from and to`;
	const asked = entries.slice(0, end + 1).findLastIndex((entry) => entry.kind === "user");
	let start = asked < 0 ? end : asked;
	if (extended) {
		const before = new Map(marks.slice(0, Math.max(0, mark)).map((other) => [key(other.title), other.state]));
		before.delete(key(title));
		// If another step was open when this one was reported, the work up to then may be that one's.
		start = [...before.values()].includes("open") ? b + 1 : a;
	}
	const others = [...marks, ...reported].filter((step) => !titled(step));
	start = Math.max(start, 1 + Math.max(-1, ...others.map((step) => at(step.toEntryId))));
	// The message that reports an open step is part of it: it can hold work of the step, as a code mode script does.
	const announced = calling < 0 ? end : calling;
	if (state === "open") return range(Math.min(start, announced), announced);
	return start <= end ? range(start, end) : "another step was reported since its work; give from and to";
}
export class Engine {
	readonly settings = settings();
	#config = this.settings.config;
	/** The worker puts the model order stored in the Pi Context settings over the file's. */
	stored = (config: ContextConfig): ContextConfig => config;
	get config() {
		return this.stored(this.#config);
	}
	set config(config: ContextConfig) {
		this.#config = config;
	}
	readonly states = new Map<ConversationId, State>();
	readonly open: () => OpenHarness | undefined;
	closed = false;
	/** A trustworthy token count, where one exists. The hosts offer none offline; tests inject one. */
	counter?: Counter;
	constructor(open: () => OpenHarness | undefined) {
		this.open = open;
	}
	close() {
		this.closed = true;
		for (const state of this.states.values()) state.stop();
		this.states.clear();
	}
	state(id: ConversationId) {
		let state = this.states.get(id);
		if (!state) {
			state = new State();
			this.states.set(id, state);
		}
		return state;
	}
	async conversation(id: ConversationId, ctx: Context) {
		const conv = await this.open()?.durable.conversation(id, ctx);
		if (!conv || this.closed) throw new Error("Conversation not available");
		return conv;
	}
	/** Reads the persisted budget once, before the first run can start. */
	restore(state: State, conv: Conversation, ctx: Context) {
		state.loaded ??= loadLog(conv, ctx).then(
			(saved) => {
				if (!saved) return;
				state.log = saved.log;
				state.historian.restore(saved.budget);
			},
			(error: unknown) => {
				state.loaded = undefined;
				throw error;
			},
		);
		return state.loaded;
	}
	/** Best effort. Changes that arrive before the write starts share it. */
	save(state: State, conv: Conversation) {
		if (state.saving) return;
		state.saving = true;
		void state
			.serialize(async () => {
				state.saving = false;
				if (!this.closed) await saveLog(conv, state.log, state.historian.budget, BACKGROUND_CONTEXT);
			})
			.catch(() => {
				state.warning = "diagnostics-unsaved";
			});
	}
	/** The request as the cuts would leave it, and whether it may be sent. Changes nothing. */
	build(
		context: ContextView,
		messages: readonly Message[],
		model: Model<Api>,
		options: {
			state: State;
			required: number;
			now: number;
			cacheCold: boolean;
			cwd?: string | undefined;
			config?: ContextConfig;
		},
	) {
		const { state, required, now, cacheCold, cwd, config = this.config } = options;
		const key = keyOf(model);
		const limit = sendLimit(config, modelFamily(model), model.contextWindow, required);
		const cal = state.calibrated.get(key);
		const scope = loadScope(context, messages, model, config, cacheCold, cal, cwd);
		const check = (output: readonly Message[]) =>
			assess({
				messages: output,
				limit,
				model,
				view: context,
				counter: this.counter,
				density: state.density.get(key),
				render: (then) =>
					render(then.messages, project(loadScope(then, then.messages, model, config, false, cal, cwd))),
			});
		const settle = (view: View, added: CutRecord[], chunk?: ChunkInput) => {
			const output = render(messages, view);
			return { view, added, chunk, output, check: check(output), limit };
		};
		const unforced = advance(scope, now);
		const first = settle(unforced.view, unforced.added, unforced.chunk);
		if (first.check.fits) return first;
		// Real pressure, for reductions that wait for it: a forced budget is small because the request could not be
		// verified, not because it is full. A provider count or a tokenizer says it is, the bound does not.
		const trusted = first.check.source === "counter" || first.check.source === "provider-usage";
		const realPressure = Math.max(first.view.tokens.total, trusted ? first.check.tokens : 0) / scope.maxContext;
		// Too large although the estimate may be low: reduce again for a budget smaller by the same factor, which,
		// unlike a changed density per character, also counts images. The longest tail that passes wins.
		const factor = Math.min(1, first.view.tokens.total / first.check.tokens);
		const maxContext = Math.floor(Math.min(scope.maxContext, limit) * factor);
		for (const [pass, { tailShare, scale }] of FORCED_PASSES.entries()) {
			const budget = Math.floor(maxContext * scale);
			const input = { ...scope, maxContext: budget, realPressure, tailShare, noStepCuts: pass > 0 };
			const forced = advance(input, now);
			// No more than it takes: the cuts in the order they were planned, so a prune before any handoff.
			for (let n = 1; n < forced.added.length; n++) {
				const added = forced.added.slice(0, n);
				const fewer = settle(project({ ...input, cuts: [...scope.cuts, ...added] }), added, forced.chunk);
				if (fewer.check.fits) return fewer;
			}
			const all = settle(forced.view, forced.added, forced.chunk);
			if (all.check.fits) return all;
		}
		return first;
	}
	/**
	 * `beforeRequest`. Returns only a checked request. Every other path evaluates once more and then ends the generation:
	 * returning nothing or throwing would let the host send the original messages.
	 */
	async prepare(messages: readonly Message[], api: HookApi, ctx: Context) {
		const state = this.state(api.conversationId);
		state.request = undefined;
		let reason: StopReason | undefined;
		let config: ContextConfig | undefined;
		for (let attempt = 0; attempt < 2; attempt++) {
			let failure: StopReason = "unverifiable";
			try {
				config ??= this.config;
				const result = await this.evaluate(state, messages, config, api, ctx);
				if (typeof result !== "string") {
					state.stopped = undefined;
					return result;
				}
				failure = result;
			} catch (error) {
				if (ctx.abortSignal?.aborted) throw error;
				console.warn("Pi Context: could not check the request:", (error as Error).message);
			}
			// A changed history explains the binding failure the second pass then runs into.
			if (reason !== "history-changed") reason = failure;
		}
		await this.record(state, api.conversationId, reason!, ctx);
		return stopTask(this.open()?.durable, api.taskId, ctx);
	}
	async evaluate(
		state: State,
		messages: readonly Message[],
		config: ContextConfig,
		api: HookApi,
		ctx: Context,
	): Promise<{ messages: Message[] } | StopReason> {
		const conv = await this.conversation(api.conversationId, ctx);
		const agent = await api.agent(ctx);
		// The generation sends to the model it pinned when it prepared, whatever the agent says by now.
		const pinned = (await this.open()?.durable.getTask(api.taskId, ctx))?.state as
			| {
					checkpoint?: {
						model?: { provider: string; modelId: string };
						thinkingLevel?: string;
						streamOptions?: OutputOptions;
					};
			  }
			| undefined;
		const request = pinned?.checkpoint;
		const ref = request?.model ?? agent.model;
		const models = api.models;
		const model = ref && models.getModel(ref.provider, ref.modelId);
		if (!model) return "unverifiable";
		const key = keyOf(model);
		const family = modelFamily(model);
		return state.serialize(async () => {
			// Without the saved budget no historian run may start; the request itself goes on.
			const restored = await this.restore(state, conv, ctx).then(
				() => true,
				() => false,
			);
			const context = await contextWithNotebook(conv, ctx);
			const head = context.head?.id;
			if (state.head !== head || (state.model && keyOf(state.model) !== key)) {
				state.stop();
				state.lastRequestAt = undefined;
			}
			state.head = head;
			state.model = { id: model.id, provider: model.provider, contextWindow: model.contextWindow };
			const now = api.now();
			const cacheCold = policy.isCacheCold({
				now,
				lastRequestAt: state.lastRequestAt,
				lastModelKey: state.lastModelKey,
				currentModelKey: key,
				cacheTtlMs: policy.resolveCacheTtlMs(config, family),
			});
			const required = requiredOutput(
				request?.streamOptions ?? (api as Runtime).settings?.stream,
				request?.thinkingLevel ?? agent.thinkingLevel,
			);
			const { view, chunk, added, output, check, limit } = this.build(context, messages, model, {
				state,
				required,
				now,
				cacheCold,
				cwd: agent.cwd,
				config,
			});
			if (!check.fits) {
				// What no reduction touches: instructions, tools and standing rules. Then shortening cannot help.
				const fixed: Message[] = messages.filter((m) => m.role === "system");
				const rules = view.rules?.rules;
				if (rules?.length) fixed.push({ role: "user", timestamp: now, content: renderRules(rules) });
				const density = state.density.get(key);
				const alone = assess({ messages: fixed, limit, model, counter: this.counter, density });
				return alone.fits ? "too-large" : "prompt-too-large";
			}
			const write = async (tx: Tx) => {
				for (const cut of added) await append(tx, conv.id, cut.kind === "replacement" ? "replacement" : "cut", cut);
			};
			// Also without cuts: a reset or compaction since the read leaves the checked messages behind.
			if (!(await commitAt(conv, head, write, ctx))) return "history-changed";
			const images = policy.estimateMessageTokens(
				"",
				view.cal,
				view.shown.reduce((n, e) => n + (e.imageCount ?? 0), 0),
			);
			state.request = {
				key,
				task: api.taskId,
				images,
				chars: (view.tokens.total - images) / view.cal.tokensPerChar,
				head,
				chapters: sentChapters(view, output),
				bytes: measure(output).bytes,
			};
			state.conv = conv;
			try {
				if (chunk && restored && !this.closed) this.schedule(state, conv, models, model, chunk);
			} catch {
				state.warning = "historian-unavailable";
			}
			return { messages: output };
		});
	}
	/** Best effort: the reason shows in the transcript, and in the Inspector also when saving it fails. */
	async record(state: State, id: ConversationId, reason: StopReason, ctx: Context) {
		state.stopped = reason;
		try {
			const conv = await this.conversation(id, ctx);
			const data = { version, timestamp: Date.now(), reason };
			await conv.commit((tx) => tx.appendEntry(conv.id, { kind: Stop.kind, data }), ctx);
		} catch (error) {
			console.warn(`Pi Context: could not save why the request ended (${reason}):`, (error as Error).message);
		}
	}
	/**
	 * `beforeCompact`. The host does not come back after a decline, so this decides on the same check as the request
	 * itself. A failure here must decline, not throw: a throwing hook lets the summary run.
	 */
	async beforeCompact(
		compaction: { reason: string; messages: readonly Message[]; instructions?: string | undefined },
		api: HookApi,
		ctx: Context,
	): Promise<{ kind: "decline" } | undefined> {
		if (compaction.reason === "manual") return undefined;
		const state = this.state(api.conversationId);
		try {
			const config = this.config;
			const conv = await this.conversation(api.conversationId, ctx);
			const agent = await api.agent(ctx);
			const model = agent.model && api.models.getModel(agent.model.provider, agent.model.modelId);
			if (!model) return { kind: "decline" };
			const live = await api.snapshot(LiveDoc, api.conversationId, ctx);
			const blocking = live?.compactions?.find((c) => c.taskId === api.taskId)?.blocking === true;
			await this.restore(state, conv, ctx).catch(() => {});
			const context = await state.serialize(() => contextWithNotebook(conv, ctx));
			// A blocking compaction runs before the generation appends the system update it planned.
			const pending = blocking ? await pendingSystem(context, agent, api, ctx) : [];
			const messages = [...context.messages, ...pending];
			const required = requiredOutput((api as Runtime).settings?.stream, agent.thinkingLevel);
			const projected = this.build(context, messages, model, {
				state,
				required,
				now: api.now(),
				cacheCold: false,
				cwd: agent.cwd,
				config,
			});
			const overflow = compaction.reason === "overflow";
			// The provider already refused an overflowing request, so what the check says about it does not count.
			if (!overflow && projected.check.fits) return { kind: "decline" };
			// Neither build tells a hook its summary output cap, so the model's limit is the allowance.
			const allowance = model.maxTokens;
			const summarized = new Set(compaction.messages.map((m) => JSON.stringify(m)));
			const kept = projected.output.filter((m) => m.role === "system" || !summarized.has(JSON.stringify(m)));
			const result = assess({
				messages: kept,
				limit: projected.limit,
				model,
				counter: this.counter,
				density: state.density.get(keyOf(model)),
			});
			const safe =
				allowance > 0 &&
				summaryRequestBound(compaction.messages, compaction.instructions) + allowance <= model.contextWindow &&
				// The summary itself is new input; the next request is checked again once it exists.
				result.tokens + Math.min(allowance, config.reserveTokens) <= projected.limit;
			if (!safe) {
				// After a threshold decline the request check runs and reports. After an overflow the host just ends.
				if (overflow) await this.record(state, api.conversationId, "overflow", ctx);
				return { kind: "decline" };
			}
			if (blocking) this.watch(state, conv, api.taskId);
			return undefined;
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			console.warn("Pi Context: could not check the compaction:", (error as Error).message);
			return { kind: "decline" };
		}
	}
	/** A failed blocking summary ends the run in the host, without another hook. Say what to do next. */
	watch(state: State, conv: Conversation, taskId: TaskId) {
		void this.open()
			?.durable.waitForTask(taskId, BACKGROUND_CONTEXT)
			.then(({ state: { outcome } }) => {
				if (outcome.status === "completed" || outcome.status === "aborted") return;
				return this.record(state, conv.id, "summary-failed", BACKGROUND_CONTEXT);
			})
			.catch(() => {});
	}
	response(message: AssistantMessage, api: HookApi) {
		const state = this.states.get(api.conversationId);
		const req = state?.request;
		if (!state || !req || req.task !== api.taskId) return;
		state.request = undefined;
		if (["stop", "length", "toolUse"].includes(message.stopReason) && state.head === req.head) {
			const log = withUsed(state.log, req.chapters);
			if (log !== state.log && state.conv) {
				state.log = log;
				this.save(state, state.conv);
			}
		}
		const { input = 0, cacheRead = 0, cacheWrite = 0 } = message.usage ?? {};
		const counted = input + cacheRead + cacheWrite;
		if (counted > 0 && req.bytes) state.density.set(req.key, counted / req.bytes);
		const tokens = counted - req.images;
		if (tokens <= 0) return;
		const cal = state.calibrated.get(req.key) ?? policy.createCalibration();
		state.calibrated.set(req.key, policy.updateCalibration(cal, tokens, req.chars));
		state.lastModelKey = req.key;
		state.lastRequestAt = api.now();
	}
	schedule(state: State, conv: Conversation, models: Models, model: Model<Api>, chunk: ChunkInput) {
		// Do not retain the hook API past the request. Recheck the live conversation before calling and saving.
		const { head, epoch } = state;
		const ctx = BACKGROUND_CONTEXT;
		const valid = () =>
			!this.closed &&
			state.epoch === epoch &&
			state.head === head &&
			state.model &&
			keyOf(state.model) === keyOf(model);
		/** The live context, or undefined once the branch or the model moved on. */
		const current = async () => {
			if (!valid()) return undefined;
			const view = await conv.context(ctx);
			const ref = (await conv.agent(ctx)).model;
			const same = view.head?.id === head && ref?.provider === model.provider && ref.modelId === model.id;
			return valid() && same ? view : undefined;
		};
		const run = (input: ChunkInput) => {
			if (!valid() || state.historian.inFlight || !input.config.historian.enabled) return;
			const next = selectNextChapterChunk(input)?.fromEntryId;
			if (next && next !== state.log.candidate) {
				state.log = { ...state.log, candidate: next, candidates: state.log.candidates + 1 };
				this.save(state, conv);
			}
			let chapters = input.chapters;
			state.historian.startIfIdle({
				...input,
				sessionModel: model,
				availableModels: models.getModels(model.provider),
				streamSimple: (...args) => models.streamSimple(...args),
				// Awaited before each call: the reservation is durable, or there is no call.
				onBudget: () =>
					state.serialize(async () => {
						if (!valid()) return;
						// A backlog must not go on with a model list the person has changed since.
						const changed = !isDeepStrictEqual(this.config.historian, input.config.historian);
						if (changed || !(await current())) return state.stop();
						await saveLog(conv, state.log, state.historian.budget, ctx);
					}),
				onEvent: (event) => {
					state.log = withEvent(state.log, event);
					if (event.type !== "start" && event.type !== "response") this.save(state, conv);
				},
				onError: () => {
					state.warning = "historian-unavailable";
				},
				onChapter: (card) =>
					state.serialize(async () => {
						const view = await current();
						if (!view) return false;
						const records = artifacts(view.entries, head);
						if (records.chapters.some((c) => c.fromEntryId === card.fromEntryId)) return false;
						if (!(await commitAt(conv, head, (tx) => append(tx, conv.id, "chapter", card), ctx))) return false;
						chapters = [...records.chapters, card];
						state.warning = "";
						return true;
					}),
				onSaved: () => run({ ...input, chapters }),
			});
		};
		run(chunk);
	}
	async report(conv: Conversation, ctx: Context): Promise<Status> {
		const state = this.state(conv.id);
		await this.restore(state, conv, ctx);
		const c = await contextWithNotebook(conv, ctx);
		const agent = await conv.agent(ctx);
		const model = state.model ?? {
			provider: agent.model?.provider ?? "",
			id: agent.model?.modelId ?? "",
			contextWindow: 0,
		};
		const view = project(
			loadScope(c, c.messages, model, this.config, true, state.calibrated.get(keyOf(model)), agent.cwd),
		);
		const visible = new Set(view.raw.map((e) => e.id));
		for (const p of view.pruned) visible.delete(p.entryId);
		const hidden = view.entries.filter((e) => !visible.has(e.id));
		// A chapter that a handoff or replacement names, but whose text neither holds, is only listed in its index.
		const replaced = [...view.inserts.values()];
		const summaries = [view.handoff?.handoffText ?? "", ...replaced.map((insert) => insert.text)];
		const named = new Set(
			[view.handoff, ...replaced.map((insert) => insert.cut)].flatMap((cut) => cut?.chapterIds ?? []),
		);
		const archived = view.chapters
			.filter((card) => named.has(card.id) && !summaries.some((text) => text.includes(card.text)))
			.map((card) => ({ id: card.id, from: card.fromEntryId, to: card.toEntryId }));
		return {
			archived,
			stop: state.stopped,
			model: model.id,
			max: view.maxContext,
			tokens: view.tokens,
			ratio: view.cal.tokensPerChar,
			samples: view.cal.samples,
			chapters: view.chapters.length,
			bytes: view.notebook.bytes,
			hidden: hidden.length,
			ids: hidden
				.slice(-50)
				.reverse()
				.map((e) => e.id),
			cuts: view.cuts
				// A replacement that hides nothing any more, its step reopened, no longer applies to the request.
				.filter((c) => c.kind !== "replacement" || view.undone.has(c.id) || view.hiding.has(c.id))
				.map((c) => ({
					id: c.id,
					before: c.tokensBefore,
					after: c.tokensAfter,
					trigger: c.trigger,
					undone: view.undone.has(c.id),
					...(c.kind === "replacement" && { from: c.fromEntryId, to: c.toEntryId, reopened: c.reopened }),
				})),
			running: !!state.historian.inFlight,
			warning: this.settings.warning || state.warning,
			historian: {
				events: state.log.events,
				since: state.log.since,
				off:
					this.#config.historian.enabled && !this.config.historian.enabled
						? ("stored-models" as const)
						: undefined,
				budget: state.historian.status,
				candidates: state.log.candidates,
				used: state.log.used,
			},
		};
	}
	/** The current rules, as the pane lists them. */
	async rules(conv: Conversation, ctx: Context): Promise<Rules> {
		const view = await contextWithNotebook(conv, ctx);
		return this.listed(artifacts(view.entries, view.head?.id).rules ?? emptyRules);
	}
	listed({ rules }: RuleState): Rules {
		return {
			rules: [...rules],
			used: ruleTokens(rules),
			limit: this.config.rulesMaxTokens,
		};
	}
	/** One change at a time, saved only on the branch it was made from. */
	changeRules<T extends { state?: RuleState }>(
		conv: Conversation,
		ctx: Context,
		change: (current: RuleState) => T | Promise<T>,
	) {
		return this.state(conv.id).serialize(async () => {
			const view = await contextWithNotebook(conv, ctx);
			const current = artifacts(view.entries, view.head?.id).rules ?? emptyRules;
			const outcome = await change(current);
			const { state } = outcome;
			if (
				state &&
				!(await commitAt(conv, view.head?.id, (tx) => append(tx, conv.id, "rules", rulesRecord(state)), ctx))
			)
				throw new Error("The conversation was reset or compacted meanwhile. Repeat the change.");
			return { ...outcome, rules: state ?? current };
		});
	}
	durable() {
		const durable = this.open()?.durable;
		if (!durable) throw new Error("harness not available");
		return durable;
	}
	/** The model's change through its tool. */
	async modelRules(conv: Conversation, request: RuleRequest, ctx: Context) {
		const outcome = await this.changeRules<RuleOutcome>(conv, ctx, async (current) => {
			// A withdrawn input has no entry and so blocks nothing.
			const queued = new Set<number>();
			for (const id of current.paneQueued ?? []) {
				const record = await (await this.durable().submission(id, ctx))?.status(ctx);
				if (record?.entry !== undefined) queued.add(record.entry);
			}
			const users = await userMessages(conv, ctx);
			return modelRule(current, request, users, this.config.rulesMaxTokens, queued);
		});
		if (outcome.full) await this.record(this.state(conv.id), conv.id, "rules-full", ctx);
		return outcome.text;
	}
	/** A person's change in the pane. */
	async userRules(conv: Conversation, change: UserChange, ctx: Context): Promise<RuleChange> {
		const { rules, rejected } = await this.changeRules(conv, ctx, async (current) => {
			// The queue before the newest entry: an input placed between the two reads is then counted twice, not lost.
			const inbox = await this.durable().snapshot(InboxDoc, conv.id, ctx);
			const paneQueued = inbox?.items.flatMap((item) => (item.mode === "write" ? [] : [item.id]));
			const latest = (await conv.entries({}, 1, undefined, ctx)).items[0]?.id ?? 0;
			const { state, rejected } = userRule(current, change, latest, this.config.rulesMaxTokens);
			return { rejected, ...(state && { state: { ...state, paneQueued } }) };
		});
		return { ...this.listed(rules), rejected };
	}
	/** The model reports a work step as completed or open, which decides what a later reduction may replace. */
	async step(conv: Conversation, request: StepRequest, ctx: Context) {
		const title = stepTitle(request.title);
		return this.state(conv.id).serialize(async () => {
			const view = await contextWithNotebook(conv, ctx);
			const { marks, chapters } = artifacts(view.entries, view.head?.id);
			const { correction, state: status } = request;
			if (correction !== undefined && !cite(correction, await userMessages(conv, ctx)))
				throw new Error("correction must quote a user message exactly or give its entry ID.");
			const range = stepRange(bind(view, view.messages).entries, marks, chapters, { ...request, title });
			if (typeof range === "string") return `Nothing recorded for step "${title}": ${range}.`;
			const mark: StepMarkRecord = {
				version,
				timestamp: Date.now(),
				...range,
				state: status,
				source: correction === undefined ? "model" : "user",
				title,
			};
			if (!(await commitAt(conv, view.head?.id, (tx) => append(tx, conv.id, "step", mark), ctx)))
				throw new Error("The conversation was reset or compacted meanwhile. Repeat the step call.");
			return `Step "${title}" is ${status}: entries ${range.fromEntryId} to ${range.toEntryId}.`;
		});
	}
	async undo(conv: Conversation, id: string, ctx: Context) {
		return this.state(conv.id).serialize(async () => {
			const c = await conv.context(ctx);
			const { cuts, undone } = artifacts(c.entries, c.head?.id);
			if (!undone.has(id) && cuts.some((c) => c.id === id))
				await commitAt(
					conv,
					c.head?.id,
					(tx) => append(tx, conv.id, "undo", { version, timestamp: Date.now(), undoneCutId: id }),
					ctx,
				);
			return this.report(conv, ctx);
		});
	}
	async notebook(conv: Conversation, params: Parameters<typeof applyNotebookAction>[1], ctx: Context) {
		return this.state(conv.id).serialize(async () => {
			const c = await contextWithNotebook(conv, ctx);
			const current = artifacts(c.entries, c.head?.id).notebook;
			const { ok, text, record } = applyNotebookAction(current, params, this.config.notebookMaxBytes);
			if (!ok) throw new Error(text);
			// Never carry old content past a reset that landed after the read.
			if (record && !(await commitAt(conv, c.head?.id, (tx) => append(tx, conv.id, "notebook", record), ctx)))
				throw new Error("The conversation was reset or compacted meanwhile. Repeat the notebook call.");
			return text;
		});
	}
}
