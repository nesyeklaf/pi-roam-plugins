// What the plugin's web facet and its renderer (`renderer/`, built into `assets/renderer.js`) agree on: types only. The
// facet is small and on every page; the renderer, with every block, is fetched when a page first shows one.

import type { ComponentType, ReactNode } from "react";

/** The host modules the renderer is built against and gets from the page: one React, one Elanor. */
export const HOST_MODULES = [
	"react",
	"react/jsx-runtime",
	"react-dom",
	"react-dom/client",
	"@earendil-works/elanor-markdown/react",
] as const;

/** Where the facet leaves the host modules, and where the renderer's script leaves itself. */
export type GenuiGlobal = {
	__superdaoGenuiHost__?: Readonly<Record<(typeof HOST_MODULES)[number], unknown>>;
	__superdaoGenui__?: Renderer;
};

/** What a fence's body is now: blocks to draw, a placeholder in the shape of the first, or code to leave as it is. */
export type Judged =
	| { readonly kind: "blocks" }
	| { readonly kind: "panel" }
	| { readonly kind: "waiting" }
	/** Left as code; `why` in words, for a finished body that can't be drawn. */
	| { readonly kind: "code"; readonly why: string | null };

/** A readable draft for review. No protocol, action name or identifiers. */
export type Act = (text: string) => void;

/** Only the host holds personal state. Revision input stays on this page. */
export type Prompt = { readonly source: string; readonly revisionInput: string };

/** What a fence is drawn with. */
export type FenceProps = {
	/** `svg`: the body is an SVG picture, not components. */
	readonly drawable: "dsh-ui" | "svg";
	/** The body between the fence's marks. */
	readonly raw: string;
	/** Whether the body is complete. */
	readonly settled: boolean;
	/** The conversation, for the panel and what the reader did in a block; none: neither is kept. */
	readonly place: string | undefined;
	/** The fence in its conversation: the answer's key and its place in it. */
	readonly fence: { readonly id: string; readonly at: number; readonly index: number; readonly stable?: boolean };
	/** The host wraps the drawing outside all controls, even while the prompt is still being written. */
	readonly frame?: (drawing: ReactNode, prompt?: Prompt) => ReactNode;
	/** Drafts a reply for review; none for the gallery. */
	readonly act: Act | undefined;
	/** Opens a file of the session. */
	readonly openFile: ((path: string, line: number | undefined, origin: Element) => void) | undefined;
	/** Opens the session's panel beside the transcript. */
	readonly openPanel: (() => void) | undefined;
	/** The drawing threw: show the code again. */
	readonly onFailed: (error: unknown) => void;
};

/** What the panel is drawn with. */
export type PanelProps = Pick<FenceProps, "act" | "openFile" | "frame"> & {
	readonly place: string;
	/** Shown while the conversation's panel holds nothing. */
	readonly empty: ReactNode;
};

/** One entry of the component gallery: a component's name and an example of it. */
export type Sample = { readonly name: string; readonly raw: string };

/** The renderer, as its script leaves it. */
export type Renderer = {
	/** Set before anything is drawn: the addresses of the heavy engines' files, by name. */
	readonly setAssets: (urls: Readonly<Record<string, string>>) => void;
	readonly judge: (raw: string, settled: boolean) => Judged;
	readonly Fence: ComponentType<FenceProps>;
	readonly Panel: ComponentType<PanelProps>;
	readonly samples: () => readonly Sample[];
};
