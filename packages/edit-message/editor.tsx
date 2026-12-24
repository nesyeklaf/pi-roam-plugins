import { Button, Composer as Field } from "@earendil-works/elanor-react";
import { type JsonValue, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Mentions } from "@earendil-works/pi-roam/v1/mentions";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import { Composer, type ComposerHandle, type ComposerProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./editor.module.css";
import { messages } from "./plugin.ts";

// Roam supplies the actual field, suggestion providers, keyboard handling and Send.
// Do not mount the footer slot: that would mount this plugin again inside itself.
const slots = ["suggestions"] as const;
const noRead = [] as const;

// Initialize through the active native composer, including on touch devices where
// ComposerHandle.insert deliberately skips focus. Never append to the regular draft.
function Seed({ parts }: { parts: readonly SendPart[] }) {
	const actions = Field.useActions<MentionChip>();
	const seeded = useRef(false);
	useEffect(() => {
		if (seeded.current) return;
		seeded.current = true;
		actions.insert(
			parts.map((part) =>
				typeof part === "string" ? part : { ...part, subject: part.subject as JsonValue, id: uuidv7() },
			),
			{ at: "end" },
		);
		actions.clearHistory();
		actions.focus({ at: "end" });
	}, [actions, parts]);
	return null;
}

export function Editor({
	session,
	conversation,
	parts,
	abort,
	submit,
	pending,
	warning,
}: {
	session: SessionId;
	conversation: ConversationKey;
	parts: readonly SendPart[];
	abort: () => void;
	submit: ComposerProps["send"];
	pending: boolean;
	warning: "uncertain" | "conflict" | undefined;
}) {
	const { t } = useMessages(messages);
	const where = useMemo(() => ({ workspace: session, session, conversation }), [session, conversation]);
	const mentions = useHeld(Mentions, { session, conversation }, noRead);
	const checker = mentions.kind === "ready" ? mentions.held.can.send?.check : undefined;
	const check = useMemo<ComposerProps["check"]>(
		() => checker && ((asked, ctx) => checker({ mentions: [...asked] }, ctx)),
		[checker],
	);
	// A new edit never reuses a saved edit or the main draft, even in a second pane.
	const [draft] = useState(() => `roamkit.edit-message/${uuidv7()}`);
	const field = useRef<ComposerHandle | null>(null);
	// The native composer restores failed sends even after unmount. Never recreate a discarded edit draft.
	const discarded = useRef(false);
	const send: ComposerProps["send"] = async (...args) => {
		try {
			await submit(...args);
		} catch (error) {
			if (!discarded.current) throw error;
		}
	};
	useEffect(() => {
		discarded.current = false;
		const handle = field.current;
		const clear = () => {
			discarded.current = true;
			handle?.fill("");
		};
		const hide = (event: PageTransitionEvent) => {
			if (!event.persisted) clear();
		};
		window.addEventListener("pagehide", hide);
		return () => {
			window.removeEventListener("pagehide", hide);
			clear();
		};
	}, []);
	function cancel() {
		if (pending) return;
		abort();
	}
	const header = (
		<div className={styles.bar}>
			<Seed parts={parts} />
			<span>
				<strong>{t("title")}</strong> {t(warning ?? "hint")}
			</span>
			<Button
				type="button"
				hierarchy="secondary"
				density="compact"
				data-edit-abort=""
				disabled={pending}
				onClick={cancel}
			>
				{warning ? t("close") : t("abort")}
			</Button>
		</div>
	);
	return (
		// biome-ignore lint/a11y/useSemanticElements: native suggestion portals require a plain layout container.
		<div
			role="group"
			data-message-editor=""
			inert={pending}
			aria-label={t("title")}
			className={styles.editor}
			onKeyDown={(event) => {
				// Roam consumes the first Escape while a completion menu is open.
				if (event.key !== "Escape" || event.nativeEvent.defaultPrevented || event.nativeEvent.isComposing) return;
				event.preventDefault();
				event.stopPropagation();
				cancel();
			}}
		>
			<Composer ref={field} draft={draft} where={where} slots={slots} check={check} header={header} send={send} />
		</div>
	);
}
