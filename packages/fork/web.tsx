import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	CallSplitIcon,
	createPortal,
	useAction,
	useHost,
	useLinks,
	useMe,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import styles from "./fork.module.css";
import { Forks, fork, messages } from "./plugin.ts";

type Target = { entry: number; node: HTMLElement };

// Roam has no common action slot for both authors. Use committed scroll anchors,
// never the text or the answer's timestamp (which can collide).
function targets(scope: HTMLElement, conversation: ConversationKey): Target[] {
	const result: Target[] = [];
	const list = scope.querySelector(`[data-transcript="${conversation}"]`);
	if (!list) return result;
	for (const row of list.querySelectorAll<HTMLElement>('[data-row-key][data-scroll-anchor^="entry:"]')) {
		const entry = Number(row.dataset.scrollAnchor?.slice(6));
		if (!Number.isSafeInteger(entry) || entry < 1) continue;
		const node = row.querySelector<HTMLElement>(
			'[data-transcript-user="own"], [data-transcript-answer-foot] > :first-child',
		);
		if (!node || node.closest("[data-transcript-entry]")) continue;
		result.push({ entry, node });
	}
	return result;
}

function Buttons({ session, conversation }: { session: SessionId; conversation: ConversationKey }) {
	const marker = useRef<HTMLSpanElement>(null);
	const [rows, setRows] = useState<Target[]>([]);
	const host = useHost();
	const links = useLinks();
	const narrow = useNarrowViewport();
	const { t } = useMessages(messages);
	const action = useAction();
	const agent = useSessionAgent(session, ["main", "conversations"]);
	const ready = agent.kind === "ready" && agent.held.data.main === conversation;
	// The buttons stay in sight while an agent works: gone, they read as missing.
	const busy = ready && agent.held.data.conversations.rows.some((row) => row.run.kind === "busy");
	const label = t(busy ? "busy" : "fork");

	useLayoutEffect(() => {
		const scope = marker.current?.closest<HTMLElement>("[data-attach-drop]");
		if (!scope || !ready) return;
		function refresh() {
			if (!scope) return;
			const next = targets(scope, conversation);
			setRows((old) =>
				old.length === next.length &&
				old.every((item, i) => item.entry === next[i]?.entry && item.node === next[i]?.node)
					? old
					: next,
			);
		}
		const observer = new MutationObserver(refresh);
		observer.observe(scope, { childList: true, subtree: true, attributeFilter: ["data-scroll-anchor"] });
		refresh();
		return () => observer.disconnect();
	}, [conversation, ready]);

	async function branch(entry: number) {
		const result = await action.run((ctx) =>
			host.root(async (root) => {
				const api = await root.get(Forks, {});
				return api.make({ session, through: { conversation, entry } }, root);
			}, ctx),
		);
		if (result.kind === "done") links.open({ kind: "workspace", workspace: result.value });
	}
	return (
		<>
			<span ref={marker} hidden />
			{action.error && <span role="alert">{action.error}</span>}
			{ready &&
				rows.map(({ node, entry }) =>
					createPortal(
						<Tooltip.Root disabled={narrow}>
							<Tooltip.Trigger
								render={
									<IconButton
										data-fork-entry={entry}
										className={styles.button}
										aria-label={t("fork")}
										aria-description={busy ? label : undefined}
										disabled={busy || action.pending}
										focusableWhenDisabled
										onClick={() => void branch(entry)}
									>
										<CallSplitIcon />
									</IconButton>
								}
							/>
							<Tooltip.Portal>
								<Tooltip.Positioner>
									<Tooltip.Popup>{label}</Tooltip.Popup>
								</Tooltip.Positioner>
							</Tooltip.Portal>
						</Tooltip.Root>,
						node,
						String(entry),
					),
				)}
		</>
	);
}

function Part({ where: { session, conversation } }: ComposerButtonProps) {
	const me = useMe();
	return me?.kind === "person" && me.owner && session && conversation ? (
		<Buttons key={`${session}/${conversation}`} session={session} conversation={conversation} />
	) : null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, { slot: "footer", part: fork.id("buttons"), component: Part });
});
