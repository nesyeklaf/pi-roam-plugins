// The plugin on the server: tool switches and per-person GenUI dismissals.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { GENUI_SWITCHES, GenuiToolsKind } from "./contract.ts";
import { DismissalStore, serveDismissals } from "./dismissal-store.ts";
import { genuiPlugin } from "./plugin.ts";

/** The tools' switches, a value per thing. */
const Switches = genuiPlugin.thingValue(GenuiToolsKind, "switches", switchesValue(GENUI_SWITCHES));

export default defineFacet((host, self) => {
	serveDismissals(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(DismissalStore, {})).clear({ session }, ctx);
	});
	serveToolSwitches(host, GenuiToolsKind, GENUI_SWITCHES, Switches);
});
