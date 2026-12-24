// A long synthetic session in a real test harness, with checks after every main request.
// Usage: node scripts/long-session.mjs <claude|gpt>-<working|disabled|failing> [--rounds 600] [--mutate <name>]
//        [--host <dir holding node_modules>] [--ref <git ref>]
//
// Runs on copies in a temporary directory. --mutate breaks one guarantee in the copied source: the run must then fail.
import { parseArgs } from "node:util";
import { sandbox } from "./sandbox.mjs";

const MUTATIONS = {
	/** The working budget is larger than the send limit. */
	budget: [
		"new/src/policy.ts",
		"return Math.min(ceiling, Math.max(0, modelContextWindow - config.reserveTokens));",
		"return Math.floor(Math.min(ceiling, Math.max(0, modelContextWindow - config.reserveTokens)) * 1.5);",
	],
	/** Ranges without a chapter are not named. */
	gaps: [
		"new/src/historian.ts",
		"const lines = gaps.slice(older.length).map((gap) => gapLabel(entries, gap, cwd));",
		"return [];\n\tconst lines = gaps.slice(older.length).map((gap) => gapLabel(entries, gap, cwd));",
	],
	/** The rules list is left out of the request. */
	rules: [
		"new/src/view.ts",
		'if (record) output.push({ role: "user", timestamp: record.timestamp, content: renderRules(record.rules) });',
		"",
	],
	/** A shortened result is dropped, so its call has none. */
	pairs: [
		"new/src/view.ts",
		'if (message.role !== "toolResult" || !entry.changed) {',
		'if (message.role === "toolResult" && entry.changed) return;\n\t\tif (message.role !== "toolResult" || !entry.changed) {',
	],
	/** A handoff pins only the newest user messages, not the first one with the goal. */
	goal: [
		"new/src/historian.ts",
		"const byPriority = [...new Set([...users.slice(-1), ...users.slice(0, 1), ...users.toReversed()])];",
		"const byPriority = users.slice(1).toReversed().slice(0, 3);",
	],
	/** A stop leaves no reason behind. */
	reason: ["new/src/engine.ts", "state.stopped = reason;\n", "state.stopped = reason;\n\t\tif (id) return;\n"],
};

/** Where the guarantee sat at 965e7c4, for a line that has moved since. */
const OLDER = { rules: ["new/src/rules.ts", "if (!lists.length) return [...output];", "return [...output];"] };

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		host: { type: "string" },
		ref: { type: "string", default: "HEAD" },
		rounds: { type: "string", default: "600" },
		mutate: { type: "string" },
	},
});
const [run] = positionals;
if (!/^(claude|gpt)-(working|disabled|failing)$/.test(run ?? "") || (values.mutate && !MUTATIONS[values.mutate])) {
	console.error(
		`usage: node scripts/long-session.mjs <claude|gpt>-<working|disabled|failing> [--rounds n] [--mutate ${Object.keys(MUTATIONS).join("|")}] [--host dir] [--ref ref]`,
	);
	process.exit(2);
}

const box = sandbox("context-long-", values);
try {
	// The test provider offers a Claude and a GPT model with their real windows. The plugin under test is built from
	// src/, the harness of the test process runs from dist/.
	const api = "node_modules/@earendil-works/pi-roam";
	const testing = `${api}/dist/src/api/v1/testing`;
	for (const [contract, indent] of [
		[`${api}/src/api/v1/testing/faux-model-provider/contract.ts`, "\t"],
		[`${testing}/faux-model-provider/contract.js`, "    "],
	]) {
		box.patch(contract, '["faux-1", "faux-thinking"]', '["claude-test", "gpt-test"]');
		box.patch(
			contract,
			`contextWindow: 128_000,\n${indent}maxTokens: 16_384,`,
			'contextWindow: id === "gpt-test" ? 272_000 : 400_000,\nmaxTokens: 32_000,',
		);
	}
	box.patch(
		`${testing}/test-harness.js`,
		"models: FAUX_MODELS.map(({ id, reasoning, input }) => ({ id, reasoning, input: input })),",
		"models: FAUX_MODELS.map(({ id, reasoning, input, contextWindow, maxTokens }) => ({ id, reasoning, input, contextWindow, maxTokens })),",
	);
	// The faux provider reports the check's own count as its usage.
	box.patch(
		"node_modules/@earendil-works/pi-ai/dist/providers/faux.js",
		"const promptTokens = Math.ceil(promptLength / 4);",
		"const promptTokens = globalThis.__count?.(context.messages) ?? Math.ceil(promptLength / 4);",
	);
	// Times every hook and keeps what the request hook was given.
	box.patch(
		"new/worker.ts",
		"beforeRequest: ({ messages }, api, ctx) => active.prepare(messages, api, ctx),",
		'beforeRequest: ({ messages }, api, ctx) => globalThis.longSession.hook("request", () => active.prepare(messages, api, ctx), messages),',
	);
	box.patch(
		"new/worker.ts",
		"beforeCompact: (compaction, api, ctx) => active.beforeCompact(compaction, api, ctx),",
		'beforeCompact: (compaction, api, ctx) => globalThis.longSession.hook("compact", () => active.beforeCompact(compaction, api, ctx)),',
	);
	if (values.mutate) {
		try {
			box.patch(...MUTATIONS[values.mutate]);
		} catch (error) {
			if (!OLDER[values.mutate]) throw error;
			box.patch(...OLDER[values.mutate]);
		}
	}
	console.log(
		`${box.label}, run ${run}, ${values.rounds} rounds${values.mutate ? `, MUTATION ${values.mutate}` : ""}`,
	);
	process.exitCode = box.test("long-session.case.mjs", { LONG_RUN: run, LONG_ROUNDS: values.rounds });
} finally {
	box.close();
}
