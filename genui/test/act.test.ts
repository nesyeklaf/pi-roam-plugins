import assert from "node:assert/strict";
import { it } from "node:test";
import type { GenuiSpec } from "../original/src/client/spec.ts";
import { actText } from "../web/act.ts";

it("uses labels in display order, never IDs, unknown metadata or password values", () => {
	const form: GenuiSpec = {
		title: "Hotel",
		items: [
			{ type: "input", id: "internal_1", label: "Guest" },
			{ type: "radio", group: "size", label: "Room", options: ["Double", "Single"] },
			{ type: "checkbox", group: "extras", label: "Breakfast" },
			{ type: "input", id: "token", label: "Secret", inputType: "password" },
			{ type: "map", id: "destination", locations: [{ id: "id99", label: "Berlin", coordinates: [13, 52] }] },
		],
	};
	assert.equal(
		actText(form, {
			type: "submit",
			label: "Book",
			answers: { extras: ["Breakfast"], size: "Double" },
			fields: { token: "sensitive", destination: "id99", internal_1: "Ann", absent: "stale" },
			total: 3,
		}),
		"Hotel\nBook\nGuest: Ann\nRoom: Double\nSelected: Breakfast\nPlace: Berlin",
	);
});

it("retains question context, selections, and multiline text without a protocol", () => {
	const spec = { items: [] };
	assert.equal(actText(spec, { question: "Which?", selected: ["One", "Two"], mode: "multi" }), "Which? One, Two");
	assert.equal(actText(spec, { type: "quiz", question: "Capital?", answer: "Rome", correct: false }), "Capital? Rome");
	assert.equal(actText(spec, { type: "textarea", label: "Note", value: "one\ntwo" }), "Note: one\n  two");
	assert.equal(actText(spec, { type: "switch", label: "Notify", checked: false }), "Notify: No");
	assert.equal(actText(spec, { type: "entity-card", name: "Anna", label: "Invite" }), "Anna: Invite");
});

it("cuts a very long form and says so", () => {
	const text = actText({ items: [] }, { value: "x".repeat(50_000) });
	assert.ok(text.length < 20_100);
	assert.match(text, /… \(cut: \d+ characters\)$/);
});
