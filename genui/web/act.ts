// Called inside the lazy renderer, with the computed spec that the person actually sees.
import type { GenuiSpec } from "../original/src/client/spec.ts";
import { walkGenuiNodes } from "../original/src/client/walk-spec.ts";

function words(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

function line(label: string, value: unknown): string {
	const shown = Array.isArray(value)
		? value.filter((v) => typeof v === "string").join(", ") || "None"
		: typeof value === "boolean"
			? value
				? "Yes"
				: "No"
			: typeof value === "number"
				? String(value)
				: words(value);
	if (!shown) return "";
	const name = label.trim() || "Answer";
	return `${name}${/[?:]$/.test(name) ? "" : ":"} ${shown.replace(/\r?\n/g, "\n  ")}`;
}

function field(record: unknown, key: string): unknown {
	return record && typeof record === "object" && Object.hasOwn(record, key)
		? (record as Record<string, unknown>)[key]
		: undefined;
}

/** Never serialize an action, field key, grading result or arbitrary payload metadata. */
export function actText(spec: GenuiSpec, payload: Readonly<Record<string, unknown>>): string {
	const lines: string[] = [];
	const title = words(spec.title);
	if (title) lines.push(title);
	const label = words(payload.label);
	const question = words(payload.question);
	if (payload.type === "submit") {
		if (label && label !== title) lines.push(label);
		const seen = new Set<string>();
		walkGenuiNodes(spec, (node) => {
			if (node.type === "choices" || node.type === "radio" || node.type === "checkbox") {
				if (!node.group || seen.has(node.group)) return;
				seen.add(node.group);
				const name =
					node.type === "choices" ? node.prompt || node.title : node.type === "radio" ? node.label : "Selected";
				lines.push(line(name || "Answer", field(payload.answers, node.group)));
				return;
			}
			if (!("id" in node) || !node.id) return;
			const value = field(payload.fields, node.id);
			if (value === undefined) return;
			switch (node.type) {
				case "map":
					lines.push(line(node.title || "Place", node.locations.find((item) => item.id === value)?.label));
					break;
				case "diagram":
					lines.push(line(node.title || "Selection", node.nodes.find((item) => item.id === value)?.label));
					break;
				case "input":
				case "textarea":
				case "editor":
				case "select":
				case "slider":
				case "date-picker":
				case "segmented-control":
					if (node.type === "input" && node.inputType === "password") break;
					lines.push(line(node.label || ("placeholder" in node && node.placeholder) || "Answer", value));
			}
		});
	} else if (payload.type === "entity-card") lines.push(line(words(payload.name), label));
	else if (payload.type === "button") lines.push(label);
	else if (payload.type === "submit-reset") lines.push("Try again");
	else if (payload.type === "quiz" || Array.isArray(payload.selected))
		lines.push(line(question, payload.answer ?? payload.selected));
	else lines.push(line(label, payload.checked ?? payload.value));
	const text = lines.filter(Boolean).join("\n");
	return text.length <= 20_000 ? text : `${text.slice(0, 20_000)}\n… (cut: ${text.length} characters)`;
}
