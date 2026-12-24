// The model order on the build that has component tests (`v1/testing/component`): a real server, a real Chromium.
// roam-test: plugins ../../node_modules/@earendil-works/pi-roam/src/api/v1/testing/faux-model-provider
// roam-test: server test-active/server.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { FauxModelProvider } from "../../../node_modules/@earendil-works/pi-roam/src/api/v1/testing/faux-model-provider/contract.ts";
import { ContextTools } from "../contract.ts";
import { HistorianModels } from "../settings-page.tsx";

const READ = [] as const;

async function open(as: "owner" | "viewer") {
	const page = await componentPage({ as });
	await page.make(FauxModelProvider, { name: "Faux", input: {} });
	const thing = await page.make(ContextTools, { name: "Here", input: { disabled: [] } });
	const params = { workspace: page.team, thing };
	function Settings() {
		const hold = useHeld(ContextTools.contract, params, READ);
		return hold.kind === "ready" ? (
			<HistorianModels held={hold.held as never} readOnly={as === "viewer"} workspace={page.team} />
		) : null;
	}
	page.render(<Settings />);
	return page;
}

const rows = () => [...document.querySelectorAll("[data-model]")].map((row) => row.getAttribute("data-model"));

it("adds, moves up and removes models", async () => {
	const page = await open("owner");
	const add = async (name: string) => {
		await page.user.click(await page.screen.findByRole("button", { name: /Add model/ }));
		await page.user.click(await page.screen.findByRole("menuitemradio", { name }));
	};
	await add("faux-1");
	await page.screen.findByText("1. faux-1");
	await add("faux-thinking");
	await page.screen.findByText("2. faux-thinking");
	await page.user.click(await page.screen.findByRole("button", { name: "Move faux-thinking up" }));
	await page.screen.findByText("1. faux-thinking");
	assert.deepEqual(rows(), ["faux-thinking", "faux-1"]);
	await page.user.click(await page.screen.findByRole("button", { name: "Remove faux-1" }));
	await page.screen.findByRole("button", { name: /Add model/ });
	await page.loaded();
	assert.deepEqual(rows(), ["faux-thinking"]);
	assert.deepEqual(page.errors, []);
});

it("gives a reader no controls", async () => {
	const page = await open("viewer");
	await page.screen.findByText("Background summary models");
	await page.loaded();
	assert.equal(page.screen.queryAllByRole("button").length, 0);
	assert.deepEqual(page.errors, []);
});

/** What a model's row cuts off: text wider than its box, or a button outside its box (to the left `scrollWidth` misses). */
const clipped = () =>
	[...document.querySelectorAll<HTMLElement>("[data-model], [data-model] *")]
		.filter((e) => getComputedStyle(e).overflowX !== "visible")
		.flatMap((e) => {
			const box = e.getBoundingClientRect();
			const outside = [...e.querySelectorAll("button")].filter((button) => {
				const { left, right } = button.getBoundingClientRect();
				return left < box.left - 1 || right > box.right + 1;
			});
			return [...(e.scrollWidth > e.clientWidth ? [e] : []), ...outside].map((cut) => cut.textContent);
		});

it("shows a long model id in full, with its buttons, on a phone", async () => {
	// Unavailable, so the id is its name; second, so its row has both buttons, which are longest in German.
	const long = "anthropic/claude-a-retired-model-with-a-long-identifier-and-date-2025-09-29";
	const page = await componentPage({ as: "owner" });
	const provider = await page.make(FauxModelProvider, { name: "Faux", input: {} });
	const thing = await page.make(ContextTools, { name: "Here", input: { disabled: [] } });
	let save = async () => {};
	function Settings() {
		const hold = useHeld(ContextTools.contract, { workspace: page.team, thing }, READ);
		if (hold.kind !== "ready") return null;
		const set = (hold.held.can as { edit?: { setHistorianModels: (...args: unknown[]) => Promise<void> } }).edit
			?.setHistorianModels;
		if (set) save = () => set({ provider, models: ["faux-1", long] }, BACKGROUND_CONTEXT);
		return <HistorianModels held={hold.held as never} readOnly={false} workspace={page.team} />;
	}
	await page.setViewport({ width: 390, height: 844, phone: true });
	page.setLanguage("de");
	page.render(<Settings />);
	await page.screen.findByText("Modelle für Hintergrund-Zusammenfassungen");
	await page.loaded();
	await save();
	for (const width of [390, 320]) {
		await page.setViewport({ width, height: 844, phone: true });
		await page.screen.findByText(`2. ${long}`);
		await page.loaded();
		assert.deepEqual(clipped(), [], `${width}px`);
		assert.ok(document.documentElement.scrollWidth <= width, `${width}px scrolls sideways`);
	}
	assert.deepEqual(page.errors, []);
});
