import assert from "node:assert/strict";
import { it } from "node:test";
import { drawableOf, looksLikeBlocks } from "../web/code-block.ts";

it("takes the language written, and the body only when no language is known", () => {
	const raw = '{"items":[{"type":"text","content":"x"}]}';
	assert.equal(drawableOf({ raw, language: "dsh-ui>", open: false }), "dsh-ui");
	assert.equal(drawableOf({ raw, language: "svg", open: false }), "svg");
	assert.equal(drawableOf({ raw, language: "json", open: false }), undefined);
	assert.equal(drawableOf({ raw, language: null, open: false }), undefined);
	assert.equal(drawableOf({ raw, language: undefined, open: undefined }), "dsh-ui");
	assert.equal(looksLikeBlocks('{"items":[1,2]}'), false);
});
