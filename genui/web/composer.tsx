// A composer part is mounted inside Elanor's actual editor. No lookup by session alone:
// answer portals, side panels, and composers must share the same live session frame and pane.
import { Composer } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import type { Act } from "../host-api.ts";

const frames = "[data-coding-session], [data-transcript-session]";
const panes = "[data-subagents-pane]";
type Target = { session: SessionId; conversation: ConversationKey; insert: (text: string) => boolean };
const targets = new WeakMap<Element, Target>();

/** The `below` slot stays mounted at phone widths, even while the More menu is closed. */
export function DraftTarget({ where, focus }: ComposerButtonProps) {
	const marker = useRef<HTMLSpanElement>(null);
	const editor = Composer.useActions();
	const { readOnly, disabled } = Composer.useStatus();
	const { session, conversation } = where;
	useLayoutEffect(() => {
		const node = marker.current;
		if (node === null || !session || !conversation || readOnly || disabled) return;
		targets.set(node, {
			session,
			conversation,
			insert(text) {
				// The SDK's `insert` replaces a saved selection, including chips. Restore it and
				// move to its end first. Ask the same editor to insert once, without space repair.
				const panel = node.closest("[data-composer-below]")?.previousElementSibling;
				if (
					!panel?.matches("[data-composer]") ||
					panel.closest("[data-message-editor]") ||
					panel.querySelector("[data-edit-source]")
				)
					return false;
				const prompt = panel.querySelector("[data-message]");
				if (!prompt || prompt.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
				focus();
				const doc = node.ownerDocument;
				const selection = doc.getSelection();
				if (
					doc.activeElement !== prompt ||
					!selection?.rangeCount ||
					!prompt.contains(selection.anchorNode) ||
					!prompt.contains(selection.focusNode)
				)
					return false;
				if (!selection.isCollapsed) {
					selection.collapseToEnd();
					// Elanor records caret moves on selectionchange, normally deferred until after this click.
					doc.dispatchEvent(new Event("selectionchange"));
				}
				if (!node.isConnected || doc.activeElement !== prompt || !selection.isCollapsed) return false;
				return editor.insert(editor.getValue().length === 0 ? text : `\n\n${text}\n\n`);
			},
		});
		return () => {
			targets.delete(node);
		};
	}, [session, conversation, readOnly, disabled, editor, focus]);
	return session && conversation ? <span data-genui-target="" hidden ref={marker} /> : null;
}

function insert(origin: HTMLElement, session: SessionId, conversation: ConversationKey, text: string): boolean {
	const frame = origin.closest<HTMLElement>(frames);
	if (!frame?.isConnected || (frame.dataset.codingSession ?? frame.dataset.transcriptSession) !== session)
		return false;
	const pane = origin.closest(panes);
	let match: Target | undefined;
	for (const node of frame.querySelectorAll("[data-genui-target]")) {
		if (node.closest(frames) !== frame || node.closest(panes) !== pane) continue;
		const target = targets.get(node);
		if (target?.session !== session || target.conversation !== conversation) continue;
		if (match !== undefined) return false;
		match = target;
	}
	return match?.insert(text) ?? false;
}

/** Copy is deliberately a separate gesture, never a side effect of pressing a component. */
function CopyReply({ text }: { readonly text: string }) {
	const [status, setStatus] = useState("");
	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			setStatus("Copied.");
		} catch {
			setStatus("Select and copy the text above.");
		}
	}
	return (
		<div>
			<p>No writable composer here. Copy your reply to review it elsewhere.</p>
			<textarea aria-label="Reply to copy" readOnly value={text} />
			<button type="button" onClick={copy}>
				Copy reply
			</button>
			<output>{status}</output>
		</div>
	);
}

export function useDraft(session: SessionId | undefined, conversation: ConversationKey | undefined, writable: boolean) {
	const origin = useRef<HTMLSpanElement>(null);
	const [fallback, show] = useState<{
		session: SessionId | undefined;
		conversation: ConversationKey | undefined;
		text: string;
	}>();
	const act: Act = (text) => {
		if (!origin.current) return;
		const added =
			writable &&
			session !== undefined &&
			conversation !== undefined &&
			insert(origin.current, session, conversation, text);
		show(added ? undefined : { session, conversation, text });
	};
	const feedback = (
		<>
			<span hidden ref={origin} />
			{fallback && fallback.session === session && fallback.conversation === conversation ? (
				<CopyReply key={fallback.text} text={fallback.text} />
			) : null}
		</>
	);
	return { act, feedback };
}
