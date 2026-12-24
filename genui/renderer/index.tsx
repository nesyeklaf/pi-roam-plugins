// The renderer: GenUI's own blocks (`original/`) behind the few things Pi Roam's web facet asks of them (`Renderer` in
// `host-api.ts`). Built by `scripts/build.mjs` into `assets/renderer.js`, a script that leaves itself on the page.

import { Component, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import type { FenceProps, GenuiGlobal, Judged, PanelProps, Renderer } from "../host-api.ts";
import { GenuiDraftContext } from "../original/src/client/action-context.ts";
import { ExportableGenuiBlock } from "../original/src/client/artifact/ExportableGenuiBlock.tsx";
import { setGenuiAssets } from "../original/src/client/asset-loader.ts";
import { GenuiSkeleton } from "../original/src/client/blocks/skeleton.tsx";
import { describeFenceFailure, resolveGenuiSpec } from "../original/src/client/fence-render.tsx";
import { FileLinkOpenContext } from "../original/src/client/file-link-context.tsx";
import theme from "../original/src/client/host-theme.module.css";
import { setLocale } from "../original/src/client/i18n/index.ts";
import { fenceStateKey } from "../original/src/client/interaction-store.ts";
import { setGenuiRemoteMedia } from "../original/src/client/media-overrides.ts";
import {
	applyPanelOperation,
	getPanelOperationError,
	getPanelSource,
	getPanelSpec,
	getPanelStateKey,
	subscribePanel,
} from "../original/src/client/panel-store.ts";
import type { GenuiSpec } from "../original/src/client/spec.ts";
import { inferSkeleton } from "../original/src/client/streaming-shape.ts";
import { renderSvgFence } from "../original/src/client/svg-fence.tsx";
import { isCompleteJson } from "../original/src/shared/fence-repair.ts";
import { actText } from "../web/act.ts";
import { interactive } from "./interactive.ts";
import styles from "./renderer.module.css";
import { samples } from "./samples.ts";

// The chrome's words follow Pi's: English. A block's own words are the agent's.
setLocale("en");
setGenuiRemoteMedia(false);

/** The last bodies read, newest last: judging a body and drawing it read it once. */
const read = new Map<string, GenuiSpec | null>();

function specOf(raw: string, settled: boolean): GenuiSpec | null {
	const key = `${settled ? 1 : 0}${raw}`;
	const known = read.get(key);
	if (known !== undefined) return known;
	const spec = resolveGenuiSpec(raw, settled ? { source: { id: "settled", order: [0, 0, 0] } } : {});
	read.set(key, spec);
	if (read.size > 24) read.delete(read.keys().next().value as string);
	return spec;
}

function judge(raw: string, settled: boolean): Judged {
	const spec = specOf(raw, settled);
	if (spec !== null) return { kind: spec.panel === true ? "panel" : "blocks" };
	if (settled) {
		// The guard's words are for the agent too: a person has no schema to look in.
		const why = describeFenceFailure(raw, { settled: true })?.replaceAll("; use a type from COMPONENT_SCHEMAS", "");
		return { kind: "code", why: why ?? null };
	}
	// Being written: whatever it says so far, nothing of it is worth reading as code.
	return raw.trim() === "" || raw.trimStart().startsWith("{") ? { kind: "waiting" } : { kind: "code", why: null };
}

/** The blocks' ground: Pi's tokens as theirs, and which of its two looks the page has. */
function Ground({ children, ...props }: { readonly children: ReactNode } & Pick<FenceProps, "act" | "openFile">) {
	const dark = useDark();
	return (
		<div className={theme.root} data-genui-root="" data-genui-theme={dark ? "dark" : "light"}>
			<FileLinkOpenContext.Provider value={props.openFile}>
				<GenuiDraftContext.Provider
					value={
						props.act === undefined
							? undefined
							: (spec, payload) => {
									const text = actText(spec, payload);
									if (text) props.act?.(text);
								}
					}
				>
					{children}
				</GenuiDraftContext.Provider>
			</FileLinkOpenContext.Provider>
		</div>
	);
}

function Fence(props: FenceProps) {
	const { raw, settled, place, fence, onFailed } = props;
	const spec = props.drawable === "svg" ? null : specOf(raw, settled);
	const drawing = (
		<Ground act={props.act} openFile={props.openFile}>
			{props.drawable === "svg" ? (
				<Boundary onFailed={onFailed}>{renderSvgFence(raw, "svg")}</Boundary>
			) : spec === null ? (
				<GenuiSkeleton {...inferSkeleton(raw)} />
			) : (
				<Boundary onFailed={onFailed}>
					{spec.panel === true ? (
						<PanelNote {...props} spec={spec} />
					) : (
						<ExportableGenuiBlock
							animateEntrance={!settled}
							exportEnabled={settled}
							spec={spec}
							// Only a finished body has a name to keep what the reader did under.
							stateKey={
								settled && place !== undefined
									? fenceStateKey(place, `${fence.id}:${fence.index}`, JSON.stringify(spec))
									: undefined
							}
						/>
					)}
				</Boundary>
			)}
		</Ground>
	);
	if (props.frame === undefined) return drawing;
	const prompt =
		settled && fence.stable !== false && spec !== null && spec.panel !== true && interactive(spec)
			? { source: `${fence.id}:${fence.index}`, revisionInput: raw }
			: undefined;
	return props.frame(drawing, prompt);
}

/** A body for the panel: hands it over once complete, and says so in its place, with the way there. */
function PanelNote({
	spec,
	raw,
	settled,
	place,
	fence: { id, at, index },
	openPanel,
}: FenceProps & { readonly spec: GenuiSpec }) {
	const source = `${id}:${index}`;
	const error = useSyncExternalStore(subscribePanel, () =>
		place === undefined ? null : getPanelOperationError(place, source),
	);
	const [full, setFull] = useState(false);
	useEffect(() => {
		if (!settled || place === undefined || (spec.append === true && !isCompleteJson(raw))) return;
		const status = applyPanelOperation(place, {
			sourceId: source,
			order: [at, 0, index],
			mode: spec.append === true ? "append" : "replace",
			spec,
		});
		setFull(status === "overflow");
	}, [settled, place, raw, spec, source, at, index]);
	// Without a conversation there is no panel: its blocks show here.
	if (place === undefined) return <ExportableGenuiBlock spec={{ ...spec, panel: false }} exportEnabled={false} />;
	return (
		<div className={styles.note} data-genui-panel-note="">
			<span className={styles.noteText}>
				{!settled ? "Updating the panel" : full ? "The panel is full: this wasn’t added" : "Panel updated"}
				{spec.title === undefined ? "" : `: ${spec.title}`}
			</span>
			{openPanel === undefined ? null : (
				<button className={styles.open} onClick={openPanel} type="button">
					Open panel
				</button>
			)}
			{error === null ? null : <span role="alert">{error}</span>}
		</div>
	);
}

function Panel({ place, empty, act, openFile, frame }: PanelProps) {
	const spec = useSyncExternalStore(subscribePanel, () => getPanelSpec(place));
	if (spec === null || spec.items.length === 0) return empty;
	const stateKey = getPanelStateKey(place);
	const drawing = (
		<Ground act={act} openFile={openFile}>
			<Boundary key={stateKey} onFailed={() => {}}>
				<ExportableGenuiBlock spec={spec} stateKey={stateKey} />
			</Boundary>
		</Ground>
	);
	if (frame === undefined) return drawing;
	// The panel combines appends into one form. A new accepted operation must always reveal the new form.
	const source = getPanelSource(place);
	return frame(
		drawing,
		source !== undefined && interactive(spec) ? { source, revisionInput: JSON.stringify(spec) } : undefined,
	);
}

/** Keeps a drawing's error from the page, and tells `onFailed`. */
class Boundary extends Component<
	{ readonly children: ReactNode; readonly onFailed: (error: unknown) => void },
	{ readonly failed: boolean }
> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override componentDidCatch(error: unknown): void {
		this.props.onFailed(error);
	}

	override render(): ReactNode {
		return this.state.failed ? null : this.props.children;
	}
}

/** Whether the page is dark now: the person's choice on `<html>`, else the device's. */
function useDark(): boolean {
	const [dark, setDark] = useState(isDark);
	useEffect(() => {
		const update = () => setDark(isDark());
		const chosen = new MutationObserver(update);
		chosen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
		const device = window.matchMedia("(prefers-color-scheme: dark)");
		device.addEventListener("change", update);
		update();
		return () => {
			chosen.disconnect();
			device.removeEventListener("change", update);
		};
	}, []);
	return dark;
}

function isDark(): boolean {
	const chosen = document.documentElement.dataset.colorScheme;
	if (chosen === "dark" || chosen === "light") return chosen === "dark";
	return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const renderer: Renderer = { setAssets: setGenuiAssets, judge, Fence, Panel, samples };
(globalThis as GenuiGlobal).__superdaoGenui__ = renderer;
