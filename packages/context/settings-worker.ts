/** The stored model order as the session's worker sees it: read at each use, so a change needs no restart. */
import type { Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import { ContextTools } from "./contract.ts";
import { resolveConfig } from "./src/policy.ts";
import type { ContextConfig } from "./src/types.ts";

/**
 * `config` (pi-context.json over the defaults) with the stored lists on top, the nearest Pi Context thing last. The
 * historian is off while a list cannot be read or is invalid: any other model might be one the user did not choose.
 */
export function withStoredModels(config: ContextConfig, held: Holding | null | undefined): ContextConfig {
	const off = { ...config, historian: { ...config.historian, enabled: false } };
	if (!held) return off;
	const inputs = [];
	for (const { ref } of held.things.get(ContextTools.name) ?? []) {
		// The holding gives the slot only things of this kind.
		const thing = ref as unknown as {
			readonly state: { readonly value: { readonly kind: string } };
			readonly granted: ReadonlySet<string>;
			readonly historianModels: { readonly value: readonly { provider: string; models: string[] }[] };
		};
		if (thing.state.value.kind !== "live" || !thing.granted.has("read")) return off;
		const lists = thing.historianModels.value.map(({ provider, models }) => [provider, models] as const);
		inputs.push({ historian: { modelByProvider: Object.fromEntries(lists) } });
	}
	return resolveConfig(config, ...inputs);
}
