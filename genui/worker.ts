// The plugin on a session's worker: the prompt section saying when an answer is better as live components, and the two
// tools for writing them, each while its switch is on. The guide is long, so a request carries only the section; the
// agent reads the guide the first time it writes a block.

import {
	agentTool,
	arr,
	contribute,
	defineFacet,
	described,
	obj,
	opt,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { CODEMODE_TOOL_NAME, defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { GENUI_SWITCHES, GenuiToolsKind } from "./contract.ts";
import { componentNames, overview, pagesOf } from "./guide.ts";
import { checkFence } from "./original/src/plugin/validate.ts";
import { genuiPlugin } from "./plugin.ts";

/** The tools' names as a script calls them. */
export const GUIDE = agentTool(GenuiToolsKind.name, "guide");
export const VALIDATE = agentTool(GenuiToolsKind.name, "validate");

export default defineFacet((host, self) => {
	contribute(host, genuiPlugin.id("prompt"), (part) => {
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: genuiPlugin.id("prompt"),
				sections: [
					section("live-components", ({ agent }) => {
						const has = (tool: string) => agent.callable.some(({ name }) => name === tool);
						// Without the guide the agent can't know the fields: nothing is said, and answers stay plain.
						return agent.tools.some(({ name }) => name === CODEMODE_TOOL_NAME) && has(GUIDE)
							? sectionText(has(VALIDATE))
							: undefined;
					}),
				],
			}),
		]);
	});
	switchedTools(self, GenuiToolsKind, [guideTool(), validateTool()]);
	switchesTools(self, GenuiToolsKind, {
		description:
			"Live components in your answers: the guide to every component, and a check of a block before you send it.",
		instructions: "Start with guide({}); then guide({ components: [...] }) for the fields of those you use.",
		names: GENUI_SWITCHES,
		seed: "Generative UI",
	});
});

/** The prompt section (after ohmydsh's output style "Generative UI"). */
export function sectionText(validates: boolean): string {
	const check = validates
		? ` For 3 or more components, or any table, pass the JSON to \`${VALIDATE}\` first and send exactly the \`json\` it answers.`
		: "";
	return `Your answers can hold live components: a fenced block with the language \`dsh-ui\` and one JSON object as its body draws in place in the conversation.

Use one when the core of the answer is one of these, and plain prose for everything else:
- comparing options: table; the person must decide: choices, each with its cost
- numbers over time or categories: chart or echart; key figures: stat; how far along: progress
- a procedure or phases: steps or timeline; an architecture or a flow: diagram or mermaid
- checks and their results: table with badge cells; the one warning or conclusion: callout
- folders: file-tree; a code change: diff; a form or a quiz: inputs with one submit, or quiz

Rules:
- Before your first block in a conversation, read \`${GUIDE}({})\`, then \`${GUIDE}({ components: [...] })\` for the fields of those you use; follow the names exactly.${check}
- Ask of each component: without it, would the reader have a harder time? If not, write prose. Short answers stay text; there is no quota.
- One main component per answer, nothing shown twice, no card around plain text. The conclusion first, the evidence after it, actions where the reader acts. Don't describe the block in words.
- The block goes in the answer itself, never in your thinking. Asked for plain text, no UI or another format, do that.
- Commands, files and tool output stay literal unless the person asks for a view of them.
- Reply actions create an editable draft, never a message. Give questions and fields clear visible labels. Wait for the person to send a message; follow their final text, not the original options. Dismissal is not an answer.
- A block belongs to its answer. For a bigger or lasting tool (its own code, state several people share, something to come back to), make a widget instead (\`pi__html_widgets__widget\`, where you have it).`;
}

function guideTool() {
	return defineTool({
		name: GUIDE,
		description:
			"The guide to the components of a `dsh-ui` block: without `components`, how to write one and the list of components; " +
			"with them, each one's fields, notes and an example. Return the text to yourself.",
		parameters: obj({
			components: opt(
				described(
					arr(str({ min: 1, max: 40 }), { max: 20 }),
					'The components to read about, such as ["table", "stat"].',
				),
			),
		}),
		structuredOutputSchema: obj({ text: str() }),
		replay: "safe",
		execute: async ({ components }) => {
			const text =
				components === undefined || components.length === 0 ? overview() : pagesOf([...new Set(components)]);
			return answered({ text });
		},
	});
}

/** What a check answers: its next step, the JSON to send when it may go out, and the report. */
const Checked = obj({
	valid: described(union([str({ min: 1 })]), "yes, repaired or no"),
	next: str(),
	json: opt(str()),
	report: str(),
});

function validateTool() {
	return defineTool({
		name: VALIDATE,
		description:
			"Checks the JSON of a `dsh-ui` block before you send it: the exact text of its body (or the object). Answers " +
			"`next`: with `emit_fence` or `emit_repaired_fence`, put `json` in the block exactly as it is; with " +
			"`fix_and_revalidate`, `report` says where and what is wrong: fix it and check again.",
		parameters: obj({
			spec: described(union([str({ max: 200_000 }), unknown()]), "The block's JSON text, or the object."),
		}),
		structuredOutputSchema: Checked,
		replay: "safe",
		execute: async ({ spec }) => {
			const { next, json, report } = checkFence(typeof spec === "string" ? spec : JSON.stringify(spec ?? null));
			return answered({
				valid: next === "emit_fence" ? "yes" : json === undefined ? "no" : "repaired",
				next,
				...(json === undefined ? {} : { json }),
				report,
			});
		},
	});
}

/** The components the guide knows, for the tests. */
export { componentNames };
