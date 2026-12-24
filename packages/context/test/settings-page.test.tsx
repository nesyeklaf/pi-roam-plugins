import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, type KindName } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInRows, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { SessionModels } from "../../../node_modules/@earendil-works/pi-roam/plugins/providers/contract.ts";
import { ModelRows } from "../../../node_modules/@earendil-works/pi-roam/plugins/providers/model-rows.ts";
import { ListedOrder } from "../../../node_modules/@earendil-works/pi-roam/plugins/providers/own.server.ts";
import { ModelProviderModels } from "../../../node_modules/@earendil-works/pi-roam/plugins/providers/own.ts";
import { ContextTools } from "../contract.ts";
import { HistorianModels } from "../settings-page.tsx";

const workspace = ids.workspace("pi");
const thing = ids.thing("context", ContextTools);
const params = { workspace, thing };
const READ = [] as const;

function Settings() {
	const hold = useHeld(ContextTools.contract, params, READ);
	return hold.kind === "ready" ? (
		<HistorianModels held={hold.held as never} readOnly={false} workspace={workspace} />
	) : null;
}

const model = (id: string, name: string) => ({
	model: ids.model(id),
	name,
	reasoning: false,
	contextWindow: 200_000,
	cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
});

type Lists = { provider: string; models: string[] }[];

async function open(ticks: string[], stored: Lists) {
	const lists = standInValue(stored);
	const saved: unknown[] = [];
	const provider = ids.thing("anthropic");
	const listed = standInRows("listed", ListedOrder, [{ provider, name: "Anthropic", at: 0 }] as never);
	const models = standInRows("models", ModelRows, [
		model("haiku", "Haiku"),
		model("opus", "Opus"),
		model("sonnet", "Sonnet"),
		model("tiny", "Tiny"),
	]);
	const admit = () => constant(allow({ granted: [] as never }));
	const page = await pageStandIns(
		{
			builtIns: ["things", "providers", "mentions", "transcript", "preferences", "harness"],
			tree: {
				workspace,
				kind: "pi.things.pi" as KindName,
				name: "Pi",
				things: [{ thing, kind: ContextTools.name, name: "Pi Context", ticks }],
			},
			serve: [
				standIn(
					ContextTools,
					({ self }) =>
						({
							disabled: () => constant([]),
							historianModels: () => lists.watch(self),
							switchTool: async () => [],
							setHistorianModels: async (args: Lists[number]) => {
								saved.push(args);
								const others = lists.value.filter((list) => list.provider !== args.provider);
								lists.set(args.models.length ? [...others, args] : others);
								return lists.value;
							},
						}) as never,
				),
				listed,
				models,
				{
					serve: (host) => {
						host.serve(
							SessionModels,
							(_params, _principal, _admitted, self) =>
								({
									complete: constant(true),
									providers: constant([provider]),
									listed: listed.list(self, "listed").value,
									definition: async () => null,
									typed: async () => [],
								}) as never,
							{ admit },
						);
						host.serve(
							ModelProviderModels,
							(_params, _principal, _admitted, self) =>
								({
									providerName: constant("Anthropic"),
									refreshedAt: constant({ kind: "none" }),
									defined: constant(""),
									models: models.list(self, "models").value,
								}) as never,
							{ admit },
						);
					},
				},
			],
		},
		ctx,
	);
	page.render(<Settings />);
	return { page, lists, saved, provider };
}

it(
	"adds, moves up and removes up to three models and marks one that is no longer offered",
	{ timeout: 30_000 },
	async () => {
		const { page, lists, saved, provider } = await open(
			["read", "edit"],
			[{ provider: "anthropic", models: ["retired"] }],
		);
		const rows = () => [...document.querySelectorAll("[data-model]")].map((row) => row.getAttribute("data-model"));
		const add = async (name: string) => {
			await page.user.click(await page.screen.findByRole("button", { name: /Add model/ }));
			await page.user.click(await page.screen.findByRole("menuitemradio", { name }));
		};
		try {
			await page.screen.findByText("Not available. Pi Context skips it.");
			assert.match(
				document.body.textContent ?? "",
				/each call may use your quota.*Without a list, the model of your session/,
			);
			await add("Sonnet");
			await page.screen.findByText("2. Sonnet");
			await add("Haiku");
			await page.screen.findByText("3. Haiku");
			assert.equal(page.screen.queryByRole("button", { name: /Add model/ }) === null, true, "three is the most");
			await page.user.click(page.screen.getByRole("button", { name: "Move Haiku up" }));
			await page.screen.findByText("2. Haiku");
			assert.deepEqual(rows(), ["retired", "haiku", "sonnet"]);
			assert.deepEqual(saved.at(-1), { provider, models: ["retired", "haiku", "sonnet"] });
			for (const name of ["retired", "Haiku", "Sonnet"]) {
				await page.user.click(await page.screen.findByRole("button", { name: `Remove ${name}` }));
				await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: `Remove ${name}` }), null));
			}
			assert.deepEqual(lists.value, [], "an empty list is removed, not stored");
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	},
);

it("shows the order without controls to a person who may only read", { timeout: 30_000 }, async () => {
	const { page, provider, lists } = await open(["read"], []);
	try {
		lists.set([{ provider, models: ["opus"] }]);
		await page.screen.findByText("1. Opus");
		assert.equal(page.screen.queryAllByRole("button").length, 0);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
