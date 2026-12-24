import {
	arr,
	bool,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	plugin,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

export const picker = plugin("roamkit.model-picker");

export const messages = picker.messages({
	en: {
		choose: "Choose model",
		model: "Model",
		none: "No model",
		gone: "Not available",
		providers: "Provider",
		noProviders: "No model provider is connected.",
		addProvider: "Add a model provider",
		search: "Search models",
		noMatch: "No model matches.",
		older: (count: number) => `Show ${count} older`,
		fewer: "Show fewer",
		setups: "Saved setups",
		deep: "Deep work",
		daily: "Daily",
		quick: "Quick",
		saveSetup: (name: string) => `Save the current setup as ${name}`,
		savedSetup: "Saved",
		reasoning: "Reasoning",
		fast: "Fast",
		ultra: "Ultra",
		off: "Off",
		on: "On",
		speed: (times: string) => `${times}× speed, more usage`,
		delegates: "Delegates work",
		notOn: (model: string) => `Not on ${model}`,
		overdrive: "Overdrive",
		permission: "Permission",
		ask: "Ask",
		edits: "Edits",
		auto: "Auto",
		full: "Full",
		askLong: "Asks first",
		editsLong: "Auto-accept edits",
		autoLong: "Auto",
		fullLong: "Full access",
		askText: "Every edit and every command waits for you.",
		editsText: "Edits go through. Commands still ask.",
		autoText: "Asks before commands that look risky.",
		fullText: "Never asks. Agents can run anything on this machine.",
		approve: "Approve a tool call",
	},
	de: {
		choose: "Modell wählen",
		model: "Modell",
		none: "Kein Modell",
		gone: "Nicht verfügbar",
		providers: "Anbieter",
		noProviders: "Kein Modellanbieter ist verbunden.",
		addProvider: "Modellanbieter hinzufügen",
		search: "Modelle suchen",
		noMatch: "Kein Modell passt.",
		older: (count: number) => `${count} ältere zeigen`,
		fewer: "Weniger zeigen",
		setups: "Gespeicherte Setups",
		deep: "Deep Work",
		daily: "Alltag",
		quick: "Schnell",
		saveSetup: (name: string) => `Aktuelles Setup als ${name} speichern`,
		savedSetup: "Gespeichert",
		reasoning: "Denktiefe",
		fast: "Fast",
		ultra: "Ultra",
		off: "Aus",
		on: "An",
		speed: (times: string) => `${times}× Tempo, mehr Verbrauch`,
		delegates: "Verteilt Arbeit",
		notOn: (model: string) => `Nicht bei ${model}`,
		overdrive: "Overdrive",
		permission: "Berechtigung",
		ask: "Fragen",
		edits: "Edits",
		auto: "Auto",
		full: "Voll",
		askLong: "Fragt zuerst",
		editsLong: "Edits automatisch",
		autoLong: "Auto",
		fullLong: "Voller Zugriff",
		askText: "Jede Änderung und jeder Befehl wartet auf dich.",
		editsText: "Änderungen laufen durch. Befehle fragen weiter.",
		autoText: "Fragt vor Befehlen, die riskant aussehen.",
		fullText: "Fragt nie. Agenten können auf diesem Rechner alles ausführen.",
		approve: "Werkzeugaufruf erlauben",
	},
});

export const PERMISSIONS = ["ask", "edits", "auto", "full"] as const;
export const Permission = oneOf(...PERMISSIONS);
export type Permission = Static<typeof Permission>;

/** What the picker sets beside the model. It belongs to a session and also covers its subagents. */
export const Mode = obj({ fast: bool(), ultra: bool(), permission: Permission });
export type Mode = Static<typeof Mode>;

/** Pi without this plugin: normal speed, no delegation prompt, no gate. Installing it changes nothing by itself. */
export const BASE: Mode = { fast: false, ultra: false, permission: "full" };

export const ModePatch = obj({ fast: opt(bool()), ultra: opt(bool()), permission: opt(Permission) });
export type ModePatch = Static<typeof ModePatch>;

/** One session's mode. People who may configure the session set it; only its own worker resolves it. */
export const SessionMode = picker.remote("session-mode", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ person: union([PersonId, nul()]) }),
	state: { mode: Mode },
	methods: {
		set: method(ModePatch),
		/**
		 * The mode in effect now. A session without one takes over `person`'s choice from the start screen for good.
		 * `null`: none is saved and nobody was named.
		 */
		resolve: method(obj({ person: opt(PersonId) }), union([Mode, nul()])),
	},
	ticks: {
		configure: { gives: ["set"] },
		work: { gives: ["resolve"] },
	},
});

/** What a person picked on the start screen, for the sessions they start next. */
export const StartMode = picker.remote("start-mode", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { mode: Mode },
	methods: { set: method(ModePatch) },
});

export const SETUPS = ["deep", "daily", "quick"] as const;
export type SetupName = (typeof SETUPS)[number];
export const Setup = obj({ name: oneOf(...SETUPS), choice: ModelChoice, fast: bool(), ultra: bool() });
export type Setup = Static<typeof Setup>;

/** The setups a person replaced. One not in the list is suggested from the models on offer. */
export const Setups = picker.preference<Setup[]>("setups", {
	version: 1,
	schema: arr(Setup, { max: SETUPS.length }),
	default: [],
});

export const DETAIL_MAX = 20_000;

/** May the agent make this call? The parked call learns the answer itself, so it starts no extra turn. */
export const Approval = picker.request("approval", {
	version: 1,
	input: obj({ tool: str({ max: 200 }), detail: str({ max: DETAIL_MAX }), because: str({ max: 200 }) }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approve"),
	describe: ({ tool, detail }) => `${tool}: ${detail}`,
	waiting: "Waiting for a person to approve this call",
});
