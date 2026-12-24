// What a code block of an answer is, read from the page: its text, its language and whether it is still being written.
// The transcript has no extension point for a code block, and Elanor's draws none of the last two, so they are read
// from the props React keeps with the element. That is React's private side: whatever isn't there as expected reads as
// unknown, and the body alone then decides (`looksLikeBlocks`). `test/code-block.test.tsx` reads the installed
// Elanor's real block, so an update that moves this fails there first.

import { normalizeFenceLanguage } from "../original/src/shared/fence-language.ts";

/** A code block's element. */
export const CODE_BLOCK = "[data-code-snippet]";

/** A code block as it is now; `undefined`: not known. */
export type CodeBlockNow = {
	readonly raw: string;
	/** The word after the fence's marks; `null`: none. */
	readonly language: string | null | undefined;
	/** Whether its text may still grow. */
	readonly open: boolean | undefined;
};

/** A React fiber, as far as this file reads one. */
type Fiber = { readonly memoizedProps?: unknown; readonly return?: Fiber | null; readonly alternate?: Fiber | null };

/** The components between the element and the one given the language: `CodeSnippet`, `CodeBlock`, the transcript's own. */
const LEVELS = 8;

/** Reads `block`. */
export function readCodeBlock(block: HTMLElement): CodeBlockNow {
	const raw = block.querySelector("code")?.textContent ?? "";
	// React keeps the last two renders and doesn't say here which is on the page: the one with the text the page shows.
	const kept = [...propsOf(block)];
	const shown = kept.filter(({ code }) => code === raw);
	const known = shown.length === 0 ? kept : shown;
	return {
		raw,
		language: known.length === 0 ? undefined : (known.find(({ language }) => language !== null)?.language ?? null),
		// Both may have it. A block only ever goes from open to done, so done in either is done.
		open: known.length === 0 ? undefined : known.every(({ open }) => open),
	};
}

/** What a code block was given in one of its last renders. */
type KeptProps = { readonly code: string; readonly language: string | null; readonly open: boolean };

function* propsOf(block: HTMLElement): Generator<KeptProps> {
	const key = Object.keys(block).find((name) => name.startsWith("__reactFiber$"));
	if (key === undefined) return;
	const own = (block as unknown as Record<string, Fiber | undefined>)[key];
	for (const start of [own, own?.alternate]) {
		let fiber = start;
		for (let level = 0; level < LEVELS && fiber != null; level += 1, fiber = fiber.return) {
			const props = fiber.memoizedProps;
			if (typeof props !== "object" || props === null || !("code" in props) || !("open" in props)) continue;
			const language = "language" in props ? props.language : null;
			if (typeof props.code !== "string" || typeof props.open !== "boolean") continue;
			if (language !== null && typeof language !== "string") continue;
			yield { code: props.code, language, open: props.open };
		}
	}
}

/** What this plugin draws a block as: its components, or an SVG picture. */
export type Drawable = "dsh-ui" | "svg";

/** What `now` is drawn as, by its language, else by its body; `undefined`: nothing of ours. */
export function drawableOf(now: CodeBlockNow): Drawable | undefined {
	if (now.language === undefined) return looksLikeBlocks(now.raw) ? "dsh-ui" : undefined;
	if (now.language === null) return undefined;
	const language = normalizeFenceLanguage(now.language).toLowerCase();
	return language === "dsh-ui" || language === "svg" ? language : undefined;
}

/** Whether `raw` reads as a list of components, for a block whose language isn't known. */
export function looksLikeBlocks(raw: string): boolean {
	return /^\s*\{/.test(raw) && /"items"\s*:\s*\[/.test(raw) && /"type"\s*:\s*"[a-z]/.test(raw);
}
