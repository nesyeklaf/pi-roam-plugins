// A personal control outside the drawing, not a component action. The server's followed list is authoritative:
// leave the prompt as-is until the write commits, even across a disconnect. Show again also serves as undo.
import { checkValue, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Activity, type ReactNode, useEffect, useState } from "react";
import { Dismissals, PromptFields, type PromptId } from "../contract.ts";
import type { Prompt } from "../host-api.ts";
import { messages } from "../messages.ts";
import styles from "./genui.module.css";

async function digest(input: string): Promise<string> {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Do not reuse the previous revision while a streamed edit's digest is pending. */
function useRevision(input: string | undefined) {
	const [result, setResult] = useState<{ input: string; revision: string | null }>();
	useEffect(() => {
		if (input === undefined) return;
		let active = true;
		void digest(input).then(
			(revision) => {
				if (active) setResult({ input, revision });
			},
			() => {
				if (active) setResult({ input, revision: null });
			},
		);
		return () => {
			active = false;
		};
	}, [input]);
	return result?.input === input ? result?.revision : undefined;
}

function useDismissals(session: SessionId | undefined) {
	const hold = useHeld(Dismissals, session === undefined ? undefined : { session }, ["dismissed"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	return {
		rows: held?.data.dismissed.rows,
		error: hold.kind === "failed" ? hold.error : action.error,
		pending: action.pending,
		set: ({ conversation, source, revision }: PromptId, dismissed: boolean) => {
			if (held !== undefined)
				void action.run((ctx) => held.plain.set({ conversation, source, revision, dismissed }, ctx));
		},
	};
}

export function PromptFrame({
	session,
	conversation,
	prompt,
	children,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey | undefined;
	readonly prompt: Prompt | undefined;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const stable =
		prompt !== undefined &&
		conversation !== undefined &&
		checkValue(PromptFields.conversation, conversation) === undefined &&
		checkValue(PromptFields.source, prompt.source) === undefined;
	const revision = useRevision(stable ? prompt.revisionInput : undefined);
	const { rows, pending, error, set } = useDismissals(stable ? session : undefined);
	const id =
		stable && typeof revision === "string" && rows !== undefined
			? { conversation, source: prompt.source, revision }
			: undefined;
	const hidden =
		id !== undefined &&
		rows?.some(
			(row) => row.conversation === id.conversation && row.source === id.source && row.revision === id.revision,
		) === true;
	return (
		<>
			{id !== undefined && (
				<div className={styles.dismissBar}>
					{hidden && <span>{t("promptHidden")}</span>}
					<button
						type="button"
						data-genui-dismiss={hidden ? "restore" : "dismiss"}
						aria-label={hidden ? t("showPrompt") : t("dismissPrompt")}
						title={hidden ? t("showPrompt") : t("dismissPrompt")}
						className={styles.dismissButton}
						disabled={pending}
						onPointerDown={(event) => event.preventDefault()}
						onMouseDown={(event) => event.preventDefault()}
						onClick={(event) => {
							event.stopPropagation();
							// The same button becomes Show again after the write; a double click is still one dismissal.
							if (event.detail < 2) set(id, !hidden);
						}}
					>
						{hidden ? t("showPrompt") : "×"}
					</button>
				</div>
			)}
			<ErrorLine text={revision === null ? t("digestFailed") : error} />
			{/* Suspend effects and retain local form state. Never turn a dismissal into a field's blur action. */}
			<Activity mode={hidden ? "hidden" : "visible"}>
				<div
					onBlurCapture={(event) => {
						if (
							hidden ||
							(event.relatedTarget instanceof Element && event.relatedTarget.hasAttribute("data-genui-dismiss"))
						)
							event.stopPropagation();
					}}
				>
					{children}
				</div>
			</Activity>
		</>
	);
}

/** Also reachable when the original transcript row is virtualized or a later panel has replaced this one. */
export function DismissedList({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { rows, pending, error, set } = useDismissals(session);
	return (
		<>
			{rows !== undefined && rows.length > 0 && (
				<details data-genui-dismissed="">
					<summary>
						{t("dismissedPrompts")} ({rows.length})
					</summary>
					{rows
						.toSorted((a, b) => b.at - a.at)
						.map((row) => {
							const [, time, index] = row.source.split(":");
							return (
								<div className={styles.dismissBar} key={`${row.conversation}:${row.source}:${row.revision}`}>
									<span>
										{new Date(Number(time)).toLocaleString()} · {t("conversationLabel")} {row.conversation} ·{" "}
										{t("promptLabel")} {Number(index) + 1}
									</span>
									<button
										type="button"
										className={styles.dismissButton}
										disabled={pending}
										onClick={() => set(row, false)}
									>
										{t("showPrompt")}
									</button>
								</div>
							);
						})}
				</details>
			)}
			<ErrorLine text={error} />
		</>
	);
}
