/**
 * The send check, shared by `beforeCompact` and `beforeRequest`. Pressure ratios on the working budget only ask for a
 * reduction; only what this file counts decides whether a request may be sent.
 */
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Agent, Api, ContextView, HookApi, Message, Model } from "@earendil-works/pi-roam/v1/worker";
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

/**
 * The provider's own count of the newest answered request of this model on this branch, plus a bound for every message
 * that request did not hold. After a cut the older part is smaller than what was counted: there the density the
 * provider reported, with a margin, estimates it. Undefined after an undo, which can bring back uncounted content.
 */
export function providerCount(
	view: ContextView,
	messages: readonly Message[],
	model: ModelRef,
	density?: number,
): Omit<Assessment, "fits"> | undefined {
	const head = view.head?.id ?? 0;
	for (let i = view.entries.length - 1; i >= 0; i--) {
		const row = view.entries[i];
		if (row.id <= head) continue;
		if (row.kind === "roamkit.context.undo") return undefined;
		const answer = view.contributions[i].findLast(
			(m) =>
				m.role === "assistant" &&
				m.provider === model.provider &&
				m.model === model.id &&
				["stop", "length", "toolUse"].includes(m.stopReason) &&
				m.usage.input + m.usage.cacheRead + m.usage.cacheWrite > 0,
		);
		if (answer?.role !== "assistant") continue;
		const seen = new Set(view.contributions.slice(0, i + 1).flatMap((list) => list.map((m) => JSON.stringify(m))));
		// A handoff that was already in that request.
		const handoffs = new Set(
			view.entries.slice(0, i).flatMap((r) => {
				const data = r.kind === "roamkit.context.cut" ? (r.data as { handoffText?: string }) : undefined;
				return data?.handoffText ? [data.handoffText] : [];
			}),
		);
		const older: Message[] = [];
		const added: Message[] = [];
		for (const m of messages) {
			const old = seen.has(JSON.stringify(m)) || (m.role === "user" && handoffs.has(m.content as string));
			(old ? older : added).push(m);
		}
		const { input, cacheRead, cacheWrite, output } = answer.usage;
		const counted = input + cacheRead + cacheWrite + Math.min(output, contentBound([answer]));
		if (density) {
			const { bytes, images } = measure(older);
			const estimate = Math.ceil(bytes * density * CALIBRATION_MARGIN) + images * IMAGE_TOKENS;
			if (estimate < counted) return { tokens: estimate + contentBound(added), source: "calibrated" };
		}
		return { tokens: counted + contentBound(added), source: "provider-usage" };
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
}): Assessment {
	const { messages, limit, model, view, counter, density } = input;
	const result = (tokens: number, source: Assessment["source"]) => ({ tokens, source, fits: tokens <= limit });
	const exact = counter?.(messages, model);
	if (exact !== undefined) return result(exact, "counter");
	const bound = tokenBound(messages);
	const reported = view && providerCount(view, messages, model, density);
	return reported && reported.tokens < bound ? result(reported.tokens, reported.source) : result(bound, "bound");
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
