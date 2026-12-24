// The coding app's rail with two tabs: Threads, and the project tree and whatever else plugins add to the rail.
// Replacing `RailView` replaces its "+ New" as well, so that is drawn here too.
import { Button, Heading, IconButton, Stack, Tabs } from "@earendil-works/elanor-react";
import { type KindName, oneOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	Menu,
	MoreHorizIcon,
	useLinks,
	useMessages,
	useMessageText,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection, RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { useCallback, useMemo, useState } from "react";
import { useLastProject } from "./last-project.ts";
import { useMarksForMenus } from "./marks-held.ts";
import { messages } from "./messages.ts";
import { SnoozeSheet } from "./snooze-sheet.tsx";
import styles from "./threads.module.css";
import { Threads } from "./threads.tsx";
import { threadsWeb } from "./web-plugin.ts";

const VIEWS = ["threads", "tree"] as const;
type View = (typeof VIEWS)[number];

/** The view the person chose on this device. */
const Shown = threadsWeb.pageSlot<View>("view", {
	initial: "threads",
	stored: { version: 1, schema: oneOf(...VIEWS) },
});

export function ThreadsRail({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const [view, setView] = usePageSlot(Shown);
	const { root, sections } = model;
	const [first, ...others] = sections
		.filter(({ slot }) => slot === "header")
		.map(({ part, component: Section }) => <Section key={part} model={model} root={root} />);
	useMarksForMenus();
	return (
		<nav aria-label={t("rail")} className={styles.rail} data-coding-rail={root}>
			<Stack align="stretch" className={styles.actions} data-coding-rail-actions="" direction="row">
				{first}
				<New model={model} />
				{others}
			</Stack>
			<Tabs.Root className={styles.views} onValueChange={(next: View) => setView(next)} value={view}>
				<Tabs.List aria-label={t("view")} className={styles.tabs}>
					{VIEWS.map((each) => (
						<Tabs.Tab className={styles.tab} key={each} value={each}>
							{t(each)}
						</Tabs.Tab>
					))}
					<Tabs.Indicator className={styles.indicator} />
				</Tabs.List>
				{/* Its rows take the focus, so the panel itself is no stop for Tab. */}
				<Tabs.Panel
					className={styles.browse}
					data-coding-browse=""
					render={<Stack align="stretch" gap="small" />}
					tabIndex={-1}
					value={view}
				>
					{view === "threads" ? (
						<Threads model={model} />
					) : (
						sections.map((section) =>
							section.slot === "body" ? <Body key={section.part} model={model} section={section} /> : null,
						)
					)}
				</Tabs.Panel>
			</Tabs.Root>
			<SnoozeSheet />
		</nav>
	);
}

/** A body section as the built-in rail draws it. */
function Body({ section, model }: { readonly section: CodingRailSection; readonly model: RailModel }) {
	const text = useMessageText();
	const { part, title, component: Section } = section;
	return (
		<section className={styles.section} data-coding-section={part}>
			{title === undefined ? null : (
				<Heading className={styles.sectionTitle} level={3} size={6}>
					{text(title)}
				</Heading>
			)}
			<Section model={model} root={model.root} />
		</section>
	);
}

/**
 * "+ New": the start screen, at the project of the person's last session or else at the root; where neither makes
 * sessions, the add sheet, which its ⋯ opens anywhere.
 */
function New({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const { root } = model;
	const links = useLinks();
	const answer = model.source.useFacts(root);
	const facts = answer.kind === "ready" ? answer.value : undefined;
	const last = useLastProject(root);
	const lastAnswer = model.source.useFacts(last);
	const lastFacts = lastAnswer.kind === "ready" ? lastAnswer.value : undefined;
	const [adding, setAdding] = useState(false);
	// The start screen has no public link: `~new/<place>` is the coding app's own address for it.
	const start = useCallback(
		(place: WorkspaceId) =>
			links.open({ kind: "workspace", workspace: root }, { kind: "piece", piece: ["~new", place] }),
		[links, root],
	);
	const instead = useMemo(
		() => new Map<KindName, (place: WorkspaceId) => void>([[SessionWorkspace.name, start]]),
		[start],
	);
	if (!model.offersAny(facts)) return null;
	const startsAt = lastFacts?.makes.includes(SessionWorkspace.name)
		? last
		: facts?.makes.includes(SessionWorkspace.name)
			? root
			: undefined;
	return (
		<Stack align="center" className={styles.new} direction="row">
			<Button
				className={styles.newButton}
				data-coding-new=""
				hierarchy="tertiary"
				iconStart={<AddIcon />}
				onClick={() => (startsAt === undefined ? setAdding(true) : start(startsAt))}
			>
				{t("new")}
			</Button>
			<Menu.Root>
				<Menu.Trigger render={<IconButton aria-label={t("newMore")} density="compact" hierarchy="tertiary" />}>
					<MoreHorizIcon />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="end" sideOffset={4}>
						<Menu.Popup>
							<Menu.Item closeOnClick icon={<AddIcon />} onClick={() => setAdding(true)}>
								{t("newAny")}
							</Menu.Item>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{adding ? (
				<AddThing
					instead={instead}
					onAdded={() => setAdding(false)}
					onClose={() => setAdding(false)}
					opens
					workspace={root}
				/>
			) : null}
		</Stack>
	);
}
