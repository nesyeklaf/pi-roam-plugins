import type { Context } from "@earendil-works/pi-roam/v1";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	CheckRow,
	ErrorLine,
	HistoryIcon,
	NotAvailable,
	plugin,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	type EntryRendererProps,
	entryRenderer,
	SessionParts,
	type SidePartProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { ContextTools, SWITCHES } from "./contract.ts";
import {
	Inspector,
	type Rule,
	type RuleChange,
	type RuleRejection,
	type Rules,
	type Status,
	Stop,
	type StopReason,
} from "./own.ts";
import css from "./pane.module.css";
import { contextPlugin } from "./plugin.ts";
import { HistorianModels, settingsMessages } from "./settings-page.tsx";
import { UNTRUSTED_RETRY_AT } from "./src/diagnostics.ts";
import type { CutRecord } from "./src/types.ts";

const messages = contextPlugin.messages({
	en: {
		title: "Pi Context",
		note: "Recover shortened tool outputs and keep notes for the current conversation. These switches control the tools, not automatic context management.",
		hidden: "No Pi Context tools here or below.",
		search: "Search raw history",
		read: "Read original entries",
		notebook: "Read and write notebook",
		notebookSize: "Notebook size",
		"cut_cold-prune": "Old tool output shortened after a pause",
		"cut_warm-prune": "Old tool output shortened",
		"cut_swap-handoff": "Older work replaced by summaries",
		"cut_fallback-cut": "Older work replaced by excerpts",
		"cut_step-replace": "Finished step replaced",
		"cut_step-release": "Step shortened",
		inspect: "Inspect context",
		undo: "Undo",
		refresh: "Refresh",
		usage: "Estimated tokens",
		hiddenIds: "Hidden entries · last 50 IDs",
		cuts: "Cuts",
		system: "System",
		user: "User",
		assistant: "Assistant",
		toolResults: "Tools",
		other: "Other",
		chapters: "Chapters",
		samples: "Samples",
		restored: "Restored",
		waiting: "Budget available after the next model request.",
		loading: "Loading…",
		editor: "Editor access required.",
		historian: "Historian",
		attempts: "Calls",
		charged: "Reported usage",
		chargedNote: "Totals for this conversation. Calls without reported usage add no tokens.",
		"replaced_step-replace": (from: string, to: string) => `Entries ${from}–${to} replaced by their summary`,
		"replaced_step-release": (from: string, to: string) =>
			`Entries ${from}–${to} shortened, not known to be finished`,
		reopenedKept: (from: string, to: string) =>
			`Reopened step stays summarized: the original does not fit (entries ${from}–${to})`,
		archived: "Archived chapters",
		archivedLine: (id: string, from: string, to: string) => `${id} · entries ${from}–${to}`,
		rules: "Standing rules",
		rulesNote: "Sent with every request. The model adds rules from your messages; you can change them here.",
		rulesNoteRead:
			"Sent with every request. The model adds rules from messages; people who may configure the session can change them.",
		rulesSize: (used: string, limit: string) => `Size: ${used} of ${limit} tokens`,
		noRules: "No rules yet.",
		byUser: "Added by a person",
		byModel: "Model",
		source: (entry: string) => `Source: entry ${entry}`,
		cited: "Cited message",
		newRule: "New rule",
		addRule: "Add rule",
		ruleText: "Rule text",
		edit: "Edit",
		save: "Save",
		cancel: "Cancel",
		remove: "Remove",
		"stop_rules-full":
			"Pi Context did not add a standing rule: the list is full. Remove or shorten a rule in the Pi Context pane.",
		rejected_full: "Not saved: the list would exceed its limit. Shorten or remove a rule first.",
		rejected_empty: "Not saved: the rule is empty.",
		rejected_gone: "Not saved: this rule was changed or removed in the meantime. The list is now up to date.",
		off_models:
			"The historian is off: the model list in the settings is unreadable or invalid. Correct it in the Pi Context settings.",
		since: "Counted since",
		failures: "Failures in a row",
		retryAt: "Paused until",
		pauseReason: "Paused because",
		pause_failures: "Calls failed repeatedly",
		pause_cancelled: "Calls were cancelled repeatedly after history or model changes",
		pause_storage: "A save failed",
		pause_unreadable: "The saved state is unreadable",
		candidates: "Chapter candidates",
		used: "Chapters used in answered requests",
		events: "Recent historian events",
		attempt: "Attempt",
		reserved: "Reserved",
		actual: "Actual",
		estimated: "Estimated",
		unreported: "Usage not reported",
		input: "in",
		output: "out",
		event_skipped: "Model skipped",
		event_start: "Call started",
		event_response: "Response received",
		event_failed: "Failed",
		event_delivered: "Delivered, save unconfirmed",
		event_committed: "Chapter saved",
		event_discarded: "Chapter discarded",
		error_timeout: "Time limit reached",
		error_aborted: "Aborted",
		error_auth: "Sign-in or permission",
		"error_rate-limit": "Rate limit",
		error_overflow: "Request too large",
		error_provider: "Provider error",
		error_truncated: "Answer cut off",
		error_validation: "Unusable answer",
		error_storage: "Save failed",
		"stop_prompt-too-large":
			"Pi Context did not send this request: the instructions, tool descriptions and standing rules alone are over the model's limit, so a shorter message would not help. Use a model with a larger context window, turn off tools, or remove standing rules.",
		"warning_config-invalid":
			"pi-context.json is unreadable or invalid: the historian is off until you fix it and reload.",
		"warning_diagnostics-unsaved": "Historian diagnostics could not be saved.",
		"warning_historian-unavailable": "Historian unavailable; the fallback remains enabled.",
		"stop_too-large":
			"Pi Context did not send this request: it is too large for the model, even after shortening. Save large text as a file so it can be read in parts, then send a shorter message.",
		stop_unverifiable:
			"Pi Context did not send this request: it could not check its size. Send your message again. If that fails too, start a new session.",
		"stop_history-changed":
			"Pi Context did not send this request: the history changed during the check. Send your message again.",
		"stop_summary-failed":
			"Pi Context did not send this request: the summary that would have made it fit failed. Send your message again. If that fails too, switch to a model with a larger context window.",
		stop_overflow:
			"The provider rejected this request as too long, and Pi Context could not shorten it safely. Save large text as a file so it can be read in parts, then send a shorter message.",
	},
	de: {
		title: "Pi Context",
		note: "Gekürzte Tool-Ausgaben nachlesen und Notizen zur Unterhaltung führen. Diese Schalter steuern die Tools, nicht die automatische Kontextverwaltung.",
		hidden: "Hier und darunter sind die Pi-Context-Tools deaktiviert.",
		search: "Verlauf durchsuchen",
		read: "Originaleinträge lesen",
		notebook: "Notizbuch lesen und schreiben",
		notebookSize: "Größe des Notizbuchs",
		"cut_cold-prune": "Alte Tool-Ausgaben nach einer Pause gekürzt",
		"cut_warm-prune": "Alte Tool-Ausgaben gekürzt",
		"cut_swap-handoff": "Ältere Arbeit durch Zusammenfassungen ersetzt",
		"cut_fallback-cut": "Ältere Arbeit durch Auszüge ersetzt",
		"cut_step-replace": "Abgeschlossenen Schritt ersetzt",
		"cut_step-release": "Schritt gekürzt",
		inspect: "Kontext prüfen",
		undo: "Rückgängig",
		refresh: "Aktualisieren",
		usage: "Geschätzte Tokens",
		hiddenIds: "Ausgeblendete Einträge · letzte 50 IDs",
		cuts: "Kürzungen",
		system: "System",
		user: "Nutzer",
		assistant: "Assistent",
		toolResults: "Tools",
		other: "Sonstige",
		chapters: "Kapitel",
		samples: "Messungen",
		restored: "Wiederhergestellt",
		waiting: "Budget nach der nächsten Modellanfrage verfügbar.",
		loading: "Lädt…",
		editor: "Editor-Rechte erforderlich.",
		historian: "Historian",
		attempts: "Aufrufe",
		charged: "Gemeldeter Verbrauch",
		chargedNote: "Summen für diese Unterhaltung. Aufrufe ohne gemeldeten Verbrauch zählen keine Tokens.",
		"replaced_step-replace": (from: string, to: string) =>
			`Einträge ${from}–${to} durch ihre Zusammenfassung ersetzt`,
		"replaced_step-release": (from: string, to: string) =>
			`Einträge ${from}–${to} gekürzt, nicht als abgeschlossen bekannt`,
		reopenedKept: (from: string, to: string) =>
			`Wieder geöffneter Schritt bleibt gekürzt: Das Original passt nicht (Einträge ${from}–${to})`,
		archived: "Archivierte Kapitel",
		archivedLine: (id: string, from: string, to: string) => `${id} · Einträge ${from}–${to}`,
		rules: "Feste Regeln",
		rulesNote:
			"Werden mit jeder Anfrage gesendet. Das Modell legt Regeln aus deinen Nachrichten an; hier kannst du sie ändern.",
		rulesNoteRead:
			"Werden mit jeder Anfrage gesendet. Das Modell legt Regeln aus Nachrichten an; ändern kann sie, wer die Sitzung konfigurieren darf.",
		rulesSize: (used: string, limit: string) => `Größe: ${used} von ${limit} Tokens`,
		noRules: "Noch keine Regeln.",
		byUser: "Von einer Person",
		byModel: "Modell",
		source: (entry: string) => `Quelle: Eintrag ${entry}`,
		cited: "Zitierte Nachricht",
		newRule: "Neue Regel",
		addRule: "Regel hinzufügen",
		ruleText: "Regeltext",
		edit: "Bearbeiten",
		save: "Speichern",
		cancel: "Abbrechen",
		remove: "Entfernen",
		"stop_rules-full":
			"Pi Context hat keine feste Regel hinzugefügt: Die Liste ist voll. Entferne oder kürze eine Regel im Pi-Context-Bereich.",
		rejected_full:
			"Nicht gespeichert: Die Liste würde ihre Grenze überschreiten. Kürze oder entferne zuerst eine Regel.",
		rejected_empty: "Nicht gespeichert: Die Regel ist leer.",
		rejected_gone:
			"Nicht gespeichert: Diese Regel wurde inzwischen geändert oder entfernt. Die Liste ist jetzt aktuell.",
		off_models:
			"Der Historian ist aus: die Modellliste in den Einstellungen ist nicht lesbar oder ungültig. Korrigiere sie in den Pi-Context-Einstellungen.",
		since: "Gezählt seit",
		failures: "Fehler in Folge",
		retryAt: "Pausiert bis",
		pauseReason: "Grund der Pause",
		pause_failures: "Aufrufe sind wiederholt fehlgeschlagen",
		pause_cancelled: "Aufrufe wurden nach Änderungen an Verlauf oder Modell wiederholt abgebrochen",
		pause_storage: "Ein Speichern ist fehlgeschlagen",
		pause_unreadable: "Der gespeicherte Stand ist nicht lesbar",
		candidates: "Mögliche Kapitel",
		used: "In beantworteten Anfragen genutzte Kapitel",
		events: "Letzte Historian-Ereignisse",
		attempt: "Versuch",
		reserved: "Reserviert",
		actual: "Tatsächlich",
		estimated: "Geschätzt",
		unreported: "Verbrauch nicht gemeldet",
		input: "Eingabe",
		output: "Ausgabe",
		event_skipped: "Modell übersprungen",
		event_start: "Aufruf gestartet",
		event_response: "Antwort erhalten",
		event_failed: "Fehlgeschlagen",
		event_delivered: "Übergeben, Speicherung unbestätigt",
		event_committed: "Kapitel gespeichert",
		event_discarded: "Kapitel verworfen",
		error_timeout: "Zeitlimit erreicht",
		error_aborted: "Abgebrochen",
		error_auth: "Anmeldung oder Berechtigung",
		"error_rate-limit": "Ratenlimit",
		error_overflow: "Anfrage zu groß",
		error_provider: "Anbieterfehler",
		error_truncated: "Antwort abgeschnitten",
		error_validation: "Antwort unbrauchbar",
		error_storage: "Speichern fehlgeschlagen",
		"stop_prompt-too-large":
			"Pi Context hat diese Anfrage nicht gesendet: Anweisungen, Tool-Beschreibungen und feste Regeln allein überschreiten die Grenze des Modells, eine kürzere Nachricht hilft daher nicht. Nimm ein Modell mit größerem Kontextfenster, schalte Tools ab oder entferne feste Regeln.",
		"warning_config-invalid":
			"pi-context.json ist nicht lesbar oder ungültig: Der Historian ist aus, bis du die Datei korrigierst und neu lädst.",
		"warning_diagnostics-unsaved": "Die Diagnosedaten des Historians konnten nicht gespeichert werden.",
		"warning_historian-unavailable": "Der Historian ist nicht verfügbar; der Rückfall bleibt aktiv.",
		"stop_too-large":
			"Pi Context hat die Anfrage nicht gesendet: Sie ist auch gekürzt zu groß für das Modell. Speichere große Texte als Datei, damit sie in Teilen gelesen werden können, und sende eine kürzere Nachricht.",
		stop_unverifiable:
			"Pi Context hat die Anfrage nicht gesendet: Die Größe ließ sich nicht prüfen. Sende deine Nachricht erneut. Schlägt das wieder fehl, starte eine neue Sitzung.",
		"stop_history-changed":
			"Pi Context hat die Anfrage nicht gesendet: Der Verlauf hat sich während der Prüfung geändert. Sende deine Nachricht erneut.",
		"stop_summary-failed":
			"Pi Context hat die Anfrage nicht gesendet: Die Zusammenfassung, mit der sie gepasst hätte, ist fehlgeschlagen. Sende deine Nachricht erneut. Schlägt das wieder fehl, wechsle zu einem Modell mit größerem Kontextfenster.",
		stop_overflow:
			"Der Anbieter hat die Anfrage als zu lang abgelehnt, und Pi Context konnte sie nicht sicher kürzen. Speichere große Texte als Datei, damit sie in Teilen gelesen werden können, und sende eine kürzere Nachricht.",
	},
});
const token = plugin("roamkit.context").sidePart<undefined>("panel");
const none = [] as const;
export function Pane({ session, conversation }: Pick<SidePartProps<undefined>, "session" | "conversation">) {
	const hold = useHeld(Inspector, { session }, none);
	const { t } = useMessages(messages);
	if (hold.kind === "loading") return <p>{t("loading")}</p>;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { read, configure } = hold.held.can;
	const key = `${session}-${conversation}`;
	if (configure) return <Report key={key} api={configure} conversation={conversation} />;
	if (!read) return <p>{t("editor")}</p>;
	return (
		<div className={css.pane}>
			<StandingRules key={key} api={read} conversation={conversation} revision={0} />
		</div>
	);
}
/** The rules the model gets with every request. Without `edit` the list is read-only. */
function StandingRules({
	api,
	edit,
	conversation,
	revision,
}: {
	api: Access<typeof Inspector, "read"> | Access<typeof Inspector, "configure">;
	edit?: Access<typeof Inspector, "configure"> | undefined;
	conversation: ConversationKey;
	revision: number;
}) {
	const { t, locale } = useMessages(messages);
	const { overlap, run, pending, error } = useAction(api);
	const [data, set] = useState<Rules>();
	// `at` is the field that was submitted: a rule's id, or "" for the new rule.
	const [rejected, reject] = useState<{ why: RuleRejection; at: string }>();
	const [added, setAdded] = useState("");
	const [editing, setEditing] = useState<Pick<Rule, "id" | "text">>();
	useEffect(() => {
		let alive = true;
		void revision;
		reject(undefined);
		void overlap((ctx) => api.rules({ conversation }, ctx)).then((r) => {
			if (alive && r.kind === "done") set(r.value as Rules);
		});
		return () => {
			alive = false;
		};
	}, [api, conversation, revision, overlap]);
	// True once saved, so that a rejected text stays in its field.
	const change = async (at: string, call: (ctx: Context) => Promise<unknown>) => {
		reject(undefined);
		const r = await run(call);
		if (r.kind !== "done") return false;
		const next = r.value as RuleChange;
		set(next);
		reject(next.rejected && { why: next.rejected, at });
		return !next.rejected;
	};
	if (!data) return error ? <ErrorLine text={error} /> : null;
	const n = (v: number) => v.toLocaleString(locale);
	const failure = rejected && <ErrorLine text={t(`rejected_${rejected.why}`)} />;
	// A rule that is gone has no field left to stand under.
	const inList = !!editing && editing.id === rejected?.at && data.rules.some((rule) => rule.id === editing.id);
	return (
		<section>
			<strong>{t("rules")}</strong>
			<small className={css.block}>{t(edit ? "rulesNote" : "rulesNoteRead")}</small>
			<small className={css.block}>{t("rulesSize", n(data.used), n(data.limit))}</small>
			{error && <ErrorLine text={error} />}
			{rejected?.at && !inList && failure}
			{!data.rules.length && <p>{t("noRules")}</p>}
			<ul>
				{data.rules.map((rule) => (
					<li key={rule.id}>
						{editing && editing.id === rule.id ? (
							<textarea
								aria-label={t("ruleText")}
								value={editing.text}
								onChange={(e) => setEditing({ id: rule.id, text: e.target.value })}
							/>
						) : (
							<div className={css.rule}>{rule.text}</div>
						)}
						{editing?.id === rule.id && rejected?.at === rule.id && failure}
						<small>
							{[
								t(rule.author === "user" ? "byUser" : "byModel"),
								rule.sourceEntryId && t("source", rule.sourceEntryId),
							]
								.filter(Boolean)
								.join(" · ")}
						</small>
						{rule.author === "model" && rule.excerpt && (
							<figure className={css.cited}>
								<figcaption>{t("cited")}</figcaption>
								<blockquote>{rule.excerpt}</blockquote>
							</figure>
						)}
						{edit &&
							(editing?.id === rule.id ? (
								<div className={css.actions}>
									<button
										type="button"
										disabled={pending || !editing.text.trim()}
										onClick={async () => {
											const { id, text } = editing;
											if (await change(id, (ctx) => edit.editRule({ conversation, id, text }, ctx)))
												setEditing(undefined);
										}}
									>
										{t("save")}
									</button>
									<button
										type="button"
										onClick={() => {
											reject(undefined);
											setEditing(undefined);
										}}
									>
										{t("cancel")}
									</button>
								</div>
							) : (
								<div className={css.actions}>
									<button
										type="button"
										disabled={pending}
										onClick={() => {
											reject(undefined);
											setEditing(rule);
										}}
									>
										{t("edit")}
									</button>
									<button
										type="button"
										disabled={pending}
										onClick={() =>
											void change(rule.id, (ctx) => edit.removeRule({ conversation, id: rule.id }, ctx))
										}
									>
										{t("remove")}
									</button>
								</div>
							))}
					</li>
				))}
			</ul>
			{edit && (
				<>
					<textarea aria-label={t("newRule")} value={added} onChange={(e) => setAdded(e.target.value)} />
					{rejected?.at === "" && failure}
					<button
						type="button"
						disabled={pending || !added.trim()}
						onClick={async () => {
							if (await change("", (ctx) => edit.addRule({ conversation, text: added }, ctx))) setAdded("");
						}}
					>
						{t("addRule")}
					</button>
				</>
			)}
		</section>
	);
}
/** Why a request was not sent, where the person asked. The model never sees this entry. */
function StopNotice({ reason }: { reason: StopReason }) {
	const { t } = useMessages(messages);
	return <ErrorLine text={t(`stop_${reason}`)} />;
}
const StopRow = ({ entry }: EntryRendererProps<{ reason: StopReason }>) => <StopNotice reason={entry.data.reason} />;
function Historian({ historian }: { historian: NonNullable<Status["historian"]> }) {
	const { t, locale } = useMessages(messages);
	const { budget, events, since, off, candidates, used } = historian;
	const n = (v: number) => v.toLocaleString(locale);
	const tokens = (input?: number, output?: number) =>
		[input !== undefined && `${n(input)} ${t("input")}`, output !== undefined && `${n(output)} ${t("output")}`]
			.filter(Boolean)
			.join(" · ");
	// A start holds the reservation; a finished call holds only what the provider reported.
	const usage = ({ type, inputTokens, outputTokens }: (typeof events)[number]) => {
		const count = tokens(inputTokens, outputTokens);
		if (type === "start") return count && `${t("reserved")}: ${count}`;
		if (type === "skipped") return count && `${t("estimated")}: ${count}`;
		if (count) return `${t("actual")}: ${count}`;
		// Storage failures carry no duration: they are not a provider call.
		return type === "response" || type === "failed" ? t("unreported") : "";
	};
	const unreadable = budget.retryAt === UNTRUSTED_RETRY_AT;
	const paused = unreadable || budget.retryAt > Date.now();
	const reason = unreadable ? "unreadable" : budget.pausedBy;
	const rows: [string, string][] = [
		...(since ? [[t("since"), new Date(since).toLocaleString(locale)] as [string, string]] : []),
		[t("attempts"), n(budget.attempts)],
		[t("charged"), tokens(budget.inputTokens, budget.outputTokens)],
		[t("failures"), n(budget.failures)],
		...(paused && !unreadable
			? [[t("retryAt"), new Date(budget.retryAt).toLocaleTimeString(locale)] as [string, string]]
			: []),
		...(paused && reason ? [[t("pauseReason"), t(`pause_${reason}`)] as [string, string]] : []),
		[t("candidates"), n(candidates)],
		[t("used"), n(used)],
	];
	return (
		<section>
			<strong>{t("historian")}</strong>
			{off && <p>{t("off_models")}</p>}
			{rows.map(([label, value]) => (
				<div key={label}>
					<span>{label}</span>
					<b>{value}</b>
				</div>
			))}
			<small>{t("chargedNote")}</small>
			<details>
				<summary>
					{t("events")} ({events.length})
				</summary>
				<ul>
					{events.toReversed().map((event) => (
						<li key={[event.at, event.type, event.fromEntryId, event.modelKey, event.attempt].join("|")}>
							<b>
								{t(`event_${event.type}`)}
								{event.errorClass && ` · ${t(`error_${event.errorClass}`)}`}
							</b>
							<small>
								{[
									new Date(event.at).toLocaleTimeString(locale),
									// "provider/model": the provider part is its thing's id, noise to a reader.
									event.modelKey?.slice(event.modelKey.indexOf("/") + 1),
									event.attempt && `${t("attempt")} ${event.attempt}`,
									event.durationMs !== undefined &&
										`${(event.durationMs / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`,
								]
									.filter(Boolean)
									.join(" · ")}
							</small>
							<small>{usage(event)}</small>
						</li>
					))}
				</ul>
			</details>
		</section>
	);
}
function Report({ api, conversation }: { api: Access<typeof Inspector, "configure">; conversation: ConversationKey }) {
	const { t, locale } = useMessages(messages);
	const { overlap, run, pending, error } = useAction(api);
	const [data, set] = useState<Status>();
	const [revision, refresh] = useState(0);
	useEffect(() => {
		let alive = true;
		void revision;
		void overlap((ctx) => api.report({ conversation }, ctx)).then((r) => {
			if (alive && r.kind === "done") set(r.value as Status);
		});
		return () => {
			alive = false;
		};
	}, [api, conversation, revision, overlap]);
	const undo = async (id: string) => {
		const r = await run((ctx) => api.undo({ conversation, id }, ctx));
		if (r.kind === "done") set(r.value as Status);
	};
	const n = (v: number) => v.toLocaleString(locale);
	return (
		<div className={css.pane}>
			<header>
				<strong>{data?.model || t("title")}</strong>
				<button type="button" disabled={pending} onClick={() => refresh((r) => r + 1)}>
					{t("refresh")}
				</button>
			</header>
			{error && <ErrorLine text={error} />}
			{data?.stop && <StopNotice reason={data.stop} />}
			{data && (
				<>
					<section>
						<small>{t("usage")}</small>
						<div className={css.total}>
							{n(data.tokens.total)}
							{data.max > 0 && ` / ${n(data.max)}`}
						</div>
						{data.max > 0 ? (
							<progress aria-label={t("usage")} value={data.tokens.total} max={data.max} />
						) : (
							<small>{t("waiting")}</small>
						)}
						{(["system", "user", "assistant", "toolResults", "other"] as const).map((k) => (
							<div key={k}>
								<span>{t(k)}</span>
								<b>{n(data.tokens[k])}</b>
							</div>
						))}
					</section>
					<section>
						<div>
							{t("samples")}
							<b>
								{data.samples} ·{" "}
								{data.ratio.toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 })}{" "}
								tok/char
							</b>
						</div>
						<div>
							{t("chapters")}
							<b>
								{data.chapters}
								{data.running ? " …" : ""}
							</b>
						</div>
						<div>
							{t("notebookSize")}
							<b>{n(data.bytes)} B</b>
						</div>
						{data.warning && <p>{t(`warning_${data.warning}`)}</p>}
					</section>
					<StandingRules api={api} edit={api} conversation={conversation} revision={revision} />
					{data.historian && <Historian historian={data.historian} />}
					<section>
						<strong>
							{t("cuts")} · {data.cuts.length}
						</strong>
						{data.cuts.toReversed().map((c) => (
							<div key={c.id}>
								<span title={c.id}>
									{c.reopened && c.from && c.to ? (
										t("reopenedKept", c.from, c.to)
									) : (
										<>
											{(c.trigger === "step-replace" || c.trigger === "step-release") && c.from && c.to
												? t(`replaced_${c.trigger}`, c.from, c.to)
												: t(`cut_${c.trigger as CutRecord["trigger"]}`)}
											<br />
											{n(c.before)} → {n(c.after)}
										</>
									)}
								</span>
								{c.undone ? (
									<small>{t("restored")}</small>
								) : (
									<button type="button" disabled={pending} onClick={() => void undo(c.id)}>
										{t("undo")}
									</button>
								)}
							</div>
						))}
					</section>
					{!!data.archived?.length && (
						<details>
							<summary>
								{t("archived")} ({data.archived.length})
							</summary>
							<ul>
								{data.archived.map((chapter) => (
									<li key={chapter.id}>{t("archivedLine", chapter.id, chapter.from, chapter.to)}</li>
								))}
							</ul>
						</details>
					)}
					<details>
						<summary>
							{t("hiddenIds")} ({data.hidden})
						</summary>
						<code>{data.ids.join(", ")}</code>
					</details>
				</>
			)}
		</div>
	);
}
export default defineFacet((_host, self) => {
	// Only one contribution is allowed.
	self.contribute(Translations, [...messages.translations, ...settingsMessages.translations]);
	entryRenderer(self, Stop, StopRow);
	const title = messages.message("title");
	self.contribute(SessionParts, [sidePart({ token, title, icon: HistoryIcon, component: Pane })]);
	switchesPage(self, ContextTools, {
		title,
		icon: HistoryIcon,
		makeRow: CheckRow,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		more: HistorianModels,
		switches: SWITCHES,
		labels: {
			history_read: { label: messages.message("read") },
			history_search: { label: messages.message("search") },
			notebook: { label: messages.message("notebook") },
			inspect: { label: messages.message("inspect") },
		},
	});
});
