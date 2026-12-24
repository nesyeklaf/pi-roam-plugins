import assert from "node:assert/strict";
import { it } from "node:test";
import { COMPONENTS } from "../components.ts";
import { componentNames, overview, pagesOf } from "../guide.ts";
import { COMPONENT_SCHEMAS } from "../original/src/client/genui-runtime/schema.ts";
import { checkFence } from "../original/src/plugin/validate.ts";

it("covers every component the renderer knows, and no other", () => {
	assert.deepEqual([...componentNames()].sort(), Object.keys(COMPONENT_SCHEMAS).sort());
});

it("gives examples that go out as they are", () => {
	for (const family of Object.values(COMPONENTS))
		for (const [name, { example }] of Object.entries(family)) {
			const { next, report } = checkFence(JSON.stringify({ items: example }));
			assert.equal(next, "emit_fence", `${name}: ${report}`);
			assert.ok(JSON.stringify(example).includes(`"type":"${name}"`), name);
		}
});

it("lists the components first, and explains the ones asked for", () => {
	assert.ok(overview().length < 12_000, "one answer of a script holds it");
	const pages = pagesOf(["table", "nope", "__proto__"]);
	assert.match(pages, /- columns \(required\): array/);
	assert.match(pages, /## nope\nNo such component/);
	assert.match(pages, /## __proto__\nNo such component/);
});

it("describes drafts, not an action protocol", () => {
	const instructions = overview() + pagesOf(["choices", "button", "submit", "quiz"]);
	assert.match(instructions, /editable draft/);
	assert.match(instructions, /final text/);
	assert.doesNotMatch(instructions, /genui-action/);
});
