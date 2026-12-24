import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ModelInfo, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type CSSProperties, type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from "react";
import {
	fastOffered,
	LEVEL_NAMES,
	type Level,
	levelAt,
	levelsOf,
	shortName,
	sorted,
	suggested,
	ultraOffered,
} from "./capability.ts";
import { Bolt, PermissionIcon, Star } from "./icons.tsx";
import { Meter } from "./meter.tsx";
import styles from "./picker.module.css";
import { Bars, Mark } from "./picker.tsx";
import { type ModePatch, messages, PERMISSIONS, SETUPS, type Setup, type SetupName, Setups } from "./plugin.ts";
import type { ModeControl } from "./use-mode.ts";

type Found = { readonly row: ProviderRows; readonly model: ModelInfo };
type Effect = { readonly kind: "fast" | "ultra" | "overdrive" | "full" | "setup"; readonly tick: number };

/** Arrow keys move between the buttons of a group and press the one reached, as native radio buttons do. */
function arrows(event: KeyboardEvent<HTMLElement>) {
	const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
	if (by === undefined) return;
	const all = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-option]")];
	const at = all.indexOf(document.activeElement as HTMLButtonElement);
	const next = all[(at + by + all.length) % all.length];
	event.preventDefault();
	next?.focus();
	next?.click();
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Panel({
	models,
	value,
	control,
	onChange,
	onNone,
	onAdd,
}: {
	readonly models: readonly ProviderRows[];
	readonly value: ModelChoice | null;
	readonly control: ModeControl | undefined;
	readonly onChange: (choice: ModelChoice) => void;
	readonly onNone: (() => void) | undefined;
	readonly onAdd: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const rows = useMemo(() => models.filter((row) => row.models.length > 0), [models]);
	const [tab, setTab] = useState(value?.provider);
	const [query, setQuery] = useState("");
	const [older, setOlder] = useState(false);
	const [effect, setEffect] = useState<Effect>();
	const shell = useRef<HTMLDivElement>(null);
	const search = useRef<HTMLInputElement>(null);
	// The level Ultra raised, to go back to when it is switched off.
	const before = useRef<Level>(undefined);

	const shown = rows.find((row) => row.provider === tab) ?? rows[0];
	const row = rows.find((each) => each.provider === value?.provider);
	const model = row?.models.find((info) => info.model === value?.model);
	const list = useMemo(() => (shown ? sorted(shown.models) : { latest: [], older: [] }), [shown]);

	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const found: readonly Found[] = words.length
		? rows
				.flatMap((each) => each.models.map((info) => ({ row: each, model: info })))
				.filter((each) => {
					const text = `${each.row.name} ${each.model.name} ${each.model.model}`.toLowerCase();
					return words.every((word) => text.includes(word));
				})
				.slice(0, 40)
		: shown
			? [...list.latest, ...list.older.filter((info) => older || (shown === row && info === model))].map((info) => ({
					row: shown,
					model: info,
				}))
			: [];

	if (!shown)
		return (
			<div className={styles.empty}>
				<p>{t("noProviders")}</p>
				{onAdd ? (
					<button className={styles.link} onClick={onAdd} type="button">
						{t("addProvider")}
					</button>
				) : null}
			</div>
		);

	const mode = control?.mode;
	const set = control?.set;
	const speed = row && model ? fastOffered(row.providerName, model.model) : undefined;
	const canUltra = model !== undefined && ultraOffered(model);
	const fast = Boolean(mode?.fast && speed);
	const ultra = Boolean(mode?.ultra && canUltra && value?.thinking === "max");

	const fire = (kind: Effect["kind"]) => {
		if (calm()) return;
		setEffect((last) => ({ kind, tick: (last?.tick ?? 0) + 1 }));
		const strong = kind === "ultra" || kind === "overdrive" || kind === "full";
		const x = strong ? 7 : 3;
		shell.current?.animate(
			[0, -x, x, -x * 0.6, x * 0.4, 0].map((by) => ({ transform: `translateX(${by}px) rotate(${by * 0.08}deg)` })),
			{ duration: strong ? 480 : 260, easing: "cubic-bezier(.23,1,.32,1)" },
		);
	};

	const pickModel = ({ row: to, model: info }: Found) => {
		setTab(to.provider);
		const thinking = levelAt(value?.thinking ?? "medium", levelsOf(info));
		onChange({ provider: to.provider, model: info.model, thinking });
	};
	const pickLevel = (thinking: Level) => {
		if (!value) return;
		onChange({ ...value, thinking });
		if (mode?.ultra && thinking !== "max") set?.({ ultra: false });
	};
	const toggleFast = () => {
		set?.({ fast: !fast });
		if (!fast) fire(ultra ? "overdrive" : "fast");
	};
	const toggleUltra = () => {
		if (!value || !model) return;
		if (ultra) {
			set?.({ ultra: false });
			onChange({ ...value, thinking: levelAt(before.current ?? "high", levelsOf(model)) });
			return;
		}
		if (value.thinking !== "max") before.current = value.thinking;
		onChange({ ...value, thinking: "max" });
		set?.({ ultra: true });
		fire(fast ? "overdrive" : "ultra");
	};
	const applySetup = (setup: Setup) => {
		setTab(setup.choice.provider);
		setQuery("");
		onChange(setup.choice);
		set?.({ fast: setup.fast, ultra: setup.ultra });
		fire(setup.fast && setup.ultra ? "overdrive" : "setup");
	};

	const overdrive = fast && ultra;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: only forwards typing to the search field
		<div
			className={styles.shell}
			data-overdrive={overdrive || undefined}
			// Typing anywhere in the panel searches, as in Pi's own picker.
			onKeyDown={(event) => {
				if (event.key.length !== 1 || event.key === " " || event.ctrlKey || event.metaKey || event.altKey) return;
				if (event.target !== search.current) search.current?.focus();
			}}
			ref={shell}
		>
			{rows.length > 1 ? (
				<div aria-label={t("providers")} className={styles.tabs} onKeyDown={arrows} role="tablist">
					{rows.map((each) => (
						<button
							aria-selected={each === shown}
							data-option=""
							key={each.provider}
							onClick={() => {
								setTab(each.provider);
								setQuery("");
								setOlder(false);
							}}
							role="tab"
							tabIndex={each === shown ? 0 : -1}
							type="button"
						>
							<Mark row={each} size="16px" />
							<span>{each.name}</span>
						</button>
					))}
				</div>
			) : null}

			{control ? (
				<SetupRow
					models={rows}
					now={value && model ? { choice: value, fast, ultra } : undefined}
					onApply={applySetup}
				/>
			) : null}

			<input
				aria-label={t("search")}
				className={styles.search}
				onChange={(event) => setQuery(event.currentTarget.value)}
				placeholder={t("search")}
				ref={search}
				type="search"
				value={query}
			/>
			<div aria-label={t("model")} className={styles.models} onKeyDown={arrows} role="radiogroup">
				{onNone && !words.length ? (
					// biome-ignore lint/a11y/useSemanticElements: one of the rows below
					<button aria-checked={value === null} data-option="" onClick={onNone} role="radio" type="button">
						<span className={styles.modelName}>{t("none")}</span>
					</button>
				) : null}
				{found.map((each, i) => {
					const chosen = each.model === model && each.row === row;
					const levels: readonly Level[] = levelsOf(each.model).filter((level) => level !== "off");
					const level = levelAt(value?.thinking ?? "medium", levelsOf(each.model));
					return (
						// biome-ignore lint/a11y/useSemanticElements: a row with several parts, moved through by `arrows`
						<button
							aria-checked={chosen}
							data-model={each.model.model}
							data-option=""
							key={`${each.row.provider}/${each.model.model}`}
							onClick={() => pickModel(each)}
							role="radio"
							tabIndex={chosen || (i === 0 && !found.some((other) => other.model === model)) ? 0 : -1}
							type="button"
						>
							<span className={styles.modelName}>{shortName(each.model.name)}</span>
							{words.length ? <span className={styles.quiet}>{each.row.name}</span> : null}
							{levels.length ? (
								<>
									<span className={styles.modelLevel}>{LEVEL_NAMES[level][0]}</span>
									<Bars lit={levels.indexOf(level) + 1} of={levels.length} />
								</>
							) : null}
						</button>
					);
				})}
				{found.length === 0 ? <p className={styles.quiet}>{t("noMatch")}</p> : null}
			</div>
			{!words.length && list.older.length ? (
				<button aria-expanded={older} className={styles.link} onClick={() => setOlder(!older)} type="button">
					{older ? t("fewer") : t("older", list.older.length)}
				</button>
			) : null}

			{value && model ? (
				<Meter
					fast={fast}
					levels={levelsOf(model)}
					onPick={pickLevel}
					ultra={ultra}
					ultraOffered={canUltra && control !== undefined}
					value={levelAt(value.thinking, levelsOf(model))}
				/>
			) : null}

			{mode && model ? (
				<>
					<div className={styles.switches}>
						<Switch
							icon={<Bolt on={fast} size={16} />}
							kind="fast"
							label={t("fast")}
							on={fast}
							onToggle={set && speed ? toggleFast : undefined}
							sub={speed ? (fast ? t("speed", speed) : t("off")) : t("notOn", shortName(model.name))}
						/>
						<Switch
							icon={<Star on={ultra} size={16} />}
							kind="ultra"
							label={t("ultra")}
							on={ultra}
							onToggle={set && canUltra ? toggleUltra : undefined}
							sub={canUltra ? (ultra ? t("delegates") : t("off")) : t("notOn", shortName(model.name))}
						/>
					</div>
					<PermissionRow
						control={control!}
						onPick={(patch) => {
							if (patch.permission === mode.permission) return;
							set?.(patch);
							if (patch.permission === "full") fire("full");
						}}
					/>
				</>
			) : null}
			{control?.error ? (
				<p className={styles.error} role="alert">
					{control.error}
				</p>
			) : null}
			{effect ? <Burst key={effect.tick} kind={effect.kind} /> : null}
		</div>
	);
}

function Switch(props: {
	readonly kind: "fast" | "ultra";
	readonly label: string;
	readonly sub: string;
	readonly icon: ReactNode;
	readonly on: boolean;
	readonly onToggle: (() => void) | undefined;
}) {
	return (
		<button
			aria-checked={props.on}
			aria-label={`${props.label}: ${props.sub}`}
			className={styles.switch}
			data-kind={props.kind}
			disabled={!props.onToggle}
			onClick={props.onToggle}
			role="switch"
			type="button"
		>
			{props.icon}
			<span>
				<b>{props.label}</b>
				<small key={props.sub}>{props.sub}</small>
			</span>
		</button>
	);
}

function PermissionRow({
	control: { mode, set },
	onPick,
}: {
	readonly control: ModeControl;
	readonly onPick: (patch: ModePatch) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<div
				aria-label={t("permission")}
				className={styles.permissions}
				data-permission={mode.permission}
				onKeyDown={arrows}
				role="radiogroup"
				style={{ "--at": PERMISSIONS.indexOf(mode.permission) } as CSSProperties}
			>
				{PERMISSIONS.map((each) => (
					// biome-ignore lint/a11y/useSemanticElements: a row with several parts, moved through by `arrows`
					<button
						aria-checked={each === mode.permission}
						aria-label={t(`${each}Long`)}
						data-option=""
						disabled={!set}
						key={each}
						onClick={() => onPick({ permission: each })}
						role="radio"
						tabIndex={each === mode.permission ? 0 : -1}
						type="button"
					>
						<PermissionIcon size={15} which={each} />
						<span>{t(each)}</span>
					</button>
				))}
			</div>
			<p className={styles.caption} data-full={mode.permission === "full" || undefined}>
				{t(`${mode.permission}Long`)}: {t(`${mode.permission}Text`)}
			</p>
		</>
	);
}

function SetupRow({
	models,
	now,
	onApply,
}: {
	readonly models: readonly ProviderRows[];
	readonly now: Omit<Setup, "name"> | undefined;
	readonly onApply: (setup: Setup) => void;
}) {
	const { t } = useMessages(messages);
	const [saved, save] = usePreference(Setups);
	const action = useAction();
	const [done, setDone] = useState<SetupName>();
	const keep = async (name: SetupName) => {
		if (!now) return;
		const next = [...saved.filter((each) => each.name !== name), { name, ...now }];
		const result = await action.run((ctx) => save(next, ctx));
		if (result.kind === "done") setDone(name);
	};
	return (
		<>
			<fieldset aria-label={t("setups")} className={styles.setups}>
				{SETUPS.map((name) => {
					const mine = saved.find((each) => each.name === name);
					const offered = (setup: Setup | undefined) => {
						const row = models.find(({ provider }) => provider === setup?.choice.provider);
						const model = row?.models.find((info) => info.model === setup?.choice.model);
						return setup && row && model ? { setup, row, model } : undefined;
					};
					const shown = offered(mine) ?? offered(suggested(name, models));
					if (!shown) return null;
					const { setup, row, model } = shown;
					const sub = [
						shortName(model.name).replace(/^GPT-/, ""),
						LEVEL_NAMES[setup.choice.thinking][1],
						setup.fast && t("fast"),
						setup.ultra && t("ultra"),
					]
						.filter(Boolean)
						.join(", ");
					return (
						<div className={styles.setup} key={name}>
							<button data-setup={name} onClick={() => onApply(setup)} title={sub} type="button">
								<b>
									<Mark row={row} size="13px" />
									{t(name)}
								</b>
								<small>{done === name ? t("savedSetup") : sub}</small>
							</button>
							<button
								aria-label={t("saveSetup", t(name))}
								className={styles.keep}
								disabled={!now || action.pending}
								onClick={() => void keep(name)}
								title={t("saveSetup", t(name))}
								type="button"
							>
								<svg
									aria-hidden="true"
									fill="none"
									height="12"
									stroke="currentColor"
									strokeWidth="2.2"
									viewBox="0 0 24 24"
									width="12"
								>
									<path d="M6 3h12v18l-6-5-6 5z" strokeLinejoin="round" />
								</svg>
							</button>
						</div>
					);
				})}
			</fieldset>
			{action.error ? (
				<p className={styles.error} role="alert">
					{action.error}
				</p>
			) : null}
		</>
	);
}

const COLOURS = {
	fast: ["#ffe27a", "#fff4c2", "#ffc94d"],
	ultra: ["#ff5a86", "#ffb36b", "#ffe27a", "#ff9ad0"],
	overdrive: ["#ffe27a", "#ff5a86", "#ffffff", "#ff9ad0", "#ffb36b"],
	full: ["#ff7a6b", "#ff3b3b", "#ffd1c9"],
	setup: ["#ffe27a", "#4fa3ff", "#ffffff"],
} as const;
const ORIGIN = { fast: "27% 82%", ultra: "73% 82%", overdrive: "50% 72%", full: "87% 93%", setup: "50% 16%" } as const;

/** Sparks, a flash and, for Overdrive, its word. Drawn once per effect, by CSS alone. */
function Burst({ kind }: { readonly kind: Effect["kind"] }) {
	const { t } = useMessages(messages);
	const [x, y] = ORIGIN[kind].split(" ");
	const strong = kind === "ultra" || kind === "overdrive";
	const colours = COLOURS[kind];
	return (
		<div aria-hidden className={styles.burst} data-kind={kind}>
			<div style={{ position: "absolute", left: x, top: y }}>
				{Array.from({ length: strong ? 24 : 16 }, (_, i) => {
					const angle = (i / (strong ? 24 : 16)) * Math.PI * 2 + (i % 3) * 0.2;
					const far = (strong ? 90 : 50) + ((i * 37) % 7) * (strong ? 18 : 9);
					return (
						<i
							// biome-ignore lint/suspicious/noArrayIndexKey: a spark is its position
							key={i}
							style={
								{
									"--dx": `${Math.cos(angle) * far}px`,
									"--dy": `${Math.sin(angle) * far}px`,
									"--c": colours[i % colours.length],
									"--s": `${3 + (i % 4)}px`,
									"--d": `${(i % 6) * 18}ms`,
								} as CSSProperties
							}
						/>
					);
				})}
			</div>
			{kind === "overdrive" ? <strong>{t("overdrive")}</strong> : null}
		</div>
	);
}
