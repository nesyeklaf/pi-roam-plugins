import { type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { Setup, SetupName } from "./plugin.ts";

export type Level = ModelChoice["thinking"];

/**
 * The speed OpenAI states for its `priority` tier ("Fast"), from the Codex model list of 2026-12-24. A model not
 * listed gets no switch rather than one that may fail its requests.
 */
const FAST: Readonly<Record<string, string>> = {
	"gpt-6.3-astra": "2",
	"gpt-6.2-astra": "2",
	"gpt-6.2-sol": "2",
	"gpt-6.1-sol": "2",
	"gpt-6.1-terra": "1.5",
	"gpt-6-astra": "2",
	"gpt-6-sol": "1.5",
	"gpt-6-luna": "1.5",
	"gpt-5.6-sol": "1.5",
	"gpt-5.6-terra": "1.5",
	"gpt-5.6-luna": "1.5",
};

export const fastSpeed = (model: string): string | undefined => (Object.hasOwn(FAST, model) ? FAST[model] : undefined);

/** The same offer as the page sees it: only these two providers send requests straight to OpenAI. */
export const fastOffered = (providerName: string, model: string): string | undefined =>
	providerName === "OpenAI" || providerName === "OpenAI Codex" ? fastSpeed(model) : undefined;

/** Pi Roam 1.11.0 lists no levels per model; later builds do. */
export function levelsOf(model: ModelInfo): readonly Level[] {
	const { thinkingLevels } = model as ModelInfo & { readonly thinkingLevels?: readonly Level[] };
	return thinkingLevels ?? (model.reasoning ? THINKING_LEVELS : ["off"]);
}

export const ultraOffered = (model: ModelInfo): boolean => levelsOf(model).includes("max");

/** The level a choice runs at: itself, else the next higher one the model has, else its highest. */
export function levelAt(level: Level, levels: readonly Level[]): Level {
	const asked = THINKING_LEVELS.indexOf(level);
	return levels.find((each) => THINKING_LEVELS.indexOf(each) >= asked) ?? levels.at(-1) ?? "off";
}

export const LEVEL_NAMES: Readonly<Record<Level, readonly [long: string, short: string]>> = {
	off: ["Off", "Off"],
	minimal: ["Minimal", "Min"],
	low: ["Low", "Low"],
	medium: ["Medium", "Med"],
	high: ["High", "High"],
	xhigh: ["Extra high", "X-high"],
	max: ["Max", "Max"],
};

/** "Claude Opus 5.6" under an Anthropic tab reads "Opus 5.6". */
export const shortName = (name: string): string => name.replace(/^Claude (?=\S)/, "");

type Parsed = { readonly family: string; readonly version: number; readonly dated: boolean };

function parse({ model, name }: ModelInfo): Parsed {
	const match = /(?<![\d.])(\d+)(?:\.(\d+))?(?![\d.]*\d{4})/.exec(name);
	return {
		family: name
			.replace(/\(.*?\)/g, "")
			.replace(/\d+(\.\d+)*/g, "")
			.replace(/[^a-z]+/gi, " ")
			.trim()
			.toLowerCase(),
		version: match ? Number(match[1]) * 100 + Number(match[2] ?? 0) : 0,
		dated: /\d{8}|\d{4}-\d{2}-\d{2}/.test(model),
	};
}

/**
 * A provider's models: `latest` is the newest of each family within one major version of the provider's newest, the
 * strongest (by price, then name) first; `older` is the rest, newest first.
 */
export function sorted(models: readonly ModelInfo[]): {
	readonly latest: readonly ModelInfo[];
	readonly older: readonly ModelInfo[];
} {
	const all = models
		.map((info) => ({ info, ...parse(info) }))
		.sort(
			(a, b) => b.version - a.version || Number(a.dated) - Number(b.dated) || a.info.name.localeCompare(b.info.name),
		);
	const newest = all[0]?.version ?? 0;
	const seen = new Set<string>();
	const latest: ModelInfo[] = [];
	const older: ModelInfo[] = [];
	for (const { info, family, version } of all) {
		const first = !seen.has(family);
		seen.add(family);
		(first && newest - version <= 100 && latest.length < 6 ? latest : older).push(info);
	}
	latest.sort((a, b) => b.cost.output - a.cost.output || a.name.localeCompare(b.name));
	return { latest, older };
}

const SUGGESTED: Readonly<
	Record<SetupName, { readonly models: readonly RegExp[]; level: Level; fast: boolean; ultra: boolean }>
> = {
	deep: { models: [/opus/i, /astra|sol/i, /pro/i], level: "max", fast: false, ultra: true },
	daily: { models: [/terra/i, /sonnet/i, /sol/i], level: "high", fast: true, ultra: false },
	quick: { models: [/luna/i, /haiku/i, /flash|mini/i], level: "low", fast: true, ultra: false },
};

/** A first setup from the models on offer: the newest match of the first family found, a subscription before an API. */
export function suggested(name: SetupName, rows: readonly ProviderRows[]): Setup | undefined {
	const want = SUGGESTED[name];
	const ordered = [...rows].sort(
		(a, b) => Number(b.providerName === "OpenAI Codex") - Number(a.providerName === "OpenAI Codex"),
	);
	for (const pattern of want.models) {
		for (const row of ordered) {
			const { latest, older } = sorted(row.models);
			const model = [...latest, ...older].find((info) => pattern.test(info.name) && info.reasoning);
			if (!model) continue;
			return {
				name,
				choice: { provider: row.provider, model: model.model, thinking: levelAt(want.level, levelsOf(model)) },
				fast: want.fast && fastOffered(row.providerName, model.model) !== undefined,
				ultra: want.ultra && ultraOffered(model),
			};
		}
	}
	return undefined;
}
