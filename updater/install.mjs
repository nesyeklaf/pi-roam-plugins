// Install a self-contained snapshot. Never run from a worktree after installation.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { join, resolve } from "node:path";
import { replace, selected } from "./build-id.mjs";

if (process.platform !== "win32" || process.arch !== "x64" || !process.env.LOCALAPPDATA || process.argv.length !== 2)
	throw new Error("Expected Windows x64, no arguments");
const install = join(process.env.LOCALAPPDATA, "Pi", "install");
const root = join(install, "updater");
const exe = join(root, "node.exe");
const bin = join(install, "bin", "pi-roam-update.cmd");
const raw = fs.readFileSync(bin, "utf8");
const read = (path) => fs.readFileSync(path, "utf8").replaceAll("\r\n", "\n");
selected(read(join(install, "bin", "pi-roam.cmd")));
const make = (entry) =>
	[
		"@echo off",
		"setlocal DisableDelayedExpansion",
		`"%~dp0..\\updater\\node.exe" "%~dp0..\\updater\\${entry}" %*`,
		"exit /b %errorlevel%",
	].join("\r\n");
const old = raw.match(/updater\\((?:releases\\[0-9a-f]{16}\\updater\\)?update\.mjs)"/i)?.[1];
if (!old || raw.replaceAll("\r\n", "\n").trim() !== make(old).replaceAll("\r\n", "\n"))
	throw new Error("Expected the existing Pi main updater. No changes made.");
const sources = [
	"updater/update.mjs",
	"updater/build-id.mjs",
	"updater/daemon-test.mjs",
	"compat/pi-roam/dismiss.patch",
	"compat/pi-roam/patch.mjs",
];
const files = sources.map((name) => [name, read(resolve(import.meta.dirname, "..", name))]);
const key = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16);
const target = join(root, "releases", key);
for (const [name, data] of files) {
	const path = join(target, name);
	fs.mkdirSync(join(path, ".."), { recursive: true });
	if (!fs.existsSync(path)) fs.writeFileSync(path, data, { flag: "wx" });
	if (fs.readFileSync(path, "utf8") !== data) throw new Error(`Unexpected contents: ${name}`);
	if (name.endsWith(".mjs")) execFileSync(exe, ["--check", path], { windowsHide: true });
}
const entry = `releases\\${key}\\updater\\update.mjs`;
if (old !== entry) {
	const lock = join(root, "update.lock");
	fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
	try {
		const backup = join(root, "releases", key, "previous.cmd");
		if (!fs.existsSync(backup)) fs.writeFileSync(backup, raw, { flag: "wx" });
		replace(bin, raw, make(entry));
		console.log("Previous updater launcher:", backup);
	} finally {
		fs.unlinkSync(lock);
	}
}
console.log("Updater installed:", target);
