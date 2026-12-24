import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { contextPlugin } from "./plugin.ts";
export const SWITCHES = ["history_search", "history_read", "notebook", "inspect"] as const;
export const ContextTools = contextPlugin.thing("tools", toolSwitches(SWITCHES, "Pi Context"));
