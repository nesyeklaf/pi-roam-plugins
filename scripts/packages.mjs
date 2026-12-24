import { readdirSync, readFileSync } from "node:fs";

export const text = (path) => readFileSync(path, "utf8");
export const json = (path) => JSON.parse(text(path));
export const repo = "nesyeklaf/pi-roam-plugins";
export const sdk = "@earendil-works/pi-roam";

export function packages() {
	return readdirSync("packages", { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map(({ name: slug }) => {
			const dir = `packages/${slug}`;
			return { slug, dir, pkg: json(`${dir}/package.json`), plugin: json(`${dir}/plugin.json`) };
		});
}
