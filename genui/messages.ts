// The plugin's texts people read. The words inside a block are the agent's; its own controls speak English
// (`original/src/client/i18n`).

import { genuiPlugin } from "./plugin.ts";

/** The plugin's texts, by key. */
export const messages = genuiPlugin.messages({
	en: {
		kindTitle: "Generative UI",
		toolsNote: "Agents may answer with live components: tables, charts, forms, diagrams, maps and more.",
		toolsHidden: "Disabled here: agents here and below answer in plain text.",
		toolGuide: "Answer with components",
		toolGuideLine: "Tells agents when to use them and lets them look up every component. Off: plain answers.",
		toolValidate: "Check a component before sending it",
		dismissPrompt: "Dismiss this prompt for me without replying",
		promptHidden: "Prompt dismissed",
		showPrompt: "Show again",
		dismissedPrompts: "Dismissed prompts",
		digestFailed: "Can’t identify this prompt for dismissal.",
		conversationLabel: "Conversation",
		promptLabel: "Block",
		drawing: "Drawing…",
		notDrawn: "This block couldn’t be drawn, so its source is shown.",
		panel: "Panel",
		openPanel: "Open the agent’s panel",
		panelEmpty: "Nothing here yet",
		panelEmptyLine: "Ask the agent to keep something in the panel, such as a dashboard it updates as it works.",
		panelFailed: "The panel couldn’t load. Close it and open it again.",
		showGallery: "See every component",
		hideGallery: "Back to the panel",
	},
});
