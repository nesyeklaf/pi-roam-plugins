// The gallery's examples: the guide's, one entry per component.

import { COMPONENTS } from "../components.ts";
import type { Sample } from "../host-api.ts";

/** Every component's example as a block's body, in the guide's order. */
export function samples(): readonly Sample[] {
	return Object.values(COMPONENTS).flatMap((family) =>
		Object.entries(family).map(([name, { example }]) => ({ name, raw: JSON.stringify({ items: example }) })),
	);
}
