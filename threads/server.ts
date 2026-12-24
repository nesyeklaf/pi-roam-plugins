// The server's part: the marks may be set, the Selections asked for, and the sessions' pull requests and finished waits
// kept. The groups themselves are the page's.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveMarks, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { MARKS, SELECTIONS } from "./contract.ts";
import { PullStore, servePulls } from "./pulls-server.ts";
import { serveWaits, WaitStore } from "./waits-server.ts";

export default defineFacet((host, self) => {
	serveMarks(host, MARKS);
	serveSelections(host, SELECTIONS);
	servePulls(host);
	serveWaits(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(PullStore, {})).forget({ session }, ctx);
		await (await ctx.get(WaitStore, {})).forget({ session }, ctx);
	});
});
