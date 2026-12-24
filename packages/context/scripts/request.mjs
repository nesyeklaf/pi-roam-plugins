// How the script cases read a request, independent of the plugin's code.

export const textOf = (m) =>
	typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("");

/** What names a logged message in a request. A shortened tool result keeps its call ID. */
export const keyOf = (m) =>
	`${m.role}|${m.timestamp}|${m.role === "toolResult" ? m.toolCallId : JSON.stringify(m.content)}`;

/** What a provider would reject: calls and results that do not pair, or a request that does not start with the user. */
export function invalid(messages) {
	const open = new Set();
	const problems = [];
	if (messages.find((m) => m.role !== "system")?.role !== "user") problems.push("does not start with the user");
	for (const m of messages) {
		if (m.role === "toolResult") {
			if (!open.delete(m.toolCallId)) problems.push(`result without call ${m.toolCallId}`);
			continue;
		}
		if (m.role === "system") continue;
		if (open.size) problems.push(`call without result ${[...open]}`);
		if (m.role === "assistant") for (const b of m.content) if (b.type === "toolCall") open.add(b.id);
	}
	if (open.size) problems.push(`call without result ${[...open]}`);
	return problems;
}

/**
 * Whether the handoff and step texts of a request account for an entry: it lies in a range they name as a chapter, an
 * index line or a gap, or its ID is listed. Reads the texts of 0.1.0 too.
 */
export function accounted(messages) {
	const ranges = [];
	const listed = new Set();
	const range = (a, b) => ranges.push([Number.parseInt(a, 10), Number.parseInt(b, 10)]);
	for (const m of messages) {
		if (m.role !== "user") continue;
		const text = textOf(m);
		if (!/^\[pi-context (handoff|step)\]/.test(text)) continue;
		for (const [, id] of text.matchAll(/<user entryId="([\d.]+)">/g)) listed.add(Number.parseInt(id, 10));
		let section = "";
		for (const line of text.split("\n")) {
			if (line.startsWith("## ")) {
				section = line;
				const chapter = /^## Chapter ([\d.]+) to ([\d.]+)( |$)/.exec(line);
				if (chapter) range(chapter[1], chapter[2]);
				continue;
			}
			const index = /^- (?:\S+, )?entries ([\d.]+) to ([\d.]+):/.exec(line);
			if (index) range(index[1], index[2]);
			const gap = /^([\d.]+) to ([\d.]+)(:|$)/.exec(line);
			if (gap && /not summarized here|without a chapter|chapters not shown/i.test(section)) range(gap[1], gap[2]);
			if (section.startsWith("## User messages not shown") && /^[\d.]+$/.test(line))
				listed.add(Number.parseInt(line, 10));
		}
	}
	return (id) => listed.has(id) || ranges.some(([a, b]) => id >= a && id <= b);
}

/** The standing rules a request lists, as `id text`. */
export function listedRules(messages) {
	const list = messages.findLast((m) => m.role === "user" && textOf(m).startsWith("[pi-context] "));
	return list ? [...textOf(list).matchAll(/^- (r\d+) \([^)]*\): (.*)$/gm)].map(([, id, text]) => `${id} ${text}`) : [];
}

/** The step block of a chapter card for a historian prompt: one step per user message, open if it says OPEN-TASK. */
export function stepsBlock(prompt) {
	const steps = [];
	let open = false;
	for (const [, id, kind, body] of prompt.matchAll(/<entry id="([\d.]+)" kind="([^"]*)">\n([\s\S]*?)\n<\/entry>/g)) {
		if (kind === "user") {
			open = body.includes("OPEN-TASK");
			steps.push({ title: /[US]\d+:/.exec(body)?.[0] ?? "part", state: open ? "open" : "completed" });
			continue;
		}
		if (!steps.length) steps.push({ title: "earlier part", state: "completed" });
		steps.at(-1).from ??= id;
		steps.at(-1).to = id;
	}
	return `\`\`\`pi-context-steps\n${JSON.stringify(steps.filter((s) => s.from))}\n\`\`\``;
}
