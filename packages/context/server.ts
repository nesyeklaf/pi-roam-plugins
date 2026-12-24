import { defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { MANAGE, switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ContextTools, Orders, SWITCHES } from "./contract.ts";
import { contextPlugin } from "./plugin.ts";

const switches = contextPlugin.thingValue(ContextTools, "switches", switchesValue(SWITCHES));
/**
 * A value of its own, so an older Pi Context never reads it. Its schema has no bounds: the method's arguments carry
 * them, and a list that breaks them anyway turns the historian off instead of breaking the thing.
 */
const orders = contextPlugin.thingValue(ContextTools, "historian-models", {
	version: 1,
	schema: Orders,
	empty: [] as { provider: string; models: string[] }[],
});
const known = [...SWITCHES, MANAGE] as const;
const inOrder = (names: readonly string[]) => known.filter((name) => names.includes(name));

export default defineFacet((host) => {
	// Not serveToolSwitches: the kind has a setting beside its switches.
	thingServer(host, ContextTools, {
		values: [switches, orders],
		implement: ({ thing, caller, self }) => {
			const off = switches.at(self, thing);
			const stored = orders.at(self, thing);
			return {
				disabled: () => self.derive([off.value], ([names]) => inOrder(names)),
				switchTool: async ({ tool, on }, ctx) => {
					// The switches as this flip wrote them, the others as the value held them then.
					let written = inOrder([]);
					await off.update((names) => {
						written = inOrder(on ? names.filter((name) => name !== tool) : [...names, tool]);
						return written;
					}, ctx);
					return written;
				},
				historianModels: () => stored.value,
				setHistorianModels: async ({ provider, models }, ctx) => {
					// A listed model may cost money or quota: agents may switch tools, but never choose it.
					if (caller.kind === "agent") throw forbidden("Only a person may set the historian models.");
					let written: { provider: string; models: string[] }[] = [];
					await stored.update((lists) => {
						// Copies: the answer outlives the update, the lists it was given do not.
						const others = lists
							.filter((list) => list.provider !== provider)
							.map((list) => ({ provider: list.provider, models: [...list.models] }));
						written = models.length ? [...others, { provider, models: [...new Set(models)] }] : others;
						return written;
					}, ctx);
					return written;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await switches.start(thing, inOrder(input.disabled), ctx);
		},
	});
});
