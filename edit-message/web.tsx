import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, EditIcon, useAction, useHost, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import { Editor } from "./editor.tsx";
import { Edits, edit, messages } from "./plugin.ts";
import "./styles.css";

type Source = { session: SessionId; conversation: ConversationKey };
type Preview = { entry: number; tail: number; parts: readonly SendPart[] };

function Pencils({ session, conversation }: Source) {
	const marker = useRef<HTMLSpanElement>(null);
	const agent = useSessionAgent(session, ["main", "conversations"]);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const ready =
		agent.kind === "ready" &&
		agent.held.data.main === conversation &&
		!!configure &&
		!!agent.held.can.send &&
		!agent.held.data.conversations.rows.some((row) => row.run.kind === "busy");
	const host = useHost();
	const { t } = useMessages(messages);
	const opening = useAction(configure);
	const action = useAction(configure);
	const [showError, setShowError] = useState(false);
	const [editing, setEditing] = useState<Preview>();
	const [uncertain, setUncertain] = useState(false);
	const [rows, setRows] = useState<HTMLElement[]>([]);

	async function preview(entry: number) {
		const result = await opening.run((ctx) =>
			host.root(async (root) => {
				const service = withTicks(await root.get(Edits, { session, conversation }), "configure");
				if (!service) throw new Error("Cannot edit this message.");
				return service.preview({ entry }, root);
			}, ctx),
		);
		if (result.kind === "done") {
			setUncertain(false);
			setShowError(false);
			setEditing({ entry, ...result.value });
		}
	}

	async function submit(parts: SendPart[]) {
		if (!editing || !configure || uncertain) return;
		const { entry, tail } = editing;
		let sending = false;
		const result = await action.run((ctx) =>
			host.root(async (root) => {
				const source = { session, conversation };
				const service = withTicks(await root.get(Edits, source), "configure");
				if (!service || !withTicks(await root.get(AgentConversation, source), "send"))
					throw new Error("Cannot edit this message.");
				const next = await service.branch({ entry, tail }, root);
				const sender = withTicks(await root.get(AgentConversation, { session, conversation: next }), "send");
				if (!sender) throw new Error("Cannot send to this session.");
				// Never expose an empty branch. A lost acknowledgement must not invite a second send.
				sending = true;
				await sender.submit({ parts, whenBusy: "followUp", requestId: uuidv7() }, root);
				await configure.setMain({ conversation: next }, root);
			}, ctx),
		);
		if (result.kind === "done") setEditing(undefined);
		if (result.kind === "failed") {
			setUncertain(sending);
			setShowError(true);
		}
	}

	// The composer has no action slot on committed prompts. Match stable row keys, not
	// their text or child counts: roamkit.fork can add a sibling action to the same row.
	useLayoutEffect(() => {
		const zone = marker.current?.closest("[data-attach-drop]");
		if (!ready || !zone) return;
		const selector = `[data-transcript="${conversation}"] [data-row-key^="e:"] [data-transcript-user="own"]`;
		const find = () => {
			const next = [...zone.querySelectorAll<HTMLElement>(selector)].filter(
				(row) => !row.closest("[data-transcript-entry]"),
			);
			setRows((old) => (old.length === next.length && old.every((row, i) => row === next[i]) ? old : next));
		};
		const observer = new MutationObserver(find);
		observer.observe(zone, { childList: true, subtree: true, attributeFilter: ["data-row-key"] });
		find();
		return () => observer.disconnect();
	}, [ready, conversation]);
	return (
		<>
			<span hidden ref={marker} />
			{opening.error && <span role="alert">{opening.error}</span>}
			{ready &&
				rows.map((row) => {
					const entry = Number(row.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey?.slice(2));
					return (
						entry > 0 &&
						createPortal(
							<IconButton
								data-edit-message={entry}
								hierarchy="tertiary"
								density="default"
								title={t("title")}
								aria-label={t("title")}
								disabled={opening.pending || !!editing}
								onClick={() => void preview(entry)}
							>
								<EditIcon />
							</IconButton>,
							row,
							String(entry),
						)
					);
				})}
			{editing &&
				createPortal(
					<Editor
						parts={editing.parts}
						pending={action.pending}
						error={showError ? action.error : undefined}
						uncertain={uncertain}
						abort={() => setEditing(undefined)}
						submit={submit}
					/>,
					document.body,
				)}
		</>
	);
}
function Part({ where: { session, conversation } }: ComposerButtonProps) {
	return session && conversation ? (
		<Pencils key={`${session}/${conversation}`} session={session} conversation={conversation} />
	) : null;
}
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, { slot: "footer", part: edit.id("pencils"), component: Part });
});
