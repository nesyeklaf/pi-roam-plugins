import type { JsonObject } from "@earendil-works/pi-roam/v1/worker";
import type { Permission } from "./plugin.ts";

export type Call = { readonly name: string; readonly arguments: JsonObject };

const EDITS = new Set(["write", "edit"]);

// A script's own calls each pass the gate, so the script itself does nothing that needs asking about.
const FREE = new Set(["read", "codemode"]);

// Tools that only touch the conversation. Subagents are gated on their own calls.
const CONVERSATION = /^(pi__docs|pi__subagents|pi__context|roamkit__context|rcarmo__plan|superdao__genui)__/;

const READS =
	/(^|_)(read|list|get|search|find|show|status|wait|check|capture|errors|models|things|sources|inspect|info|screenshot|describe)(_|$)/;
const RISKY_TOOLS =
	/(^|_)(delete|remove|install|uninstall|restart|apply|publish|share|invite|archive|move|switch|config|configure|grant)(_|$)/;

/** Commands that delete, publish, rewrite history or change the machine. A pattern list, not a sandbox. */
const RISKY: readonly RegExp[] = [
	/\brm\s+(-\S+\s+)*-\S*[rf]/i,
	/\b(rmdir|rd|del|erase)\s+\/[sqf]/i,
	/\bRemove-Item\b/i,
	/\bfind\b.*\s-(delete|exec)\b/i,
	/\b(shred|mkfs\S*|dd|diskpart|format)\s/i,
	/\bgit\s+(\S+\s+)*(push|clean|rebase|filter-branch|filter-repo)\b/i,
	/\bgit\s+(\S+\s+)*reset\s+(\S+\s+)*--hard/i,
	/\bgit\s+(\S+\s+)*(checkout|restore)\s+(\S+\s+)*(--\s|\.)/i,
	/\bgit\s+(\S+\s+)*(branch|tag|stash)\s+(\S+\s+)*(-D|-d|--delete|drop|clear)\b/i,
	/\b(npm|pnpm|yarn|bun|cargo|gem|twine)\s+(\S+\s+)*(publish|upload|unpublish)\b/i,
	/\bgh\s+(\S+\s+)*(merge|delete|create|close|release)\b/i,
	/\b(sudo|doas|runas|su)\b/i,
	/\b(chmod|chown|icacls|takeown)\b/i,
	/\b(shutdown|reboot|kill|pkill|killall|taskkill|Stop-Process)\b/i,
	/\b(systemctl|sc|launchctl)\s+(stop|disable|delete|restart|unload)\b/i,
	/\breg\s+(add|delete|import)\b/i,
	/\bdocker\b.*\b(rm|rmi|prune|down|push)\b/i,
	/\b(kubectl|helm|terraform|tofu|pulumi)\s+(\S+\s+)*(apply|delete|destroy|uninstall|up)\b/i,
	/\b(drop|truncate)\s+(table|database|schema)\b/i,
	/\b(curl|wget|iwr|irm)\b.*\|\s*(sudo\s+)?(ba|z|pw)?sh\b/i,
	/\b(iex|Invoke-Expression|eval)\b/i,
	/\b(ssh|scp|rsync)\s/i,
];

const texts = (value: unknown): string =>
	typeof value === "string"
		? value
		: Array.isArray(value)
			? value.map(texts).join(" ")
			: typeof value === "object" && value !== null
				? Object.values(value).map(texts).join(" ")
				: "";

/** Why a person is asked about `call`, or `undefined` when it may run. */
export function reasonToAsk(permission: Permission, call: Call): string | undefined {
	if (permission === "full") return undefined;
	const { name } = call;
	if (FREE.has(name) || CONVERSATION.test(name)) return undefined;
	const short = name.split("__").at(-1) ?? name;
	if (permission === "auto") {
		if (EDITS.has(name)) return undefined;
		const text = texts(call.arguments);
		if (RISKY.some((pattern) => pattern.test(text))) return "Auto asks before commands that look risky.";
		return name !== "bash" && RISKY_TOOLS.test(short) ? "Auto asks before tools that change Pi." : undefined;
	}
	if (EDITS.has(name)) return permission === "ask" ? "Asks before every edit." : undefined;
	if (name !== "bash" && READS.test(short) && !RISKY_TOOLS.test(short)) return undefined;
	return "Asks before every command.";
}

/** What the person reads before they answer: the command itself, else the arguments whole. */
export function detailOf(call: Call): string {
	const { command } = call.arguments;
	return call.name === "bash" && typeof command === "string" ? command : JSON.stringify(call.arguments, null, 2);
}
