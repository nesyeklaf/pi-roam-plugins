import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useRef } from "react";
import { LEVEL_NAMES, type Level } from "./capability.ts";
import styles from "./picker.module.css";
import { messages } from "./plugin.ts";

const BARS = 44;
const ULTRA_BARS = 8;

const STOPS: readonly (readonly [number, readonly [number, number, number]])[] = [
	[0, [74, 144, 210]],
	[0.3, [52, 199, 184]],
	[0.6, [236, 199, 98]],
	[0.8, [255, 140, 74]],
	[1, [255, 82, 112]],
];

/** The colour of a point on the scale, blue to red. */
function heat(at: number): string {
	const point = Math.min(1, Math.max(0, at));
	const upper = Math.max(
		1,
		STOPS.findIndex(([stop]) => point <= stop),
	);
	const [from, low] = STOPS[upper - 1]!;
	const [to, high] = STOPS[upper]!;
	const part = (point - from) / (to - from);
	return `rgb(${low.map((channel, i) => Math.round(channel + (high[i]! - channel) * part)).join(" ")})`;
}

const css = (values: Record<`--${string}`, string | number>) => values as CSSProperties;

export function Meter({
	levels,
	value,
	fast,
	ultra,
	ultraOffered,
	onPick,
}: {
	readonly levels: readonly Level[];
	readonly value: Level;
	readonly fast: boolean;
	readonly ultra: boolean;
	readonly ultraOffered: boolean;
	readonly onPick: (level: Level) => void;
}) {
	const { t } = useMessages(messages);
	const track = useRef<HTMLDivElement>(null);
	const zones: readonly Level[] = levels.filter((level) => level !== "off");
	const canStop = levels.includes("off");
	const at = zones.indexOf(value) + 1;
	const part = zones.length === 0 ? 0 : at / zones.length;
	const lit = Math.round(part * BARS);

	const step = (next: number) => {
		const level = next <= 0 ? (canStop ? "off" : zones[0]) : zones[Math.min(next, zones.length) - 1];
		if (level !== undefined && level !== value) onPick(level);
	};
	const point = (event: PointerEvent) => {
		const box = track.current?.getBoundingClientRect();
		if (box) step(Math.max(1, Math.ceil(((event.clientX - box.left) / box.width) * zones.length)));
	};
	const key = (event: KeyboardEvent) => {
		const next = {
			ArrowRight: at + 1,
			ArrowUp: at + 1,
			ArrowLeft: at - 1,
			ArrowDown: at - 1,
			Home: 1,
			End: zones.length,
		}[event.key];
		if (next === undefined) return;
		event.preventDefault();
		step(next);
	};

	return (
		<div className={styles.meter} data-fast={fast || undefined} data-ultra={ultra || undefined}>
			<div className={styles.meterHead}>
				<span className={styles.quiet}>{t("reasoning")}</span>
				<strong className={styles.level} key={value} style={css({ "--heat": heat(part) })}>
					{LEVEL_NAMES[value][0]}
				</strong>
				{ultra ? <span className={styles.plusUltra}>+ {t("ultra")}</span> : null}
				{ultra && fast ? <em className={styles.overdriveWord}>{t("overdrive")}</em> : null}
				{canStop && zones.length > 0 ? (
					<button
						aria-pressed={value === "off"}
						className={styles.offButton}
						onClick={() => step(value === "off" ? Math.ceil(zones.length / 2) : 0)}
						type="button"
					>
						{t("off")}
					</button>
				) : null}
			</div>
			{zones.length === 0 ? null : (
				<div className={styles.scale}>
					<div className={styles.main}>
						<div
							aria-label={t("reasoning")}
							aria-valuemax={zones.length}
							aria-valuemin={canStop ? 0 : 1}
							aria-valuenow={at}
							aria-valuetext={LEVEL_NAMES[value][0]}
							className={styles.track}
							data-meter=""
							onKeyDown={key}
							onPointerDown={(event) => {
								event.currentTarget.setPointerCapture(event.pointerId);
								point(event);
							}}
							onPointerMove={(event) => {
								if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event);
							}}
							ref={track}
							role="slider"
							tabIndex={0}
						>
							{Array.from({ length: BARS }, (_, i) => (
								<i
									data-lit={i < lit || undefined}
									// biome-ignore lint/suspicious/noArrayIndexKey: a bar is its position
									key={i}
									style={css({
										"--heat": heat(i / (BARS - 1)),
										"--h": `${18 + Math.round((i / (BARS - 1)) ** 1.35 * 40)}px`,
										"--d": `${Math.abs(i - lit) * 5}ms`,
									})}
								/>
							))}
							<span className={styles.thumb} style={css({ "--at": `${part * 100}%`, "--heat": heat(part) })} />
						</div>
						<div aria-hidden className={styles.zones}>
							{zones.map((level) => (
								<span data-on={level === value || undefined} key={level}>
									{LEVEL_NAMES[level][zones.length > 4 ? 1 : 0]}
								</span>
							))}
						</div>
					</div>
					{ultraOffered ? (
						<div aria-hidden className={styles.redline}>
							<div className={styles.redbars}>
								{Array.from({ length: ULTRA_BARS }, (_, i) => (
									<i
										// biome-ignore lint/suspicious/noArrayIndexKey: a bar is its position
										key={i}
										style={css({
											"--i": i,
											"--h": `${Math.round(60 * 1.14 ** i)}px`,
											"--od": `${Math.round(60 * 1.19 ** i)}px`,
										})}
									/>
								))}
							</div>
							<span className={styles.redlabel}>{t("ultra")}</span>
						</div>
					) : null}
				</div>
			)}
		</div>
	);
}
