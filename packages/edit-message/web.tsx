import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, EditIcon, useAction, useHost, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, type ComposerProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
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
		agent.kind === "ready" && agent.held.data.main === conversation && !!configure && !!agent.held.can.send;
	// The pencils stay in sight while an agent works: gone, they read as missing.
	const busy = ready && agent.held.data.conversations.rows.some((row) => row.run.kind === "busy");
	const host = useHost();
	const { t } = useMessages(messages);
	const opening = useAction(configure);
	const submitting = useRef(false);
	const [pending, setPending] = useState(false);
	const [editing, setEditing] = useState<Preview>();
	const [warning, setWarning] = useState<"uncertain" | "conflict">();
	const [dock, setDock] = useState<HTMLElement | null>(null);
	// Hide only this specific panel. A :has() rule can also match ancestor panels
	// when Roam portals suggestion controls into a different part of the dock.
	useLayoutEffect(() => {
		const panel = marker.current?.closest<HTMLElement>("[data-composer]");
		if (!editing || !dock || !panel) return;
		panel.dataset.editSource = "";
		return () => {
			delete panel.dataset.editSource;
		};
	}, [editing, dock]);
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
			submitting.current = false;
			setWarning(undefined);
			setEditing({ entry, ...result.value });
		}
	}

	const submit: ComposerProps["send"] = async (parts, how, ctx) => {
		if (!editing || !configure || submitting.current) throw new Error(t(warning ?? "changed"));
		const { entry, tail } = editing;
		submitting.current = true;
		setPending(true);
		let failureWarning: typeof warning;
		try {
			await host.root(async (root) => {
				const source = { session, conversation };
				const service = withTicks(await root.get(Edits, source), "configure");
				if (!service || !withTicks(await root.get(AgentConversation, source), "send"))
					throw new Error("Cannot edit this message.");
				const next = await service.branch({ entry, tail }, root);
				const sender = withTicks(await root.get(AgentConversation, { session, conversation: next }), "send");
				if (!sender) throw new Error("Cannot send to this session.");
				failureWarning = "uncertain";
				await sender.submit({ parts: [...parts], whenBusy: how.whenBusy, requestId: uuidv7() }, root);
				// Check the worker's source and the page's live main again after the send. Pi's setMain is unconditional.
				failureWarning = "conflict";
				const current = await service.preview({ entry }, root);
				if (current.tail !== tail || configure.main.value !== conversation) throw new Error(t("conflict"));
				failureWarning = "uncertain";
				await configure.setMain({ conversation: next }, root);
			}, ctx);
			setEditing(undefined);
		} catch (error) {
			setWarning(failureWarning);
			// The native composer restores the unsent draft and displays the refusal.
			throw error;
		} finally {
			// Do not retry a possibly accepted submission, even before React renders the warning.
			submitting.current = failureWarning !== undefined;
			setPending(false);
		}
	};

	// The composer has no action slot on committed prompts. Match stable row keys, not
	// their text or child counts: roamkit.fork can add a sibling action to the same row.
	useLayoutEffect(() => {
		const zone = marker.current?.closest("[data-attach-drop]");
		setDock(marker.current?.closest<HTMLElement>("[data-main-foot]") ?? null);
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
				dock &&
				rows.map((row) => {
					const entry = Number(row.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey?.slice(2));
					return (
						entry > 0 &&
						createPortal(
							<IconButton
								data-edit-message={entry}
								hierarchy="tertiary"
								title={t(busy ? "busy" : "title")}
								aria-label={t("title")}
								disabled={busy || opening.pending || !!editing}
								focusableWhenDisabled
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
				dock &&
				createPortal(
					<Editor
						parts={editing.parts}
						pending={pending}
						session={session}
						conversation={conversation}
						warning={warning}
						abort={() => setEditing(undefined)}
						submit={submit}
					/>,
					dock,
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
