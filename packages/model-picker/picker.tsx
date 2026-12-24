import { Popover } from "@earendil-works/elanor-react";
import {
	BUILT_IN_PROVIDERS,
	builtInKindOf,
	ModelProvider,
	type ProviderRows,
} from "@earendil-works/pi-roam/v1/providers";
import { AddThing, useMessages, usePopup, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { type ModelPickerProps, ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { useImperativeHandle, useRef, useState } from "react";
import { fastOffered, LEVEL_NAMES, levelsOf, shortName, ultraOffered } from "./capability.ts";
import { Bolt, PermissionIcon, Star } from "./icons.tsx";
import { Panel } from "./panel.tsx";
import styles from "./picker.module.css";
import { messages } from "./plugin.ts";
import { useMode, type Where } from "./use-mode.ts";

export function Mark({ row, size }: { readonly row: ProviderRows; readonly size: string }) {
	const type = BUILT_IN_PROVIDERS.find(({ name }) => name === row.providerName)?.providerType;
	const kind = type === undefined ? undefined : builtInKindOf(type)?.name;
	return kind === undefined ? (
		<span aria-hidden className={styles.letter} style={{ inlineSize: size, blockSize: size }}>
			{row.name.slice(0, 1).toUpperCase()}
		</span>
	) : (
		<ProviderMark kind={kind} size={size} />
	);
}

export function Bars({ lit, of }: { readonly lit: number; readonly of: number }) {
	return (
		<span aria-hidden className={styles.mini}>
			{Array.from({ length: of }, (_, at) => (
				<i
					data-lit={at < lit || undefined}
					// biome-ignore lint/suspicious/noArrayIndexKey: a bar is its position
					key={at}
					style={{ blockSize: `${4 + (at * 7) / Math.max(1, of - 1)}px` }}
				/>
			))}
		</span>
	);
}

export function Picker(props: ModelPickerProps) {
	const { models, value, onChange, onNone, returnFocus, variant = "field", addProvidersAt, ref } = props;
	const { t } = useMessages(messages);
	const popup = usePopup();
	const trigger = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const [adding, setAdding] = useState(false);

	// Only the session's composer passes a handle; the start screen's composer is the other toolbar.
	const where: Where =
		variant !== "ghost"
			? undefined
			: ref != null && addProvidersAt !== undefined
				? { kind: "session", workspace: addProvidersAt }
				: { kind: "start" };
	const control = useMode(where);

	const editable = onChange !== undefined;
	useImperativeHandle(editable ? ref : undefined, () => ({ open: () => trigger.current?.click() }), []);

	const row = models?.find(({ provider }) => provider === value?.provider);
	const model = row?.models.find((info) => info.model === value?.model);
	const nothing = models?.every((each) => each.models.length === 0) ?? false;
	if (models !== undefined && nothing && !editable && value === null && variant === "ghost") return null;

	const levels = model ? levelsOf(model).filter((level) => level !== "off") : [];
	const lit = value ? levels.indexOf(value.thinking as (typeof levels)[number]) + 1 : 0;
	const mode = control?.mode;
	const fast = Boolean(mode?.fast && row && model && fastOffered(row.providerName, model.model));
	const ultra = Boolean(mode?.ultra && model && ultraOffered(model) && value?.thinking === "max");
	const name = model ? shortName(model.name) : value ? value.model : t(editable ? "choose" : "none");
	const label = [
		`${t("model")}: ${row ? `${row.name}, ` : ""}${name}`,
		value && !model && models ? t("gone") : undefined,
		value && lit > 0 ? LEVEL_NAMES[value.thinking][0] : undefined,
		fast ? t("fast") : undefined,
		ultra ? t("ultra") : undefined,
		mode ? t(`${mode.permission}Long`) : undefined,
	]
		.filter(Boolean)
		.join(", ");

	const face = (
		<>
			{row ? <Mark row={row} size="16px" /> : null}
			<span className={styles.chipName}>{models === undefined && !value ? "…" : name}</span>
			{lit > 0 ? <Bars lit={lit} of={levels.length} /> : null}
			{fast ? <Bolt size={11} on /> : null}
			{ultra ? <Star size={11} on /> : null}
			{mode ? <PermissionIcon size={12} which={mode.permission} /> : null}
		</>
	);

	const chip = editable ? (
		<Popover.Root {...popup}>
			<Popover.Trigger
				ref={trigger}
				aria-label={label}
				className={styles.chip}
				data-providers-model-trigger=""
				data-variant={variant}
				disabled={models === undefined}
			>
				{face}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align={variant === "ghost" ? "start" : "end"} collisionPadding={8} sideOffset={8}>
					<Popover.Popup
						aria-label={t("choose")}
						className={styles.popup}
						data-model-picker=""
						initialFocus={() =>
							panel.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true]") ?? true
						}
						ref={panel}
						finalFocus={
							returnFocus &&
							(() => {
								returnFocus();
								return false;
							})
						}
					>
						{models ? (
							<Panel
								control={control}
								models={models}
								onAdd={
									addProvidersAt === undefined
										? undefined
										: () => {
												popup.onOpenChange(false);
												setAdding(true);
											}
								}
								onChange={onChange}
								onNone={
									onNone &&
									(() => {
										onNone();
										popup.onOpenChange(false);
									})
								}
								value={value}
							/>
						) : null}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	) : (
		<span className={styles.chip} data-providers-picker="read" data-variant={variant} title={label}>
			{face}
		</span>
	);

	return (
		<>
			{variant === "rows" ? <ValueRow control={chip} label={t("model")} /> : chip}
			{adding && addProvidersAt !== undefined ? (
				<AddThing
					kind={ModelProvider}
					onAdded={() => setAdding(false)}
					onClose={() => setAdding(false)}
					workspace={addProvidersAt}
				/>
			) : null}
		</>
	);
}
