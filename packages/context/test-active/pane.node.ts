// Server work of `pane.test.tsx`: a real session, so that the pane talks to the session's real worker.
import { BACKGROUND_CONTEXT, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { caseServer, owner } from "@earendil-works/pi-roam/v1/testing";

export async function makeSession(workspace: WorkspaceId): Promise<SessionId> {
	// Made by the owner: whoever makes a session owns it.
	const { person } = await owner(caseServer(), BACKGROUND_CONTEXT);
	return caseServer().host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const input = { model: null, location: null };
		const by = { kind: "person", person } as const;
		const made = await makeWorkspace(things, SessionWorkspace, { workspace, name: "Pane", input, by }, ctx);
		return sessionOf(made.workspace);
	}, BACKGROUND_CONTEXT);
}
