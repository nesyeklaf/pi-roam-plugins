import { arr, method, obj, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { contextPlugin } from "./plugin.ts";

export const SWITCHES = ["history_search", "history_read", "notebook", "inspect"] as const;

/** How many historian models one provider's list takes. */
export const MAX_MODELS = 3;

const Id = str({ min: 1, max: 200 });
/** The stored model order: one list per model provider (its thing's id). */
export const Orders = arr(obj({ provider: str(), models: arr(str()) }));

const switches = toolSwitches(SWITCHES, "Pi Context");
// The model order is Pi Context's one setting, so it lives on the switches' thing and shows in its Settings.
export const ContextTools = contextPlugin.thing("tools", {
	...switches,
	state: { ...switches.state, historianModels: Orders },
	methods: {
		...switches.methods,
		/** One provider's list, in order; an empty one removes it. */
		setHistorianModels: method(obj({ provider: Id, models: arr(Id, { max: MAX_MODELS }) }), Orders),
	},
	ticks: {
		...switches.ticks,
		read: { ...switches.ticks.read, gives: ["disabled", "historianModels"] },
		edit: { ...switches.ticks.edit, gives: ["read", "switchTool", "setHistorianModels"] },
	},
});
