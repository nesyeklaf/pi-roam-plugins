import type { GenuiSpec } from "../original/src/client/spec.ts";
import { walkGenuiNodes } from "../original/src/client/walk-spec.ts";

/** Walk the renderer's component slots, never strings or arbitrary chart/map data. */
export function interactive(spec: GenuiSpec): boolean {
	let prompt = false;
	walkGenuiNodes(spec, (node) => {
		switch (node.type) {
			case "quiz":
			case "choices":
			case "submit":
				prompt = true;
				break;
			case "entity-card":
				prompt ||= Boolean(node.actions?.length);
				break;
			default:
				prompt ||= "action" in node && typeof node.action === "string";
		}
	});
	return prompt;
}
