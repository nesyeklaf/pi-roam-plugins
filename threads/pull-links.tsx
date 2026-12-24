// A session's pull requests at its row's end: one by its number, several as how many, listed under a pointer or a
// press. While the page shows them it asks the server to read those that are due again.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Popover, useAction, useHeld, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { type Pull, type PullState, SessionPulls } from "./contract.ts";
import { PullIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { dueAt } from "./pulls.ts";
import styles from "./session-row.module.css";

const READ = ["pulls"] as const;
const NONE: readonly Pull[] = [];
const MINUTE = 60_000;

function usePulls(session: SessionId): readonly Pull[] {
	const hold = useHeld(SessionPulls, { session }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const pulls = held?.data.pulls.rows ?? NONE;
	const { overlap } = useAction(held);
	useEffect(() => {
		const next = Math.min(...pulls.map(dueAt));
		if (held === undefined || next === Number.POSITIVE_INFINITY) return;
		const look = () => {
			if (document.visibilityState === "visible" && next <= Date.now())
				void overlap((ctx) => held.plain.refresh({}, ctx));
		};
		look();
		const timer = setInterval(look, MINUTE);
		document.addEventListener("visibilitychange", look);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", look);
		};
	}, [held, overlap, pulls]);
	return pulls;
}

/** What the badge of several shows: anything open first, as that is what is left to do. */
const RANK: readonly PullState[] = ["open", "draft", "merged", "closed"];

export function PullLinks({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const pulls = usePulls(session);
	const [first] = pulls;
	if (first === undefined) return null;
	if (pulls.length === 1) return <PullLink className={styles.pull} pull={first} short />;
	const state = RANK.find((each) => pulls.some((pull) => pull.state === each));
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				delay={100}
				openOnHover
				render={
					<button
						aria-label={t("pulls", pulls.length)}
						className={styles.pull}
						data-state={state}
						data-threads-pulls=""
						type="button"
					/>
				}
			>
				<PullIcon />+{pulls.length}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="right" sideOffset={4}>
					<Popover.Popup aria-label={t("pulls", pulls.length)} className={styles.pulls}>
						{pulls.map((pull) => (
							<PullLink className={styles.pullLine} key={pull.url} pull={pull} />
						))}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function PullLink({
	pull: { url, number, title, state, repo },
	className,
	short = false,
}: {
	readonly pull: Pull;
	readonly className: string | undefined;
	readonly short?: boolean;
}) {
	const { t } = useMessages(messages);
	// Until GitHub was asked, its repository says which one it is.
	const named = title === "" ? repo : title;
	return (
		<a
			aria-label={t("pull", number, t(state), named)}
			className={className}
			data-state={state}
			href={url}
			rel="noreferrer"
			target="_blank"
			title={short ? `${named} (${t(state)})` : undefined}
		>
			<PullIcon />
			{short ? (
				number
			) : (
				<>
					<span className={styles.number}>#{number}</span>
					<span className={styles.pullTitle}>{named}</span>
				</>
			)}
		</a>
	);
}
