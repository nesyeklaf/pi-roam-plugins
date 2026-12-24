import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export const upstream = "https://github.com/earendil-works/pi";
export const fingerprint = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
export function buildName(sha, patch) {
	if (!/^[a-f0-9]{40}$/.test(sha) || !/^[a-f0-9]{64}$/.test(patch)) throw new Error("Invalid source or patch digest");
	return `main-${sha.slice(0, 12)}-dismiss-${patch.slice(0, 12)}`;
}
export function validName(id) {
	return typeof id === "string" && /^main-[0-9a-f]{8,40}(?:-dismiss-[a-f0-9]{12})?$/.test(id);
}
export function verify(id, info) {
	if (
		!validName(id) ||
		info.repo !== upstream ||
		info.branch !== "main" ||
		!/^[a-f0-9]{40}$/.test(info.sha) ||
		(info.dismissPatch !== undefined
			? id !== buildName(info.sha, info.dismissPatch)
			: !info.sha.startsWith(id.slice(5)))
	)
		throw new Error(`Inconsistent build metadata: ${id}`);
}
export function command(id) {
	if (!validName(id)) throw new Error("Invalid build name");
	return [
		"@echo off",
		"setlocal DisableDelayedExpansion",
		`set "build=%~dp0..\\pi-roam\\${id}"`,
		'"%build%\\node\\bin\\node.exe" "%build%\\node_modules\\@earendil-works\\pi-roam\\dist\\pi-roam.js" %*',
		"exit /b %errorlevel%",
	].join("\r\n");
}
export function selected(raw) {
	const id = /pi-roam\\(main-[a-z0-9-]+)"/.exec(raw)?.[1];
	if (!validName(id) || raw.replaceAll("\r\n", "\n").trim() !== command(id).replaceAll("\r\n", "\n"))
		throw new Error("Unknown launcher. Refusing to overwrite.");
	return id;
}
export function replace(file, expected, next) {
	const tmp = `${file}.${randomUUID()}.tmp`;
	try {
		writeFileSync(tmp, next, { flag: "wx" });
		if (readFileSync(file, "utf8") !== expected) throw new Error("Launcher changed during the operation");
		renameSync(tmp, file);
	} finally {
		rmSync(tmp, { force: true });
	}
}
