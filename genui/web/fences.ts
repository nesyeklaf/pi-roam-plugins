// The fences of the answers on the page, and what stands in each one's place. Pi Roam has no extension point for a code
// block, so this watches the transcripts' DOM: where an answer holds a `dsh-ui` (or `svg`) block, it puts an element of
// its own before the block and hides the block; the React side (`fences-hold.tsx`) draws into that element. The code
// block itself is never changed or removed, only hidden, so whatever goes wrong here ends in the block showing again.
//
// The watching runs before the browser paints what React changed, so a block found is hidden in the frame it appears in.

import type { Renderer } from "../host-api.ts";
import { CODE_BLOCK, type Drawable, drawableOf, readCodeBlock } from "./code-block.ts";

/** An answer's element; its row gives the answer's key (`a:<time>`), the same while written, committed and reloaded. */
const ANSWER = "[data-transcript-answer]";
const ROW = "[data-row-key]";
/** Our own element: what is inside it is no fence of an answer. */
export const PLACE = "data-genui-fence";

/** How often a fence still being written is looked at again: the end of a one-line body changes nothing on the page. */
const RECHECK_MS = 400;
/** How long after a failed load the next fence tries again. */
const RETRY_MS = 10_000;

/** Whose conversation a fence is in; no `conversation`: the session's main one. */
export type FencePlace = { readonly session: string | undefined; readonly conversation: string | undefined };

/** What stands in a fence's place. */
export type ShownFence = {
	/** The fence's name while it is on the page. */
	readonly id: string;
	/** The element to draw into. */
	readonly element: HTMLElement;
	readonly place: FencePlace;
	readonly fence: { readonly id: string; readonly at: number; readonly index: number; readonly stable: boolean };
	readonly drawable: Drawable;
	readonly raw: string;
	readonly settled: boolean;
	/**
	 * `waiting`: the renderer is on its way; `drawn`: it draws; `code`: the code shows, with `why` said above it.
	 */
	readonly state: "waiting" | "drawn" | "code";
	readonly why: string | null;
};

type Mounted = { shown: ShownFence; readonly block: HTMLElement; failed: string | undefined };

/** Loads the renderer; rejects when it can't. */
export type LoadRenderer = () => Promise<Renderer>;

/** The page's fences (see the file's head): `start` watches, `shown` is what to draw. */
export class Fences {
	readonly #load: LoadRenderer;
	readonly #mounted = new Map<HTMLElement, Mounted>();
	readonly #listeners = new Set<() => void>();
	#shown: readonly ShownFence[] = [];
	#renderer: Renderer | undefined;
	#loading = false;
	#failedAt = Number.NEGATIVE_INFINITY;
	#timer: ReturnType<typeof setInterval> | undefined;
	#running = false;
	#next = 0;

	constructor(load: LoadRenderer) {
		this.#load = load;
	}

	readonly subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};

	readonly shown = (): readonly ShownFence[] => this.#shown;

	/** The renderer once loaded. */
	get renderer(): Renderer | undefined {
		return this.#renderer;
	}

	/** Watches `root` until the returned function is called, which leaves the page as if nothing had been here. */
	start(root: HTMLElement): () => void {
		const observer = new MutationObserver((records) => this.#changed(records));
		observer.observe(root, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
			attributeFilter: [
				"data-transcript-answer",
				"data-revealing",
				"data-row-key",
				"data-coding-session",
				"data-transcript-session",
				"data-subagents-pane",
			],
		});
		this.#running = true;
		this.#look(blocksIn(root));
		return () => {
			this.#running = false;
			observer.disconnect();
			clearInterval(this.#timer);
			this.#timer = undefined;
			for (const block of [...this.#mounted.keys()]) this.#release(block);
			this.#tell();
		};
	}

	/** Drawing fence `id` threw: its code shows again, for good. */
	readonly failed = (id: string, error: unknown): void => {
		for (const [block, mounted] of this.#mounted) {
			if (mounted.shown.id !== id) continue;
			mounted.failed = error instanceof Error ? error.message : String(error);
			this.#look([block]);
		}
	};

	#changed(records: readonly MutationRecord[]): void {
		const touched = new Set<HTMLElement>();
		let removed = false;
		for (const { target, type, addedNodes, removedNodes } of records) {
			const at = target instanceof Element ? target : target.parentElement;
			if (at === null || at.closest(`[${PLACE}]`) !== null) continue;
			if (removedNodes.length > 0) removed = true;
			// Inside an answer, any change may be the one that ends a fence: its own text, a block after it, the foot.
			const answer = at.closest<HTMLElement>(ANSWER);
			if (answer !== null) {
				for (const block of blocksIn(answer)) touched.add(block);
			} else if (type === "attributes" && at instanceof HTMLElement) {
				for (const block of blocksIn(at)) touched.add(block);
			} else if (type === "childList") {
				for (const node of addedNodes) {
					if (node instanceof HTMLElement) for (const block of blocksIn(node)) touched.add(block);
				}
			}
		}
		if (removed) for (const block of this.#mounted.keys()) if (!block.isConnected) touched.add(block);
		if (touched.size > 0) this.#look(touched);
	}

	/** Brings each of `blocks` to what it is now, and tells the drawing side once. */
	#look(blocks: Iterable<HTMLElement>): void {
		let changed = false;
		for (const block of blocks) {
			const mounted = this.#mounted.get(block);
			const next = block.isConnected ? this.#judge(block, mounted) : undefined;
			if (next === undefined) {
				if (mounted === undefined) continue;
				this.#release(block);
				changed = true;
			} else {
				changed = this.#place(block, mounted, next) || changed;
			}
		}
		if (changed) this.#tell();
		this.#recheck();
	}

	/** What stands in `block`'s place now; `undefined`: nothing, it is not ours. */
	#judge(block: HTMLElement, mounted: Mounted | undefined): Omit<ShownFence, "id" | "element"> | undefined {
		const answer = block.closest<HTMLElement>(ANSWER);
		if (answer === null || block.closest(`[${PLACE}]`) !== null) return undefined;
		const now = readCodeBlock(block);
		const drawable = drawableOf(now);
		if (drawable === undefined) return undefined;
		const settled = now.open === undefined ? isWhole(now.raw) : !now.open;
		// An SVG half written is no picture.
		if (drawable === "svg" && !settled) return undefined;
		const key = block.closest<HTMLElement>(ROW)?.dataset.rowKey ?? "";
		const base = {
			place: placeOf(block),
			fence: {
				id: key,
				at: Number(/^a:(\d+)$/.exec(key)?.[1] ?? 0),
				index: blocksIn(answer).indexOf(block),
				// A syntactically complete JSON prefix is not evidence that a streaming fence closed.
				stable: now.open === false || answer.dataset.transcriptAnswer === "final",
			},
			drawable,
			raw: now.raw,
			settled,
		};
		if (mounted?.failed !== undefined) return { ...base, state: "code", why: mounted.failed };
		if (this.#renderer === undefined) return this.#fetch() ? { ...base, state: "waiting", why: null } : undefined;
		if (drawable === "svg") return { ...base, state: "drawn", why: null };
		const judged = this.#renderer.judge(now.raw, settled);
		if (judged.kind === "code") return judged.why === null ? undefined : { ...base, state: "code", why: judged.why };
		// A body half written may stop reading for a moment: what is drawn stays until there is more to draw.
		if (judged.kind === "waiting" && mounted?.shown.state === "drawn")
			return { ...base, raw: mounted.shown.raw, state: "drawn", why: null };
		return { ...base, state: "drawn", why: null };
	}

	/** Puts `next` in `block`'s place; whether that changed what is drawn. */
	#place(block: HTMLElement, mounted: Mounted | undefined, next: Omit<ShownFence, "id" | "element">): boolean {
		const element = mounted?.shown.element ?? document.createElement("div");
		if (element.nextElementSibling !== block) {
			element.setAttribute(PLACE, "");
			block.before(element);
		}
		const hidden = next.state !== "code";
		hide(block, hidden);
		// The answer's words are written in letter by letter around it (Elanor's text reveal): a drawing shows whole, once
		// the words before it have.
		element.setAttribute("data-reveal", "whole");
		element.setAttribute("data-state", "drawn");
		const before = mounted?.shown;
		if (before !== undefined && same(before, next)) return false;
		if (mounted === undefined) {
			const id = `f${this.#next++}`;
			this.#mounted.set(block, { shown: { ...next, id, element }, block, failed: undefined });
		} else {
			mounted.shown = { ...next, id: mounted.shown.id, element };
		}
		return true;
	}

	#release(block: HTMLElement): void {
		const mounted = this.#mounted.get(block);
		if (mounted === undefined) return;
		this.#mounted.delete(block);
		mounted.shown.element.remove();
		hide(block, false);
	}

	/** Starts loading the renderer unless it is on its way; `false` right after it failed. */
	#fetch(): boolean {
		if (this.#loading) return true;
		if (performance.now() - this.#failedAt < RETRY_MS) return false;
		this.#loading = true;
		this.#load().then(
			(renderer) => {
				this.#loading = false;
				this.#renderer = renderer;
				if (this.#running) this.#look([...this.#mounted.keys()]);
			},
			(error: unknown) => {
				this.#loading = false;
				this.#failedAt = performance.now();
				console.warn("genui: the renderer didn't load; answers keep their code blocks", error);
				if (this.#running) this.#look([...this.#mounted.keys()]);
			},
		);
		return true;
	}

	#tell(): void {
		this.#shown = [...this.#mounted.values()].map(({ shown }) => shown);
		for (const listener of this.#listeners) listener();
	}

	/** Looks again at the fences still being written, only while there are any. */
	#recheck(): void {
		const writing = this.#running && [...this.#mounted.values()].some(({ shown }) => !shown.settled);
		if (!writing) {
			clearInterval(this.#timer);
			this.#timer = undefined;
		} else {
			this.#timer ??= setInterval(
				() => this.#look([...this.#mounted].filter(([, { shown }]) => !shown.settled).map(([block]) => block)),
				RECHECK_MS,
			);
		}
	}
}

/** The code blocks of answers at or below `node`, in order, but those inside a drawing of ours. */
function blocksIn(node: HTMLElement): HTMLElement[] {
	const found = [...node.querySelectorAll<HTMLElement>(CODE_BLOCK)];
	if (node.matches(CODE_BLOCK)) found.unshift(node);
	return found.filter((block) => block.closest(`[${PLACE}]`) === null);
}

/** Hides or shows `block`, and has the text reveal pass over it while hidden. */
function hide(block: HTMLElement, hidden: boolean): void {
	if ((block.style.display === "none") === hidden) return;
	block.style.display = hidden ? "none" : "";
	if (hidden) {
		block.setAttribute("data-reveal", "whole");
		block.setAttribute("data-state", "drawn");
	} else {
		block.setAttribute("data-reveal", "with-next");
		block.removeAttribute("data-state");
	}
}

/** The conversation `block` shows in, from the frames around it. */
function placeOf(block: HTMLElement): FencePlace {
	const frame = block.closest<HTMLElement>("[data-coding-session], [data-transcript-session]");
	return {
		session: frame?.dataset.codingSession ?? frame?.dataset.transcriptSession,
		conversation: block.closest<HTMLElement>("[data-subagents-pane]")?.dataset.subagentsPane,
	};
}

/** Whether `raw` is a whole JSON value. */
function isWhole(raw: string): boolean {
	try {
		JSON.parse(raw);
		return true;
	} catch {
		return false;
	}
}

function same(a: Omit<ShownFence, "id" | "element">, b: Omit<ShownFence, "id" | "element">): boolean {
	return (
		a.fence.id === b.fence.id &&
		a.fence.index === b.fence.index &&
		a.fence.stable === b.fence.stable &&
		a.raw === b.raw &&
		a.settled === b.settled &&
		a.state === b.state &&
		a.why === b.why &&
		a.drawable === b.drawable &&
		a.place.session === b.place.session &&
		a.place.conversation === b.place.conversation
	);
}
