// Apply only to an explicit clean disposable checkout, never to the active install.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";

const sha = "906b29b89b027b56a5c9b5234ab01f23de399835";
const [dir, mode, expected = sha, ...extra] = process.argv.slice(2);
if (!dir || !/^[a-f0-9]{40}$/.test(expected) || !["--check", "--apply"].includes(mode) || extra.length) {
	throw new Error("Usage: node compat/pi-roam/patch.mjs <clean-pi-checkout> --check|--apply");
}
const cwd = realpathSync(resolve(dir));
const git = (...args) =>
	execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		windowsHide: true,
	}).trim();
if (realpathSync(git("rev-parse", "--show-toplevel")) !== cwd || git("rev-parse", "HEAD") !== expected) {
	throw new Error(`Expected the Pi repository root at ${expected}. Revalidate before updating.`);
}
if (git("status", "--porcelain")) throw new Error("Refusing to patch a nonempty working tree. Use a clean checkout.");
const patch = join(import.meta.dirname, "dismiss.patch");
git("apply", "--check", "--whitespace=error", patch);
if (mode === "--apply") git("apply", "--whitespace=error", patch);
console.log(mode === "--check" ? "Patch verified." : "Patched checkout only. Build and test before installing.");
