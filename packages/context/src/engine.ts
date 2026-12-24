import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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
import { LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Status, Stop, type StopReason } from "../own.ts";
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
import { append, artifacts, contextWithNotebook } from "./log.ts";
import type { ContextConfigInput } from "./policy.ts";
import * as policy from "./policy.ts";
import { commitAt, emptyLog, loadLog, saveLog, sentChapters, withEvent, withUsed } from "./record.ts";
import { stopTask } from "./stop.ts";
import { applyNotebookAction } from "./tools.ts";
import { type ContextConfig, type TokenCalibration, PI_CONTEXT_SCHEMA_VERSION as version } from "./types.ts";
import { advance, loadScope, project, render } from "./view.ts";

type ModelInfo = Pick<Model<Api>, "id" | "provider" | "contextWindow">;
/** What the hook API carries beyond its v1 type: it is the task runtime. */
type Runtime = HookApi & { readonly settings?: { readonly stream?: OutputOptions } };
const keyOf = (m: ModelInfo) => `${m.provider}/${m.id}`;
/** Only a missing file means defaults: a broken one may have turned the paid historian off. */
function settings(): { config: ContextConfig; warning: string } {
	try {
		const text = readFileSync(join(homedir(), ".pi", "agent", "pi-context.json"), "utf8").replace(/^\uFEFF/, "");
		const input = JSON.parse(text) as ContextConfigInput | null;
		const config = policy.resolveConfig(input);
		// The policy turns the historian off for settings it cannot follow; only the file says whether that was asked for.
		if (input === null || (!config.historian.enabled && input.historian?.enabled !== false))
			throw new Error("not the expected shape");
		return { config, warning: "" };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { config: policy.resolveConfig(), warning: "" };
		const warning = "pi-context.json is unreadable or invalid: the historian is off until you fix it and reload.";
		console.warn(`Pi Context: ${warning}`);
		return { config: policy.resolveConfig({ historian: { enabled: false } }), warning };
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
	warning = "";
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
				state.warning = "Historian diagnostics could not be saved.";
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
		const run = (input: typeof scope) => {
			const result = advance(input, now);
			const output = render(messages, result.view);
			return { ...result, output, check: check(output), limit };
		};
		const first = run(scope);
		if (first.check.fits) return first;
		// Real pressure, for reductions that wait for it: a forced budget is small because the request could not be
		// verified, not because it is full. A provider count or a tokenizer says it is, the bound does not.
		const trusted = first.check.source === "counter" || first.check.source === "provider-usage";
		const realPressure = Math.max(first.view.tokens.total, trusted ? first.check.tokens : 0) / scope.maxContext;
		// Too large although the estimate may be low: reduce again for a budget smaller by the same factor, which,
		// unlike a changed density per character, also counts images.
		const factor = Math.min(1, first.view.tokens.total / first.check.tokens);
		const maxContext = Math.floor(Math.min(scope.maxContext, limit) * factor);
		const input = { ...scope, maxContext, realPressure };
		const forced = run(input);
		return forced.check.fits ? forced : first;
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
			const { view, chunk, added, output, check } = this.build(context, messages, model, {
				state,
				required,
				now,
				cacheCold,
				cwd: agent.cwd,
				config,
			});
			if (!check.fits) return "too-large";
			const write = async (tx: Tx) => {
				for (const cut of added) await append(tx, conv.id, "cut", cut);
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
				state.warning = "Historian unavailable; the fallback remains enabled.";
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
						if (!(await current())) return state.stop();
						await saveLog(conv, state.log, state.historian.budget, ctx);
					}),
				onEvent: (event) => {
					state.log = withEvent(state.log, event);
					if (event.type !== "start" && event.type !== "response") this.save(state, conv);
				},
				onError: () => {
					state.warning = "Historian unavailable; the fallback remains enabled.";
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
		return {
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
			cuts: view.cuts.map((c) => ({
				id: c.id,
				before: c.tokensBefore,
				after: c.tokensAfter,
				trigger: c.trigger,
				undone: view.undone.has(c.id),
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
