/** The plugin's ID in stored entry kinds and tool names, and the IDs it had before. */
const ID = "roamkit.context";
const TOOLS = "__tools__";
let former: readonly string[] = [];

/** IDs whose entries this plugin reads as its own. They come only from the user's settings file, never from a session. */
export function setFormerIds(ids: unknown): void {
	former = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && id !== "") : [];
}

export const kindName = (short: string): string => `${ID}.${short}`;

/** The entry's kind, with a former ID replaced by the current one. */
export function kindOf({ kind }: { readonly kind: string }): string {
	const id = former.find((id) => kind.startsWith(`${id}.`));
	return id === undefined ? kind : ID + kind.slice(id.length);
}

/** A tool's own name if this plugin serves or served it, else the name as it is. */
export function ownTool(name: string): string {
	const id = [ID, ...former].find((id) => name.startsWith(id.replaceAll(".", "__") + TOOLS));
	return id === undefined ? name : name.slice(id.replaceAll(".", "__").length + TOOLS.length);
}
