// Runs the page tests in test-active/ on an installation that has component tests (`v1/testing/component`) instead of
// `v1/testing/page`, which test/*.test.tsx needs. Everything runs from copies in a temporary directory with a home of
// its own, so the installation and the person's data are only read.
// Usage: node scripts/active-pages.mjs <installation>
//   for example %LOCALAPPDATA%/Pi/install/pi-roam/main-d4b13774a159-dismiss-56214fbf091f
// CHROMIUM_BIN names the browser. On Windows, Playwright's Chromium works; an installed Chrome hung here.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repository = resolve(import.meta.dirname, "../../..");
const host = process.argv[2] && resolve(process.argv[2]);
if (!host || !existsSync(join(host, "node_modules/@earendil-works/pi-roam/src/api/v1/testing-component.ts"))) {
	console.error("usage: node scripts/active-pages.mjs <installation with v1/testing/component>");
	process.exit(2);
}
// An installation ships no testing-library: what it lacks of these comes from the repository.
const library = [
	"@testing-library/dom",
	"@testing-library/user-event",
	"@babel/code-frame",
	"@babel/helper-validator-identifier",
	"@types/aria-query",
	"ansi-regex",
	"ansi-styles",
	"aria-query",
	"dom-accessibility-api",
	"js-tokens",
	"lz-string",
	"picocolors",
	"pretty-format",
	"react-is",
];

const dir = mkdtempSync(join(tmpdir(), "context-pages-"));
try {
	// Links are left out: they would lead back into the source.
	cpSync(join(host, "node_modules"), join(dir, "node_modules"), {
		recursive: true,
		filter: (path) => !lstatSync(path).isSymbolicLink(),
	});
	for (const name of library)
		if (!existsSync(join(dir, "node_modules", name)))
			cpSync(join(repository, "node_modules", name), join(dir, "node_modules", name), { recursive: true });
	cpSync(join(repository, "package.json"), join(dir, "package.json"));
	// A fixed name, whatever the source folder is called: a plugin folder named like a built-in one (`context`) is refused.
	const plugin = join(dir, "packages", "pi-context");
	cpSync(join(import.meta.dirname, ".."), plugin, {
		recursive: true,
		filter: (path) => !/[\\/]node_modules$/.test(path),
	});
	const home = join(dir, "home");
	mkdirSync(home);
	const test = spawnSync(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			"test-active/*.test.tsx",
		],
		{
			cwd: plugin,
			stdio: "inherit",
			env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home },
		},
	);
	process.exitCode = test.status ?? 1;
} finally {
	rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
