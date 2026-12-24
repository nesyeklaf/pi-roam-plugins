import { Button, Composer, type ComposerActions, type ComposerValue } from "@earendil-works/elanor-react";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import styles from "./editor.module.css";
import { messages } from "./plugin.ts";

type Chip = Exclude<SendPart, string> & { id: string };
function text(value: ComposerValue<Chip>) {
	return value.map((part) => (typeof part === "string" ? part : `@${part.label}`)).join("");
}

// A second, memory-only composer: the regular composer keeps its own draft and undo stack.
export function Editor({
	parts,
	abort,
	submit,
	pending,
	error,
	uncertain,
}: {
	parts: readonly SendPart[];
	abort: () => void;
	submit: (value: SendPart[]) => void;
	pending: boolean;
	error?: string | undefined;
	uncertain: boolean;
}) {
	const { t } = useMessages(messages);
	const ref = useRef<HTMLDialogElement>(null);
	const actions = useRef<ComposerActions<Chip>>(null);
	const [value, setValue] = useState<ComposerValue<Chip>>(() =>
		parts.map((p) => (typeof p === "string" ? p : { ...p, id: uuidv7() })),
	);
	useLayoutEffect(() => {
		const dialog = ref.current!;
		dialog.showModal();
		actions.current?.focus({ at: "end" });
		return () => dialog.close();
	}, []);
	function send(current: ComposerValue<Chip>) {
		if (pending || uncertain || !text(current).trim()) return;
		submit(
			current.map((p) =>
				typeof p === "string" ? p : { kind: p.kind, type: p.type, subject: p.subject, label: p.label },
			),
		);
	}
	return (
		<dialog
			data-message-editor=""
			ref={ref}
			className={styles.dialog}
			aria-label={t("title")}
			onCancel={(event) => {
				event.preventDefault();
				if (!pending) abort();
			}}
		>
			<strong>{t("title")}</strong>
			<p>{t("hint")}</p>
			<Composer.Root<Chip>
				value={value}
				onValueChange={setValue}
				actionsRef={actions}
				toText={text}
				renderChip={(p) => <span className={styles.chip}>@{p.label}</span>}
				submitShortcut="mod-enter"
				onSubmit={send}
				readOnly={pending || uncertain}
			>
				<Composer.Panel>
					<Composer.InputGroup>
						<Composer.Prompt data-edit-field="" className={styles.prompt} aria-label={t("title")} />
					</Composer.InputGroup>
				</Composer.Panel>
			</Composer.Root>
			{error && <p role="alert">{uncertain ? t("uncertain") : error}</p>}
			<div className={styles.actions}>
				<Button type="button" hierarchy="secondary" data-edit-abort="" disabled={pending} onClick={abort}>
					{uncertain ? t("close") : t("abort")}
				</Button>
				<Button
					type="button"
					hierarchy="primary"
					data-edit-send=""
					disabled={!text(value).trim() || uncertain}
					pending={pending}
					onClick={() => send(value)}
				>
					{t("send")}
				</Button>
			</div>
		</dialog>
	);
}
