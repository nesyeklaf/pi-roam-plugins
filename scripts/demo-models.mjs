import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";

// Built-in providers need a real sign-in. The demo shows copies of Pi Roam's test provider under familiar names.
const CATALOGS = {
	anthropic: [
		"Anthropic",
		["claude-opus-5-5", "Claude Opus 5.5", 25],
		["claude-sonnet-5-5", "Claude Sonnet 5.5", 15],
		["claude-haiku-5-5", "Claude Haiku 5.5", 5],
	],
	codex: [
		"OpenAI Codex",
		["gpt-6.2-sol", "GPT-6.2 Sol", 30],
		["gpt-6.1-terra", "GPT-6.1 Terra", 10],
		["gpt-6-luna", "GPT-6 Luna", 3],
	],
};

function edit(file, changes) {
	let source = readFileSync(file, "utf8");
	for (const [from, to] of changes) {
		assert.ok(source.includes(from), `Pi Roam's test provider changed: ${file}`);
		source = source.replace(from, to);
	}
	writeFileSync(file, source);
}

/** Two providers that offer models without credentials. Call `remove` when the demo ends. */
export function demoProviders() {
	// Inside the repository, so that the copies resolve its packages.
	const root = mkdtempSync(resolve(".demo-"));
	const plugins = Object.entries(CATALOGS).map(([slug, [name, ...models]]) => {
		const dir = join(root, slug);
		cpSync(TEST_MODEL_PROVIDER, dir, { recursive: true });
		edit(join(dir, "plugin.json"), [
			["pi.test-model-provider", `demo.${slug}`],
			['"title":', '"version": "0.0.1",\n\t"title":'],
		]);
		edit(join(dir, "contract.ts"), [
			['plugin("pi.test-model-provider")', `plugin("demo.${slug}")`],
			['"faux" as ProviderTypeId', `"demo-${slug}" as ProviderTypeId`],
			['["faux-1", "faux-thinking"].map((id) =>', `${JSON.stringify(models)}.map(([id, name, output]) =>`],
			["name: id,", "name: name as string,"],
			['id === "faux-thinking"', "true"],
			["output: 0", "output: output as number"],
		]);
		edit(join(dir, "server.ts"), [['providerName: "Faux"', `providerName: "${name}"`]]);
		return { name, dir };
	});
	return { plugins, remove: () => rmSync(root, { recursive: true, force: true }) };
}
