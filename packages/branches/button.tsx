// The branch button in the composer's row: on the start screen for the session about to start, in a session for where
// it works.

import { Popover } from "@earendil-works/elanor-react";
import { lastName, type MessageData, type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { createPortal, FolderIcon, useAction, useHeld, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./branches.module.css";
import { useMove } from "./location-command.tsx";
import { type Chosen, chosen, notMoved, startScreen } from "./page-state.ts";
import { type Act, BranchList, ChangeFolder, Current, Waiting } from "./panel.tsx";
import { Checkout, type Choice, Draft, type Look, messages, Repository, released } from "./plugin.ts";

const NOTHING = [] as const;
const STATUS = ["status"] as const;

/** Draws the button in the composer's row, left of the model picker (its `order`), from the slot below it. */
export function BranchButton({ where }: ComposerButtonProps) {
	const marker = useRef<HTMLSpanElement>(null);
	const [row, setRow] = useState<Element | null>();
	useLayoutEffect(() => {
		const composer = marker.current?.closest("[data-composer-below]")?.parentElement;
		setRow(composer?.querySelector("[data-composer-footer]") ?? null);
	}, []);
	const button = where.session === undefined ? <OnStart /> : <InSession session={sessionOf(where.session)} />;
	// The marker goes once the row is known: the slot below takes room for whatever it holds.
	if (row === undefined) return <span hidden ref={marker} />;
	return row === null ? button : createPortal(button, row);
}

type Found =
	| { readonly kind: "loading" }
	/** No repository known here, or none this person may see: the button stays away. */
	| { readonly kind: "none" }
	| { readonly kind: "failed"; readonly why: string }
	| { readonly kind: "ready"; readonly look: Look };

/** The repository at a location, read again by `again`; the last answer for the same folder shows meanwhile. */
function useRepository(workspace: Parameters<typeof sessionOf>[0] | undefined, at: Location | undefined) {
	const held = useHeld(Repository, workspace && at ? { workspace, machine: at.machine } : undefined, NOTHING);
	const read = held.kind === "ready" ? held.held.plain?.look : undefined;
	const { overlap } = useAction();
	const [asked, setAsked] = useState(0);
	const [answer, setAnswer] = useState<{ readonly of: string; readonly found: Found }>();
	const folder = at?.folder;
	const of = `${workspace} ${at?.machine} ${folder}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `asked` asks again.
	useEffect(() => {
		if (!read || folder === undefined) return;
		let current = true;
		void overlap((ctx) => read({ folder }, ctx)).then((result) => {
			if (!current) return;
			setAnswer({
				of,
				found:
					result.kind === "failed"
						? { kind: "failed", why: result.error }
						: result.value === null
							? { kind: "none" }
							: { kind: "ready", look: result.value },
			});
		});
		return () => {
			current = false;
		};
	}, [read, folder, of, overlap, asked]);
	const again = useCallback(() => setAsked((count) => count + 1), []);
	useEffect(() => {
		// The agent or a terminal may have changed the branch meanwhile.
		addEventListener("focus", again);
		return () => removeEventListener("focus", again);
	}, [again]);
	const found: Found =
		at === undefined || held.kind === "unavailable"
			? { kind: "none" }
			: answer?.of === of
				? answer.found
				: // Shown while it loads only in place of another repository: outside one it would come, push its neighbours
					// aside and go again.
					{ kind: answer?.found.kind === "ready" ? "loading" : "none" };
	/** Known to be no repository, rather than not looked at yet. */
	const outside = found.kind === "none" && (held.kind === "unavailable" || answer?.of === of);
	return { found, outside, again };
}

function OnStart() {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const screen = startScreen.use();
	const kept = chosen.use();
	const at = screen?.value?.kind === "folder" ? screen.value.location : undefined;
	const { found, again } = useRepository(screen?.workspace, at);
	// One draft per start screen; a choice left on an earlier one goes on under its own.
	const [fresh] = useState(() => crypto.randomUUID());
	const draft = useHeld(Draft, { draft: kept?.draft ?? fresh }, NOTHING);
	const plain = draft.kind === "ready" ? draft.held.plain : undefined;
	const action = useAction();
	if (!screen || !at || found.kind === "none") return null;

	const mine =
		kept?.workspace === screen.workspace && kept.machine === at.machine && kept.folder === at.folder
			? kept.choice
			: undefined;
	const look = found.kind === "ready" ? found.look : undefined;

	async function choose(choice: Choice | undefined) {
		if (!plain?.save || !plain.drop || !screen || !at) return;
		const { save, drop } = plain;
		const next: Chosen | undefined = choice && {
			draft: kept?.draft ?? fresh,
			workspace: screen.workspace,
			machine: at.machine,
			folder: at.folder,
			choice,
		};
		const result = await action.run((ctx) =>
			choice ? save({ workspace: screen.workspace, ...at, choice }, ctx) : drop(ctx),
		);
		if (result.kind !== "done") return;
		// Shown once the server has it: a session sent from here on is held for it.
		chosen.set(next);
		popup.onOpenChange(false);
	}

	return (
		<Chip
			branch={mine?.branch ?? look?.branch}
			failed={found.kind === "failed"}
			linked={mine ? mine.where === "worktree" : (look?.linked ?? false)}
			loading={found.kind === "loading"}
			onOpen={again}
			popup={popup}
			state={mine ? "chosen" : "current"}
		>
			{found.kind === "failed" ? (
				<p className={styles.error}>{t("unreadable", found.why)}</p>
			) : look ? (
				<BranchList
					key={mine && `${mine.where} ${mine.branch}`}
					choice={mine}
					disabled={!plain || action.pending}
					error={action.error}
					look={look}
					note={t("onSend")}
					onChoose={choose}
				/>
			) : (
				<p className={styles.quiet}>{t("checking")}</p>
			)}
		</Chip>
	);
}

function InSession({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const { onOpenChange } = popup;
	const where = useConversationLocation(session, undefined);
	const at = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	const { found, outside, again } = useRepository(session, at);
	const move = useMove(session);
	const openMenu = useOpenCommandMenu();
	const held = useHeld(Checkout, { session }, STATUS);
	const checkout = held.kind === "ready" ? held.held : undefined;
	const status = checkout?.data.status;
	const configure = checkout?.can.configure;
	const action = useAction();
	const linking = useLink(session);
	const [other, setOther] = useState(false);
	const [act, setAct] = useState<Act>();
	/** While this page's own change runs, its panel stays: a refusal is read where the change was asked for. */
	const [changing, setChanging] = useState(false);
	const refusal = notMoved.use();
	const why = refusal?.session === session ? refusal.why : undefined;

	const asks = !linking && (status?.kind === "ask" || status?.kind === "failed");
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new status shows a changed repository.
	useEffect(() => {
		again();
		setOther(false);
	}, [status, again]);
	useEffect(() => {
		if (asks || why !== undefined) onOpenChange(true);
	}, [asks, why, onOpenChange]);

	const look = found.kind === "ready" ? found.look : undefined;
	const waits = status !== undefined && !released(status);
	const changeFolder =
		move &&
		openMenu &&
		(() => {
			onOpenChange(false);
			openMenu({ title: t("location"), page: move.page });
		});
	if (!waits && why === undefined && (found.kind === "none" || !checkout))
		return outside && at && changeFolder ? (
			<button
				aria-label={`${t("folder")} ${at.folder}`}
				className={styles.chip}
				data-branches-folder=""
				onClick={changeFolder}
				title={at.folder}
				type="button"
			>
				<FolderIcon />
				<span className={styles.name}>{lastName(at.folder)}</span>
			</button>
		) : null;

	const run = async (call: Parameters<typeof action.run>[0]) => {
		setChanging(!waits);
		const result = await action.run(call);
		setChanging(false);
		if (result.kind === "done") {
			setAct(undefined);
			onOpenChange(false);
			again();
		}
	};
	const words = (said: MessageData | string) => (typeof said === "string" ? said : t.render(said));

	let content: ReactNode;
	if (why !== undefined)
		content = (
			<>
				<p className={styles.error}>{words(why)}</p>
				{changeFolder ? <ChangeFolder onClick={changeFolder} /> : null}
			</>
		);
	else if (status && waits && !other && !changing)
		content = (
			<Waiting
				disabled={action.pending || linking}
				error={action.error}
				onOther={look && (() => setOther(true))}
				onSettle={configure && ((use) => void run((ctx) => configure.settle({ use }, ctx)))}
				status={
					linking && status.kind === "ask" ? { kind: "working", what: "start", choice: status.choice } : status
				}
			/>
		);
	else if (found.kind === "failed")
		content = (
			<>
				<p className={styles.error}>{t("unreadable", found.why)}</p>
				{changeFolder ? <ChangeFolder onClick={changeFolder} /> : null}
			</>
		);
	else if (!look) content = <p className={styles.quiet}>{t("checking")}</p>;
	else if (!configure) content = <p className={styles.quiet}>{t("readOnly")}</p>;
	else {
		const list = (
			<BranchList
				// A panel opened again while it still closes starts afresh once the branch is another.
				key={`${look.root} ${look.branch}`}
				choice={undefined}
				disabled={action.pending}
				error={action.error}
				look={look}
				onChoose={(choice) => {
					if (asks) void run((ctx) => configure.settle({ use: choice ?? "folder" }, ctx));
					else if (choice) void run((ctx) => configure.change(choice, ctx));
					else onOpenChange(false);
				}}
			/>
		);
		content = asks ? (
			list
		) : (
			<Current
				disabled={action.pending}
				error={action.error}
				look={look}
				onFolder={changeFolder}
				onRemove={() => void run((ctx) => configure.remove(ctx))}
				open={act}
				setOpen={setAct}
				onRename={(to) => void run((ctx) => configure.rename({ from: look.branch, to }, ctx))}
			>
				{list}
			</Current>
		);
	}

	return (
		<Chip
			branch={status && "choice" in status && waits ? status.choice.branch : look?.branch}
			failed={found.kind === "failed"}
			linked={look?.linked ?? false}
			loading={found.kind === "loading"}
			onClose={() => {
				setAct(undefined);
				if (why !== undefined) notMoved.set(undefined);
			}}
			onOpen={again}
			popup={popup}
			state={asks ? "asks" : waits || action.pending ? "working" : "current"}
		>
			{content}
		</Chip>
	);
}

/** Hands a choice of this page's start screen to the session it was made for; whether it is on its way. */
function useLink(session: SessionId): boolean {
	const kept = chosen.use();
	const draft = useHeld(Draft, kept && { draft: kept.draft }, NOTHING);
	const link = draft.kind === "ready" ? draft.held.plain?.link : undefined;
	const { overlap } = useAction();
	const [refused, setRefused] = useState<string>();
	const tried = useRef<string>(undefined);
	const key = kept && `${kept.draft} ${session}`;
	useEffect(() => {
		if (!link || key === undefined || tried.current === key) return;
		tried.current = key;
		void overlap((ctx) => link({ session }, ctx)).then((result) => {
			// Another session: the choice stays with the start screen.
			if (result.kind === "done" && result.value) chosen.set(undefined);
			else setRefused(key);
		});
	}, [link, key, session, overlap]);
	const lost = draft.kind === "unavailable" || draft.kind === "failed";
	return key !== undefined && refused !== key && !lost;
}

function Chip({
	branch,
	linked,
	loading,
	failed,
	state,
	popup,
	onOpen,
	onClose,
	children,
}: {
	readonly branch: string | undefined;
	readonly linked: boolean;
	readonly loading: boolean;
	readonly failed: boolean;
	readonly state: "current" | "chosen" | "working" | "asks";
	readonly popup: ReturnType<typeof usePopup>;
	readonly onOpen: () => void;
	readonly onClose?: () => void;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const name = state === "asks" ? t("askTitle") : branch === undefined ? (loading ? "…" : t("title")) : branch;
	const shown = name || t("detached");
	const place = t(linked ? "worktree" : "repository");
	return (
		<Popover.Root
			{...popup}
			onOpenChange={(open) => {
				popup.onOpenChange(open);
				if (open) onOpen();
				else onClose?.();
			}}
		>
			<Popover.Trigger
				aria-label={`${t("title")}: ${shown}, ${place}`}
				className={styles.chip}
				data-branches=""
				data-branch={branch}
				data-failed={failed || undefined}
				data-linked={linked || undefined}
				data-state={state}
				title={`${shown} · ${place}`}
			>
				<BranchIcon linked={linked} />
				<span className={styles.name}>{shown}</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" collisionPadding={8} sideOffset={8}>
					<Popover.Popup aria-label={t("title")} className={styles.popup} data-branches-panel="">
						{children}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** A branch, with a second line of work beside it for a worktree. */
const BranchIcon = ({ linked }: { readonly linked: boolean }) => (
	<svg
		aria-hidden="true"
		fill="none"
		height={14}
		stroke="currentColor"
		strokeLinecap="round"
		strokeLinejoin="round"
		strokeWidth="2"
		viewBox="0 0 24 24"
		width={14}
	>
		<path
			d={
				linked
					? "M3 5h8v6H3zM13 13h8v6h-8zM7 11v5h6"
					: "M6 9v12M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9a9 9 0 0 1-9 9H6"
			}
		/>
	</svg>
);
