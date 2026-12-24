import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type {
	Api,
	AssistantMessage,
	Conversation,
	ConversationId,
	HookApi,
	Message,
	Model,
	Models,
	Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Status } from "../own.ts";
import { BackgroundHistorian, type ChunkInput, modelFamily, selectNextChapterChunk } from "./historian.ts";
import { append, artifacts, contextWithNotebook } from "./log.ts";
import * as policy from "./policy.ts";
import { commitAt, emptyLog, loadLog, saveLog, sentChapters, withEvent, withUsed } from "./record.ts";
import { applyNotebookAction } from "./tools.ts";
import { type TokenCalibration, PI_CONTEXT_SCHEMA_VERSION as version } from "./types.ts";
import { advance, loadScope, project, render } from "./view.ts";

type ModelInfo = Pick<Model<Api>, "id" | "provider" | "contextWindow">;
const keyOf = (m: ModelInfo) => `${m.provider}/${m.id}`;
function settings() {
	try {
		return policy.resolveConfig(JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "pi-context.json"), "utf8")));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT")
			console.warn("Pi Context: invalid or unreadable pi-context.json, using defaults");
		return policy.resolveConfig();
	}
}
class State {
	historian = new BackgroundHistorian();
	calibrated = new Map<string, TokenCalibration>();
	request?: {
		key: string;
		chars: number;
		images: number;
		task: number;
		head: number | undefined;
		/** Chapter cards the request holds. */
		chapters: readonly string[];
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
	readonly config = settings();
	readonly states = new Map<ConversationId, State>();
	readonly open: () => OpenHarness | undefined;
	closed = false;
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
	async prepare(messages: readonly Message[], api: HookApi, ctx: Context) {
		const state = this.state(api.conversationId);
		state.request = undefined;
		const agent = await api.agent(ctx);
		const ref = agent.model;
		const models = api.models;
		const model = ref && models.getModel(ref.provider, ref.modelId);
		if (!model) return;
		const key = keyOf(model);
		const family = modelFamily(model);
		const config = this.config;
		const conv = await this.conversation(api.conversationId, ctx);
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
			const scope = loadScope(context, messages, model, config, cacheCold, state.calibrated.get(key), agent.cwd);
			const { view, chunk, added } = advance(scope, now);
			const output = render(messages, view);
			const write = async (tx: Tx) => {
				for (const cut of added) await append(tx, conv.id, "cut", cut);
			};
			// A reset or compaction since the read: send the messages as they are.
			if (added.length && !(await commitAt(conv, head, write, ctx))) return;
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
			};
			state.conv = conv;
			// Each handoff starts a new budget cycle.
			const cycle = view.cuts.findLast((cut) => cut.kind === "handoff")?.id ?? String(head ?? 0);
			if (chunk && restored && !this.closed) this.schedule(state, conv, models, model, chunk, cycle);
			return { messages: output };
		});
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
		const tokens = input + cacheRead + cacheWrite - req.images;
		if (tokens <= 0) return;
		const cal = state.calibrated.get(req.key) ?? policy.createCalibration();
		state.calibrated.set(req.key, policy.updateCalibration(cal, tokens, req.chars));
		state.lastModelKey = req.key;
		state.lastRequestAt = api.now();
	}
	schedule(state: State, conv: Conversation, models: Models, model: Model<Api>, chunk: ChunkInput, cycle: string) {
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
				cycle,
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
			warning: state.warning,
			historian: {
				events: state.log.events,
				budget: state.historian.budget,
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
