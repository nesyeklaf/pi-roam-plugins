// The agents' guide to the components: the rules and the list first, then a component's fields and an example on
// request, so a request carries only what an answer needs.

import { COMPONENTS, type ComponentNotes } from "./components.ts";
import { COMPONENT_SCHEMAS, type ComponentRecordSchema } from "./original/src/client/genui-runtime/schema.ts";

/** Fields every component takes; explained once, in the overview. */
const SHARED = new Set(["span", "when", "enableWhen", "disabledReason"]);

/** The notes of component `name`. */
function notesOf(name: string): ComponentNotes | undefined {
	for (const family of Object.values(COMPONENTS)) if (Object.hasOwn(family, name)) return family[name];
	return undefined;
}

/** Every component's name, in the guide's order. */
export function componentNames(): string[] {
	return Object.values(COMPONENTS).flatMap((family) => Object.keys(family));
}

/** The guide's first page: how to write a block, and what there is. */
export function overview(): string {
	const list = Object.entries(COMPONENTS)
		.map(
			([family, of]) =>
				`### ${family}\n${Object.entries(of)
					.map(([name, { use }]) => `- ${name}: ${use}`)
					.join("\n")}`,
		)
		.join("\n");
	return `${RULES}\n\n## Components\nRead the fields of those you use: guide({ components: ["table", "stat"] }).\n${list}`;
}

const RULES = `# Live components in an answer

Write a fenced block with the language \`dsh-ui\` in the answer itself (not in thinking, not in a tool call). Its body is one JSON object:

\`\`\`dsh-ui
{"title":"Optional","items":[{"type":"callout","tone":"info","content":"One item per component"}]}
\`\`\`

Text before and after stays ordinary Markdown, and a block draws as soon as it is written.

## Rules
- The words are yours: write them in the reader's language.
- Strict JSON: double quotes, no comments, no trailing commas, \\n for a line break, \\\\ for a backslash (formulas: "$\\\\frac{a}{b}$"). No code fences inside; use the code, diff, json and table components.
- Use the exact field names of the guide. Common slips: callout has content; keyvalue has pairs: [{key, value}]; table has columns and rows; diff has diffs; code, mermaid and svg have code; copy has text; images have src.
- One main component per answer; the others support it, smaller. Never show the same data twice. No card around plain text.
- At most 200 components, 8 levels deep, 50 rows and 12 columns in a table, 50 items in a list. Split what is larger.
- Don't invent data to fill a component.

## Presses and forms
- What the page can do alone (sorting, tabs, grading a quiz, filtering, computed numbers) needs no action. Give an \`action\` only where you must do something.
- Reply actions create an editable draft. Only the person can send it. Use short visible questions and field labels: the draft uses those and the selected values, not action names or IDs. Give a form one submit action, not separate actions on its fields. Use a meaningful label such as “Book a room”; the page adds “Add to draft”.
- Wait for a message and follow the person's final text, even if they changed or removed an answer. Neither drafting nor dismissing a block authorizes any work.
- Never ask for passwords, API keys, tokens or recovery codes.
- What a person filled in stays with that block, also after a reload; a block with other content starts fresh.

## Any component also takes
- \`span\`: columns it takes in a grid.
- \`when\`: \`{"field":"<id or group>","op":"eq|neq|in|not-in|gt|gte|lt|lte|empty|not-empty|checked","value":…}\`: shown only while a field beside it says so. \`enableWhen\` the same, but shown and inactive, with \`disabledReason\`.

## Numbers that follow the inputs
\`"computed":[{"id":"yearly","expr":"monthly*12","format":{"style":"currency","currency":"USD"}}]\` beside \`items\` calculates from inputs of \`"inputType":"number"\` and sliders by their ids. Show one with \`{{yearly}}\` in a text or a stat, or \`{"$computed":"yearly"}\` as a chart's value or a table's cell. Never write a fixed number for something that changes with an input.

## The panel
\`"panel": true\` beside \`items\` puts the block in the session's panel, a view beside the conversation, and replaces what was there: for something you keep updating while you work. \`"append": true\` adds to it instead. In the answer it leaves one line.`;

/** The pages of \`names\`: each one's fields, notes and example; an unknown name says so. */
export function pagesOf(names: readonly string[]): string {
	return names.map(pageOf).join("\n\n");
}

function pageOf(name: string): string {
	const notes = notesOf(name);
	const schema = Object.hasOwn(COMPONENT_SCHEMAS, name) ? COMPONENT_SCHEMAS[name] : undefined;
	if (notes === undefined || schema === undefined)
		return `## ${name}\nNo such component. There are: ${componentNames().join(", ")}.`;
	const field = (key: string, required: boolean): string => {
		const nested = schema.nested[key];
		const kind =
			schema.enums[key]?.join(" | ") ??
			(nested === undefined ? schema.fields[key] : recordOf(key, schema.fields[key], nested));
		return `- ${key}${required ? " (required)" : ""}: ${kind}`;
	};
	return [
		`## ${name}: ${notes.use}`,
		...schema.required.map((key) => field(key, true)),
		...Object.keys(schema.optional)
			.filter((key) => !SHARED.has(key))
			.map((key) => field(key, false)),
		...schema.oneOfRequired.map((group) => `One of these is required: ${group.join(", ")}.`),
		...(notes.notes === undefined ? [] : [notes.notes]),
		`Example: ${JSON.stringify({ items: notes.example })}`,
	].join("\n");
}

/** A nested object's or list's fields in a line: the required ones marked. */
function recordOf(_key: string, kind: string | undefined, record: ComponentRecordSchema): string {
	const fields = Object.keys(record.fields).map((name) => {
		const of = record.enums[name]?.join("|");
		return `${name}${record.required.includes(name) ? "" : "?"}${of === undefined ? "" : ` (${of})`}`;
	});
	const shape = `{ ${fields.join(", ")} }`;
	return kind === "array" ? `[${shape}, …]` : shape;
}
