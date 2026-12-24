// Which inputs say that a wait is over, and which snoozes one ends.
import assert from "node:assert/strict";
import { it } from "node:test";
import { Filed, FiledAt, SnoozedUntil } from "../contract.ts";
import { type SessionFacts, wokenAt } from "../grouping.ts";
import { waitIsOver } from "../waits.ts";

const sender = (attributes: string, words = "Go on") => ({
	role: "user",
	content: [
		{ type: "text", text: `<sender ${attributes}/>` },
		{ type: "text", text: words },
	],
});
const OVER = sender('kind="plugin" plugin="dbachelder.automation" name="Wait over: PR merged"');
const ANSWER = { role: "assistant", content: [{ type: "text", text: "Done." }] };

it("knows a finished wait by its input's sender, until the agent answers", () => {
	const person = sender('kind="person" person="p1" name="Dan"', String(OVER.content[0]?.text));
	const schedule = sender('kind="plugin" plugin="dbachelder.automation" name="Schedule: Wait over: x"');
	assert.equal(waitIsOver([ANSWER, OVER]), true);
	assert.equal(waitIsOver([ANSWER, OVER, person]), true);
	assert.equal(waitIsOver([OVER, ANSWER]), false);
	assert.equal(waitIsOver([ANSWER, person]), false);
	assert.equal(waitIsOver([ANSWER, schedule]), false);
	assert.equal(waitIsOver([]), false);
});

it("ends a snooze by a wait that was over after it began, and none still being written", () => {
	const filed = (state: string, until: number) =>
		({
			touchedAt: 0,
			attention: "none",
			marks: { [Filed.name]: state, [FiledAt.name]: 1000, [SnoozedUntil.name]: until },
		}) as unknown as SessionFacts;
	assert.equal(wokenAt(filed("snoozed", 9000), 1001), 1001);
	assert.equal(wokenAt(filed("snoozed", 9000), 1000), undefined);
	assert.equal(wokenAt(filed("snoozed", 9000), undefined), undefined);
	assert.equal(wokenAt(filed("snoozed", 0), 1001), undefined);
	assert.equal(wokenAt(filed("settled", 0), 1001), undefined);
});
