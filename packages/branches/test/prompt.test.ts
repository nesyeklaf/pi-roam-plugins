import assert from "node:assert/strict";
import { it } from "node:test";
import { saysFolder } from "../prompt.ts";

it("finds the folder a prompt says tools run in, and not one whose path only begins alike", () => {
	for (const [folder, other] of [
		["/r/app", "/r/app-one"],
		["C:\\r\\app", "C:\\r\\app-one"],
		["C:\\r\\app", "C:\\r\\app.old"],
	] as const) {
		const said = (at: string) => [
			{ role: "system", content: `Hello.\n\nTools run on This device, in ${at}.\n\nMore.` },
			{ role: "user", content: `Tools run on This device, in ${folder}.` },
		];
		assert.equal(saysFolder(said(folder), folder), true);
		assert.equal(saysFolder(said(other), folder), false);
	}
	assert.equal(saysFolder([{ role: "system", content: "Tools run on X, in /r/app." } as never], "/r/app"), true);
});
