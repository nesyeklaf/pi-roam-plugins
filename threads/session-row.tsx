// A session's row, two lines as T3 Code draws a thread: its name and status, then its machine, project and pull
// requests. Under a pointer Snooze and Settle take the status's place.
//
// The first line is Pi Roam's own `RailRowView`, so opening, renaming, dragging, the right-click menu and the focus
// after a move stay the coding app's; `session-row.module.css` stretches its link over the whole row and hides the
// end it draws (its time and, with a pointer, its ⋯).
import { Button, IconButton, SideNavigation } from "@earendil-works/elanor-react";
import { type Context, type SelectionRow, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	CheckIcon,
	CloseIcon,
	ErrorLine,
	InboxIcon,
	KeyboardArrowDownIcon,
	Popover,
	TaskAltIcon,
	useAction,
	useMessages,
	usePopup,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { markOf, reasonOf, TimeAgo, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type CSSProperties, memo, useMemo } from "react";
import { askAfterMenu } from "./asking.ts";
import { giveBack, settle, snooze } from "./filing.ts";
import { filingOf, type Group, type Prompt } from "./grouping.ts";
import { ClockIcon, LaptopIcon, ServerIcon } from "./icons.tsx";
import { leadingEmoji } from "./leading-emoji.ts";
import { heldMarks } from "./marks-held.ts";
import { messages } from "./messages.ts";
import { endOf, wakeLabel } from "./presets.ts";
import { hue, initials } from "./project-badge.ts";
import { PullLinks } from "./pull-links.tsx";
import { railRowOf } from "./rail-rows.ts";
import styles from "./session-row.module.css";
import { language } from "./snooze-choices.ts";
import { SnoozeMenu } from "./snooze-menu.tsx";
import type { Dismiss } from "./use-waiting.ts";

type Row = SelectionRow<WorkspaceId>;

/** The machines' names, and which of them Pi Roam itself runs on. */
export type Machines = { readonly names: ReadonlyMap<string, string>; readonly here: ReadonlySet<string> };

export function useMachineNames(root: WorkspaceId): Machines {
	const machines = useMachines(root);
	const devices = useThings(root, { kind: ThisDevice });
	const named = machines.kind === "ready" ? machines.rows : undefined;
	const here = devices.kind === "ready" ? devices.rows : undefined;
	return useMemo(
		() => ({
			names: new Map(named?.map(({ machine, name }) => [machine, name])),
			here: new Set(here?.map(({ thing }) => thing)),
		}),
		[named, here],
	);
}

/** One row, made again only when what it shows changes. */
export const SessionRow = memo(function SessionRow({
	model,
	machines,
	row,
	group,
	requests,
	dismiss,
	busy,
}: {
	readonly model: RailModel;
	readonly machines: Machines;
	readonly row: Row;
	readonly group: Group;
	readonly requests: readonly Prompt[] | undefined;
	readonly dismiss: Dismiss | undefined;
	readonly busy: boolean;
}) {
	const railRow = useMemo(() => railRowOf(row), [row]);
	const action = useAction();
	const run = (work: (ctx: Context) => Promise<void>) => void action.run(work);
	return (
		<SideNavigation.Item>
			<div className={styles.row} data-threads-row={row.row}>
				<div className={styles.main}>
					<RailRowView model={model} row={railRow} />
				</div>
				<span className={styles.status}>
					<Status asks={requests !== undefined} group={group} row={row} />
				</span>
				<span className={styles.quick}>
					<Quick busy={action.pending} group={group} row={row} run={run} />
				</span>
				{requests && dismiss && group !== "snoozed" ? (
					<Requests requests={requests} dismiss={dismiss} busy={busy} name={row.name} />
				) : null}
				<div className={styles.about}>
					<Place machines={machines} model={model} row={row} />
					<PullLinks session={sessionOf(row.row)} />
				</div>
			</div>
			<ErrorLine text={action.error} />
		</SideNavigation.Item>
	);
});

/** A single × or a disclosure, never a one-click bulk action. The buttons sit above the row's stretched link. */
function Requests({
	requests,
	dismiss,
	busy,
	name,
}: {
	readonly requests: readonly Prompt[];
	readonly dismiss: Dismiss;
	readonly busy: boolean;
	readonly name: string;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const button = ({ request, label }: Prompt) => (
		<IconButton
			aria-label={t("dismissRequest", label)}
			title={t("dismissRequest", label)}
			className={styles.requestButton}
			density="compact"
			disabled={busy}
			hierarchy="tertiary"
			onClick={() => dismiss([request])}
		>
			<CloseIcon />
		</IconButton>
	);
	if (requests.length === 1) return button(requests[0]);
	const label = t("requests", name, requests.length);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<Button
						aria-label={label}
						title={label}
						density="compact"
						hierarchy="tertiary"
						className={styles.requestButton}
					/>
				}
			>
				{requests.length}
				<KeyboardArrowDownIcon />
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="right" sideOffset={4}>
					<Popover.Popup aria-label={label} className={styles.requests}>
						<ol>
							{requests.map((prompt) => (
								<li key={prompt.request}>
									<span>{prompt.label}</span>
									{button(prompt)}
								</li>
							))}
						</ol>
						<Button
							density="compact"
							hierarchy="tertiary"
							disabled={busy}
							onClick={() => dismiss(requests.map(({ request }) => request))}
						>
							{t("dismissAll")}
						</Button>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** What the session is at, or how long ago it last was at something. */
function Status({ row, group, asks }: { readonly row: Row; readonly group: Group; readonly asks: boolean }) {
	const { t } = useMessages(messages);
	if (group === "snoozed") {
		const at = wakeLabel(filingOf(row).until, Date.now(), language());
		return (
			<span className={styles.word} title={at === undefined ? t("wakesNever") : t("wakesAt", at)}>
				<ClockIcon />
				{at}
			</span>
		);
	}
	if (asks)
		return (
			<span className={styles.word} data-tone="warning">
				{t("needsYou")}
			</span>
		);
	switch (markOf(row)) {
		case "failed":
			return (
				<span className={styles.word} data-tone="negative" title={reasonOf(row)}>
					{t("failed")}
				</span>
			);
		case "working":
			return (
				<span className={styles.word} data-tone="information">
					{t("working")}
				</span>
			);
		case "unread":
			return (
				<span className={styles.word} data-tone="positive">
					<TaskAltIcon />
					{t("done")}
				</span>
			);
		case "idle":
			return <TimeAgo at={row.touchedAt} className={styles.word} />;
	}
}

type QuickProps = {
	readonly row: Row;
	readonly group: Group;
	readonly busy: boolean;
	readonly run: (work: (ctx: Context) => Promise<void>) => void;
};

/** The buttons under a pointer: Snooze and Settle, or the way back from either. Settle waits for a run to end. */
function Quick({ row, group, busy, run }: QuickProps) {
	const { t } = useMessages(messages);
	const session = row.row;
	const failed = row.attention === "failed";
	if (group === "snoozed" || group === "settled")
		return (
			<Button
				className={styles.button}
				density="compact"
				disabled={busy}
				hierarchy="tertiary"
				iconStart={<InboxIcon />}
				onClick={() => run((ctx) => giveBack(heldMarks(), session, Date.now(), ctx))}
			>
				{t(group === "snoozed" ? "wake" : "unsettle")}
			</Button>
		);
	return (
		<>
			<SnoozeMenu
				busy={busy}
				choose={(time) => run((ctx) => snooze(heldMarks(), session, failed, endOf(time, Date.now()), ctx))}
				className={styles.button}
				custom={() => askAfterMenu({ session, name: row.name, failed, custom: true })}
				name={row.name}
			/>
			{row.attention === "working" ? null : (
				<Button
					aria-label={t("settleNow", row.name)}
					className={styles.button}
					density="compact"
					disabled={busy}
					hierarchy="tertiary"
					iconStart={<CheckIcon />}
					onClick={() => run((ctx) => settle(heldMarks(), session, row, ctx))}
				>
					{t("settle")}
				</Button>
			)}
		</>
	);
}

/** Where the session runs and what for: its machine, then its project (outside one, its own folder's name). */
function Place({
	row,
	model,
	machines,
}: {
	readonly row: Row;
	readonly model: RailModel;
	readonly machines: Machines;
}) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(sessionOf(row.row), undefined);
	const parent = model.source.useName(row.parent);
	const location = where.kind === "ready" ? where.chosen : null;
	// A session made without a folder works in a scratch folder named by its id.
	const folder = location?.folder.split(/[/\\]/).findLast((part) => part !== "");
	const own = folder === undefined || folder === row.row ? undefined : folder;
	const project = row.parent === model.root ? own : parent.kind === "ready" ? parent.value : undefined;
	const lead = project === undefined ? undefined : leadingEmoji(project);
	const machine = location === null ? undefined : (machines.names.get(location.machine) ?? t("otherMachine"));
	return (
		<>
			{location === null || machine === undefined ? null : (
				<span aria-label={machine} className={styles.machine} role="img" title={machine}>
					{leadingEmoji(machine)?.emoji ?? (machines.here.has(location.machine) ? <LaptopIcon /> : <ServerIcon />)}
				</span>
			)}
			{project === undefined ? null : lead !== undefined ? (
				<span aria-hidden className={styles.emoji}>
					{lead.emoji}
				</span>
			) : (
				<span aria-hidden className={styles.badge} style={{ "--project-hue": hue(project) } as CSSProperties}>
					{initials(project)}
				</span>
			)}
			<span className={styles.project} title={location?.folder}>
				{lead?.rest ?? project ?? (row.parent === model.root && where.kind === "ready" ? t("noProject") : "")}
			</span>
		</>
	);
}
