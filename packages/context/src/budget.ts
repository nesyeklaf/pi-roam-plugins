/**
 * The send check, shared by `beforeCompact` and `beforeRequest`. Pressure ratios on the working budget only ask for a
 * reduction; only what this file counts decides whether a request may be sent.
 */
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Agent, Api, ContextView, HookApi, Message, Model } from "@earendil-works/pi-roam/v1/worker";
import { key } from "./log.ts";
import { resolveMaxContext } from "./policy.ts";
import type { ContextConfig } from "./types.ts";

/**
 * Bound for text no tokenizer has counted: a token per 2 UTF-8 bytes, 1.8 times the planning estimate of 0.28 per
 * character. Prose, code and JSON take 2.5 to 4 bytes per token; random symbols can take fewer. It is not a proof:
 * a real overflow still gets the host's one recovery.
 */
const BYTES_PER_TOKEN = 2;
/** A 2000 x 2000 image at 750 pixels per token, rounded up. */
const IMAGE_TOKENS = 5_400;
const MESSAGE_TOKENS = 10;
/** What a provider adds itself, such as an identity preamble. */
const REQUEST_TOKENS = 1_000;
/** Added to a density the provider measured for this model: the part that stays can be denser than the average. */
const CALIBRATION_MARGIN = 1.2;

/** The send limit S: the family ceiling, and the window less the larger of the reserve and the required output. */
export function sendLimit(config: ContextConfig, family: string, window: number, required = 0): number {
	return resolveMaxContext(
		{ ...config, reserveTokens: Math.max(config.reserveTokens, required) },
		family,
		Number.isFinite(window) ? window : 0,
	);
}

export interface OutputOptions {
	readonly maxTokens?: number;
	readonly thinkingBudgets?: Readonly<Record<string, number | undefined>>;
}

/** The output the settings require: an explicit cap, or a configured thinking budget with room for the answer. */
export function requiredOutput(options: OutputOptions | undefined, level: string | undefined): number {
	const key = level === "xhigh" || level === "max" ? "high" : level;
	const budget = key && key !== "off" ? options?.thinkingBudgets?.[key] : undefined;
	return Math.max(options?.maxTokens ?? 0, budget ? budget + 1024 : 0);
}

export function measure(messages: readonly Message[]) {
	let bytes = 0;
	let images = 0;
	const add = (text: string) => {
		bytes += Buffer.byteLength(text);
	};
	for (const message of messages) {
		// Sections and tool definitions ride on system messages.
		if (message.role === "system") add(JSON.stringify([message.sections, message.toolsAdded, message.toolsRemoved]));
		if (typeof message.content === "string") add(message.content);
		else
			for (const block of message.content) {
				if (block.type === "image") images++;
				else if (block.type === "text") add(block.text);
				else if (block.type === "thinking") add(block.thinking);
				else add(block.name + JSON.stringify(block.arguments));
			}
	}
	return { bytes, images, messages: messages.length };
}

const boundOfBytes = (bytes: number) => Math.ceil(bytes / BYTES_PER_TOKEN);
const contentBound = (messages: readonly Message[]) => {
	const size = measure(messages);
	return boundOfBytes(size.bytes) + size.images * IMAGE_TOKENS + size.messages * MESSAGE_TOKENS;
};
export const tokenBound = (messages: readonly Message[]) => contentBound(messages) + REQUEST_TOKENS;

type ModelRef = Pick<Model<Api>, "id" | "provider">;

/** The request the rows of `view` would have produced: every cut and replacement text they hold applied. */
export type Render = (view: ContextView) => readonly Message[];

/** Splits `now` against what `sent` holds: the same message, else one with the same role, time and call ID. */
function compare(sent: readonly Message[], now: readonly Message[]) {
	const left = new Set(sent);
	/** Takes each sent message once, the oldest first. */
	const taker = (idOf: (m: Message) => string) => {
		const byId = new Map<string, Message[]>();
		for (const m of sent) {
			const id = idOf(m);
			if (!byId.get(id)?.push(m)) byId.set(id, [m]);
		}
		return (m: Message) => {
			const list = byId.get(idOf(m));
			let found = list?.shift();
			while (found && !left.delete(found)) found = list!.shift();
			return found;
		};
	};
	const same = taker((m) => JSON.stringify(m));
	const alike = taker(key);
	const exact = now.map(same);
	const pairs = now.map((m, i) => [m, exact[i] ?? alike(m)] as const);
	const size = (m: Message) => contentBound([m]);
	return {
		grown: pairs.flatMap(([m, s]) => (s && size(m) > size(s) ? [m] : [])),
		unsent: pairs.flatMap(([m, s]) => (s ? [] : [m])),
		reduced: left.size > 0 || pairs.some(([m, s]) => s && size(m) < size(s)),
	};
}

/**
 * The provider's own count of the newest answered request of this model on this branch, plus what was added since.
 * Only after a reduction that followed that answer may a smaller estimate replace it. The count of that request also
 * says how far this content is denser than the bound, so the bound never undercuts what the provider has shown.
 * Content brought back by an undo is estimated with the measured density, or with that scaled bound.
 */
export function providerCount(
	view: ContextView,
	messages: readonly Message[],
	model: ModelRef,
	density?: number,
	render: Render = (then) => then.messages,
): Omit<Assessment, "fits"> | undefined {
	const head = view.head?.id ?? 0;
	for (let i = view.entries.length - 1; i >= 0 && view.entries[i].id > head; i--) {
		const answer = view.contributions[i].findLast(
			(m) =>
				m.role === "assistant" &&
				m.provider === model.provider &&
				m.model === model.id &&
				["stop", "length", "toolUse"].includes(m.stopReason) &&
				m.usage.input + m.usage.cacheRead + m.usage.cacheWrite > 0,
		);
		if (answer?.role !== "assistant") continue;
		const contributions = view.contributions.slice(0, i);
		const logged = contributions.flat();
		// Each logged message claims one message of the view, the oldest first.
		const unclaimed = logged.map(key);
		const then = view.messages.filter((m) => {
			const found = unclaimed.indexOf(key(m));
			if (found >= 0) unclaimed.splice(found, 1);
			return found >= 0;
		});
		const sent = [...render({ ...view, entries: view.entries.slice(0, i), contributions, messages: then }), answer];
		const { input, cacheRead, cacheWrite, output } = answer.usage;
		const counted = input + cacheRead + cacheWrite + Math.min(output, contentBound([answer]));
		const scale = Math.max(1, counted / tokenBound(sent));
		const byDensity = (list: readonly Message[]) => {
			const { bytes, images } = measure(list);
			return Math.ceil(bytes * density! * CALIBRATION_MARGIN) + images * IMAGE_TOKENS;
		};
		const { grown, unsent, reduced } = compare(sent, messages);
		// An undone cut brings back what the log already held.
		const raw = new Set(logged.map((m) => JSON.stringify(m)));
		const restored = [...grown, ...unsent.filter((m) => raw.has(JSON.stringify(m)))];
		const added = unsent.filter((m) => !raw.has(JSON.stringify(m)));
		// The smaller one: images make the measured density of a screenshot session far too high for text.
		const scaled = Math.ceil(contentBound(restored) * scale);
		const back = density ? Math.min(byDensity(restored), scaled) : scaled;
		const whole = { tokens: counted + back + contentBound(added), source: "provider-usage" } as const;
		if (!reduced) return whole;
		const estimates: Omit<Assessment, "fits">[] = [
			whole,
			{ tokens: Math.ceil(tokenBound(messages) * scale), source: "bound" },
		];
		if (density) {
			const kept = messages.filter((m) => !added.includes(m));
			estimates.push({ tokens: byDensity(kept) + contentBound(added), source: "calibrated" });
		}
		return estimates.reduce((a, b) => (b.tokens < a.tokens ? b : a));
	}
	return undefined;
}

/** A trustworthy count of exactly these messages for this model, or undefined if it has none. */
export type Counter = (messages: readonly Message[], model: ModelRef) => number | undefined;

export interface Assessment {
	readonly tokens: number;
	readonly source: "counter" | "provider-usage" | "calibrated" | "bound";
	readonly fits: boolean;
}

/** Without side effects. `density` is tokens per byte the provider reported for this model. */
export function assess(input: {
	readonly messages: readonly Message[];
	readonly limit: number;
	readonly model: ModelRef;
	readonly view?: ContextView | undefined;
	readonly counter?: Counter | undefined;
	readonly density?: number | undefined;
	readonly render?: Render | undefined;
}): Assessment {
	const { messages, limit, model, view, counter, density, render } = input;
	const result = (tokens: number, source: Assessment["source"]) => ({ tokens, source, fits: tokens <= limit });
	const exact = counter?.(messages, model);
	if (exact !== undefined) return result(exact, "counter");
	const reported = view && providerCount(view, messages, model, density, render);
	return reported ? result(reported.tokens, reported.source) : result(tokenBound(messages), "bound");
}

/** The fixed text of the native summary request on the probed builds: system prompt and instructions. */
const SUMMARY_FIXED_BYTES = 310 + 993;
/** What the host's summarizer is sent (Durable's `serializeConversation`, which v1 does not export). */
export function summaryRequestBound(messages: readonly Message[], instructions = ""): number {
	const textOf = (content: Message["content"]) =>
		typeof content === "string" ? content : content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
	let bytes = SUMMARY_FIXED_BYTES + Buffer.byteLength(instructions);
	for (const m of messages) {
		if (m.role === "system") continue;
		let text = textOf(m.content);
		// Tool results are cut to 2000 characters, plus a note.
		if (m.role === "toolResult" && text.length > 2000) text = `${text.slice(0, 2000)}${" ".repeat(60)}`;
		if (m.role === "assistant")
			for (const b of m.content)
				if (b.type === "toolCall")
					text += `; ${b.name}(${Object.entries(b.arguments)
						.map(([k, v]) => `${k}=${JSON.stringify(v)}`)
						.join(", ")})`;
		// The labels and separators.
		bytes += Buffer.byteLength(text) + 50;
	}
	return boundOfBytes(bytes) + REQUEST_TOKENS;
}

/**
 * The system update a blocking compaction's generation has planned but not appended: changed sections and new tools, as
 * one system message. A section that cannot render counts with its shown text.
 */
export async function pendingSystem(view: ContextView, agent: Agent, api: HookApi, ctx: Context): Promise<Message[]> {
	const sections = new Map<string, string>();
	const tools = new Map<string, string | undefined>();
	for (const m of view.messages) {
		if (m.role !== "system") continue;
		for (const [key, value] of Object.entries(m.sections ?? {})) {
			if (value === null) sections.delete(key);
			else sections.set(key, value);
		}
		for (const { name } of m.toolsRemoved ?? []) tools.delete(name);
		for (const tool of m.toolsAdded ?? []) tools.set(tool.name, tool.description);
	}
	// The hook API is the task runtime, which v1 does not type as such.
	const env = await (api as { env?: (context: Context) => Promise<unknown> }).env?.(ctx).catch(() => undefined);
	const shown = Object.fromEntries(sections);
	const changed: Record<string, string> = {};
	for (const section of agent.sections) {
		let text: string | undefined;
		try {
			const input = { conversationId: api.conversationId, agent, env, shown, read: api };
			text = await section.render(input as unknown as Parameters<typeof section.render>[0], ctx);
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			continue;
		}
		if (text === undefined) continue;
		const wrapped = section.tag === false ? text : `<${section.key}>\n${text}\n</${section.key}>`;
		if (sections.get(section.key) !== wrapped) changed[section.key] = wrapped;
	}
	const toolsAdded = agent.tools
		.filter((tool) => !tools.has(tool.name) || tools.get(tool.name) !== tool.description)
		.map(({ name, description, parameters }) => ({ name, description, parameters }));
	if (!Object.keys(changed).length && !toolsAdded.length) return [];
	const message = { role: "system", content: "", sections: changed, toolsAdded, timestamp: api.now() };
	return [message as unknown as Message];
}
