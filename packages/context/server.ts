import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { ContextTools, SWITCHES } from "./contract.ts";
import { contextPlugin } from "./plugin.ts";

const switches = contextPlugin.thingValue(ContextTools, "switches", switchesValue(SWITCHES));
export default defineFacet((host) => {
	serveToolSwitches(host, ContextTools, SWITCHES, switches);
});
