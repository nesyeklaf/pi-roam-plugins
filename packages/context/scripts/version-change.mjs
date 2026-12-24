// Changes the plugin's version in one real harness session: the old source, the committed new one, and back.
// Usage: node scripts/version-change.mjs <old-source> [--host <dir holding node_modules>] [--ref <git ref>]
//
// --host picks the Pi Roam to run on: this repository (the default), or an installation such as
// %LOCALAPPDATA%/Pi/install/pi-roam/main-35a7bfff. Everything runs from copies in a temporary directory.
import { cpSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { sandbox } from "./sandbox.mjs";

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: { host: { type: "string" }, ref: { type: "string", default: "HEAD" } },
});
const old = positionals[0] && resolve(positionals[0]);
if (!old || !existsSync(join(old, "plugin.json"))) {
	console.error("usage: node scripts/version-change.mjs <old-source> [--host <dir>] [--ref <git ref>]");
	process.exit(2);
}
const box = sandbox("context-version-", values);
try {
	cpSync(old, join(box.dir, "old"), {
		recursive: true,
		filter: (path) => !/[\\/](node_modules|test|\.git)$/.test(path),
	});
	console.log(`${box.label}, old source ${old}`);
	process.exitCode = box.test("version-change.case.mjs");
} finally {
	box.close();
}
