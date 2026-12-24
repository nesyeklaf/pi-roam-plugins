// Builds `assets/`: the renderer and the heavy engines as scripts the page loads when it needs them, from `renderer/`
// and `original/`. The files are committed, so installing the plugin needs no build. `--check` builds into memory and
// fails when `assets/` isn't what the sources make.

import { readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLIENT = join(ROOT, "original/src/client");
const HOST = new Set([
	"react",
	"react/jsx-runtime",
	"react-dom",
	"react-dom/client",
	"@earendil-works/elanor-markdown/react",
]);
const check = process.argv.includes("--check");

/** The page's own modules, read from where the web facet leaves them (`HOST_MODULES` in `host-api.ts`). */
const hostModules = {
	name: "host-modules",
	setup(b) {
		b.onResolve({ filter: /^(react|react-dom|@earendil-works\/elanor-markdown)(\/|$)/ }, ({ path }) =>
			HOST.has(path) ? { path, namespace: "host" } : { errors: [{ text: `not a host module: ${path}` }] },
		);
		b.onLoad({ filter: /.*/, namespace: "host" }, ({ path }) => ({
			contents: `module.exports = globalThis.__superdaoGenuiHost__[${JSON.stringify(path)}];`,
			loader: "js",
		}));
	},
};

/** `twitter-text` asks for core-js 2's polyfills, which would patch the page's built-ins: none of them is needed. */
const twitterText = {
	name: "twitter-text",
	setup(b) {
		b.onResolve({ filter: /^core-js\/modules\// }, ({ path }) => ({ path, namespace: "none" }));
		b.onLoad({ filter: /.*/, namespace: "none" }, () => ({ contents: "", loader: "js" }));
		b.onResolve({ filter: /^punycode$/ }, ({ importer }) => ({ path: createRequire(importer).resolve("punycode/") }));
	},
};

/** A saved page has no host: its own React, Pele for diagrams, its styles and fonts inside. */
const standalone = {
	name: "standalone",
	setup(b) {
		b.onResolve({ filter: /^@earendil-works\/elanor-markdown\/react$/ }, () => ({
			path: join(CLIENT, "standalone/elanor-markdown.tsx"),
		}));
		b.onResolve({ filter: /asset-loader\.ts$/ }, ({ path, resolveDir }) =>
			resolve(resolveDir, path) === join(CLIENT, "asset-loader.ts")
				? { path: join(CLIENT, "standalone/asset-loader.ts") }
				: undefined,
		);
		b.onResolve({ filter: /katex-style\.ts$/ }, () => ({ path: "katex-style", namespace: "katex" }));
		b.onLoad({ filter: /.*/, namespace: "katex" }, async () => {
			const file = createRequire(import.meta.url).resolve("katex/dist/katex.min.css");
			let css = await readFile(file, "utf8");
			// One format is enough for a browser that opens these pages.
			css = css.replace(/,url\([^)]+\) format\("(woff|truetype)"\)/g, "");
			for (const [whole, path] of [...css.matchAll(/url\((fonts\/[^)]+\.woff2)\)/g)]) {
				const font = await readFile(join(dirname(file), path));
				css = css.replaceAll(whole, `url(data:font/woff2;base64,${font.toString("base64")})`);
			}
			return { contents: inject(css, "katex"), loader: "js" };
		});
	},
};

function inject(css, name) {
	return `const s=document.createElement("style");s.dataset.genui=${JSON.stringify(name)};s.textContent=${JSON.stringify(css)};document.head.appendChild(s);`;
}

// A workspace install can nest identical tslib copies under ECharts and zrender.
// Bundle the same shared helpers as the standalone install, not two copies.
const echarts = createRequire(createRequire(import.meta.url).resolve("echarts"));
const helpers = join(dirname(echarts.resolve("tslib")), "tslib.es6.js");

const base = {
	absWorkingDir: ROOT,
	bundle: true,
	format: "iife",
	platform: "browser",
	target: "es2024",
	minify: true,
	charset: "utf8",
	legalComments: "inline",
	jsx: "automatic",
	write: false,
	outdir: "assets",
	define: { "process.env.NODE_ENV": '"production"' },
	loader: { ".module.css": "local-css" },
	logLevel: "warning",
};

/** @type {{ name: string, entry: string, plugins?: import("esbuild").Plugin[], format?: "esm" }[]} */
const scripts = [
	{ name: "renderer", entry: "renderer/index.tsx", plugins: [hostModules, twitterText] },
	{ name: "echarts-core", entry: "original/src/client/asset-echarts-core.ts" },
	{ name: "echarts-full", entry: "original/src/client/asset-echarts.ts" },
	{ name: "three", entry: "original/src/client/asset-three.ts" },
	{ name: "icons", entry: "original/src/client/icons/asset-icons.ts" },
	{ name: "maplibre", entry: "original/src/client/asset-maplibre.ts" },
	{ name: "maplibre-worker", entry: "maplibre-gl/dist/maplibre-gl-worker.mjs" },
	{ name: "mermaid", entry: "original/src/client/asset-mermaid.ts" },
	{
		name: "standalone-runtime",
		entry: "original/src/client/standalone/runtime.tsx",
		plugins: [standalone, twitterText],
	},
];

/**
 * The name a file has in `assets/`. The page's build takes the first output ending in `.js` for the plugin's own script
 * and the first `.css` for its stylesheet; an upper-case ending is served with the same type and never mistaken for
 * them.
 */
const named = (name) => name.replace(/\.(js|css)$/, (ending) => ending.toUpperCase());

/** The files `assets/` holds: name to text. */
async function files() {
	const made = new Map();
	for (const { name, entry, plugins = [] } of scripts) {
		const { outputFiles } = await build({
			...base,
			...(name.startsWith("echarts") ? { alias: { tslib: helpers } } : {}),
			entryPoints: [{ in: entry, out: name }],
			plugins,
			// No module address in a plain script; the map's worker has its own (`map-core.ts`).
			...(name.startsWith("maplibre")
				? { define: { ...base.define, "import.meta.url": "undefined" }, treeShaking: false }
				: {}),
		});
		for (const file of outputFiles) made.set(basename(file.path), file.text);
	}
	// A saved page is one file: its runtime brings its styles.
	const style = made.get("standalone-runtime.css");
	made.delete("standalone-runtime.css");
	made.set("standalone-runtime.js", `(()=>{${inject(style, "blocks")}})();\n${made.get("standalone-runtime.js")}`);
	made.set(
		"maplibre.css",
		await readFile(createRequire(import.meta.url).resolve("maplibre-gl/dist/maplibre-gl.css"), "utf8"),
	);
	return new Map([...made].map(([name, text]) => [named(name), text]));
}

const made = await files();
if (check) {
	const stale = [];
	for (const [name, text] of made)
		if (
			(await readFile(join(ROOT, "assets", name), "utf8").catch(() => undefined))?.replaceAll("\r\n", "\n") !== text
		)
			stale.push(name);
	if (stale.length > 0) {
		console.error(`assets/ is behind its sources (${stale.join(", ")}): run npm run build`);
		process.exit(1);
	}
} else {
	await rm(join(ROOT, "assets"), { recursive: true, force: true });
	await (await import("node:fs/promises")).mkdir(join(ROOT, "assets"));
	for (const [name, text] of made) {
		await writeFile(join(ROOT, "assets", name), text);
		console.log(`${name.padEnd(24)} ${(Buffer.byteLength(text) / 1024).toFixed(0)} KiB`);
	}
}
