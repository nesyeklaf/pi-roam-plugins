// The side pane on the build that has component tests: a real session worker and its real rule engine.
// roam-test: server test-active/server.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { Pane } from "../web.tsx";
import { makeSession } from "./pane.node.ts";

async function open(as: "editor" | "viewer") {
	const page = await componentPage({ as });
	const session = await makeSession(page.team);
	page.render(<Pane session={session} conversation={"1" as never} />);
	await page.screen.findByText("Standing rules");
	return page;
}

it("shows the budget and lets an editor add, edit and remove rules", async () => {
	const page = await open("editor");
	await page.screen.findByText("Estimated tokens");
	await page.screen.findByText(/^Cuts/);
	const field = () => page.screen.getByRole("textbox", { name: "New rule" }) as HTMLTextAreaElement;
	const press = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
	await page.user.type(field(), "Never push.");
	await press("Add rule");
	await page.screen.findByText("Never push.", { selector: "div" });
	assert.equal(field().value, "");
	await press("Edit");
	const editor = page.screen.getByRole("textbox", { name: "Rule text" });
	await page.user.clear(editor);
	await page.user.type(editor, "Use port 9.");
	await press("Save");
	await page.screen.findByText("Use port 9.", { selector: "div" });
	await press("Remove");
	await page.screen.findByText("No rules yet.");
	await page.loaded();
	assert.deepEqual(page.errors, []);
});

it("shows a reader the rules without controls", async () => {
	const page = await open("viewer");
	await page.screen.findByText("No rules yet.");
	await page.loaded();
	assert.equal(page.screen.queryAllByRole("button").length, 0);
	assert.equal(page.screen.queryAllByRole("textbox").length, 0);
	assert.deepEqual(page.errors, []);
});
