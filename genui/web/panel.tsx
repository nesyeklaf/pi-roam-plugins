// The agent's panel: a view of a session's area holding what the agent put there with `"panel": true`, updated in place
// as it works. What it holds is kept on this device with the conversation. The gallery of every component lives here
// too, a press away.

import { Button, EmptyState } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, type RouteShape, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { FileLinkingContext, FileLinks } from "@earendil-works/pi-roam/v1/web/files";
import type { SideCommandsProps, SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useContext, useEffect, useState } from "react";
import type { Renderer } from "../host-api.ts";
import { messages } from "../messages.ts";
import { provideBeside, useBeside, useConversation } from "./conversation.ts";
import { DismissedList, PromptFrame } from "./dismissal.tsx";
import styles from "./genui.module.css";
import { loadRenderer } from "./renderer.ts";

/** What the view shows: the panel, or the gallery. */
export type PanelShows = "gallery" | undefined;

/** The panel's view of a session's area. */
export const PanelPane = plugin("superdao.genui").sidePart<PanelShows>("panel");

/** Its piece of the address: nothing, or `gallery`. */
export const panelRoute: RouteShape<PanelShows> = {
	parse: ([first, ...inner]) =>
		first === undefined
			? { value: undefined, inner: [] }
			: first === "gallery"
				? { value: "gallery", inner }
				: undefined,
	format: (shows) => (shows === undefined ? [] : [shows]),
};

/** The view (see the file's head). */
export function PanelView({ session, route }: SidePartProps<PanelShows>) {
	const { t } = useMessages(messages);
	const { renderer, failed } = useRenderer();
	const gallery = route.value === "gallery";
	// A phone's area draws a view to its edges: the room around it is the view's own there.
	const narrow = useNarrowViewport();
	return (
		<div
			className={narrow ? `${styles.pane} ${styles.narrow}` : styles.pane}
			data-genui-panel={gallery ? "gallery" : "panel"}
		>
			{failed ? (
				<EmptyState.Root>{t("panelFailed")}</EmptyState.Root>
			) : renderer === undefined ? null : gallery ? (
				<Gallery onBack={() => route.go(undefined)} renderer={renderer} />
			) : (
				<Panel onGallery={() => route.go("gallery")} renderer={renderer} session={session} />
			)}
			{!gallery && <DismissedList session={session} />}
		</div>
	);
}

function Panel(props: { readonly renderer: Renderer; readonly session: SessionId; readonly onGallery: () => void }) {
	const { t } = useMessages(messages);
	const { renderer, session, onGallery } = props;
	const { key, act, shown, feedback } = useConversation(session, undefined);
	const beside = useBeside(session);
	if (key === undefined) return null;
	return (
		<renderer.Panel
			act={act}
			frame={(drawing, prompt) => (
				<PromptFrame session={session} conversation={shown} prompt={prompt}>
					{drawing}
					{feedback}
				</PromptFrame>
			)}
			empty={
				<EmptyState.Root>
					<EmptyState.Title level={2}>{t("panelEmpty")}</EmptyState.Title>
					<EmptyState.Description>{t("panelEmptyLine")}</EmptyState.Description>
					<EmptyState.Actions>
						<Button onClick={onGallery}>{t("showGallery")}</Button>
					</EmptyState.Actions>
				</EmptyState.Root>
			}
			openFile={beside?.openFile}
			place={key}
		/>
	);
}

/** Every component with an example, drawn as an answer's would be; its buttons send nothing. */
function Gallery({ renderer, onBack }: { readonly renderer: Renderer; readonly onBack: () => void }) {
	const { t } = useMessages(messages);
	const [samples] = useState(renderer.samples);
	return (
		<>
			<Button onClick={onBack}>{t("hideGallery")}</Button>
			{samples.map(({ name, raw }) => (
				<section className={styles.sample} data-genui-sample={name} key={name}>
					<h2 className={styles.sampleName}>{name}</h2>
					<renderer.Fence
						act={undefined}
						drawable="dsh-ui"
						fence={{ id: name, at: 0, index: 0 }}
						onFailed={() => {}}
						openFile={undefined}
						openPanel={undefined}
						place={undefined}
						raw={raw}
						settled={true}
					/>
				</section>
			))}
		</>
	);
}

/** The renderer, loaded with the view. */
function useRenderer(): { readonly renderer: Renderer | undefined; readonly failed: boolean } {
	const [state, setState] = useState<{ readonly renderer: Renderer | undefined; readonly failed: boolean }>({
		renderer: undefined,
		failed: false,
	});
	useEffect(() => {
		let on = true;
		loadRenderer().then(
			(renderer) => on && setState({ renderer, failed: false }),
			() => on && setState({ renderer: undefined, failed: true }),
		);
		return () => {
			on = false;
		};
	}, []);
	return state;
}

/** Mounted with a session's area: lets the blocks of its transcript open the panel and its files beside them. */
export function PanelCommands({ session, open }: SideCommandsProps<PanelShows>) {
	return (
		<FileLinks session={session}>
			<BesideBlocks open={open} session={session} />
		</FileLinks>
	);
}

function BesideBlocks({ session, open }: Pick<SideCommandsProps<PanelShows>, "session" | "open">) {
	const linking = useContext(FileLinkingContext);
	useEffect(
		() =>
			provideBeside(session, {
				openPanel: () => open(undefined),
				openFile: linking?.open,
			}),
		[session, open, linking],
	);
	return null;
}
