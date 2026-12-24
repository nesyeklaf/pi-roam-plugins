// Loads the renderer once a page needs it: a script and a stylesheet of the plugin's own, among the page's files (its
// CSP takes no others). The renderer is built against the page's React and Elanor, which are left for it here.

import * as ElanorMarkdown from "@earendil-works/elanor-markdown/react";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as ReactDom from "react-dom";
import * as ReactDomClient from "react-dom/client";
import echartsCore from "../assets/echarts-core.JS?url";
import echartsFull from "../assets/echarts-full.JS?url";
import icons from "../assets/icons.JS?url";
import mapStyle from "../assets/maplibre.CSS?url";
import map from "../assets/maplibre.JS?url";
import mapWorker from "../assets/maplibre-worker.JS?url";
import mermaid from "../assets/mermaid.JS?url";
import style from "../assets/renderer.CSS?url";
import script from "../assets/renderer.JS?url";
import standalone from "../assets/standalone-runtime.JS?url";
import three from "../assets/three.JS?url";
import type { GenuiGlobal, Renderer } from "../host-api.ts";

/** The heavy engines' files, each fetched by the first block that needs it. */
const ASSETS = {
	"echarts-core.js": echartsCore,
	"echarts-full.js": echartsFull,
	"icons.js": icons,
	"maplibre.css": mapStyle,
	"maplibre.js": map,
	"maplibre-worker.js": mapWorker,
	"mermaid.js": mermaid,
	"standalone-runtime.js": standalone,
	"three.js": three,
};

let loading: Promise<Renderer> | undefined;
const page = globalThis as GenuiGlobal;

/** The renderer, loaded at the first call; a failed load is tried again by the next one. */
export function loadRenderer(): Promise<Renderer> {
	loading ??= Promise.all([scriptLoaded(), styleLoaded()]).then(
		([renderer]) => {
			renderer.setAssets(ASSETS);
			return renderer;
		},
		(error: unknown) => {
			loading = undefined;
			throw error;
		},
	);
	return loading;
}

function scriptLoaded(): Promise<Renderer> {
	page.__superdaoGenuiHost__ = {
		react: React,
		"react/jsx-runtime": jsx,
		"react-dom": ReactDom,
		"react-dom/client": ReactDomClient,
		"@earendil-works/elanor-markdown/react": ElanorMarkdown,
	};
	return new Promise((resolve, reject) => {
		const element = document.createElement("script");
		element.src = script;
		element.onload = () => {
			element.remove();
			const renderer = page.__superdaoGenui__;
			delete page.__superdaoGenui__;
			if (renderer === undefined) reject(new Error("genui: the renderer's script left no renderer"));
			else resolve(renderer);
		};
		element.onerror = () => {
			element.remove();
			reject(new Error("genui: the renderer's script didn't load"));
		};
		document.head.append(element);
	});
}

function styleLoaded(): Promise<void> {
	return new Promise((resolve, reject) => {
		const old = [...document.querySelectorAll("link[data-genui-renderer]")];
		const element = document.createElement("link");
		element.rel = "stylesheet";
		element.href = style;
		element.dataset.genuiRenderer = "";
		element.onload = () => {
			// An earlier build's, from before an apply.
			for (const link of old) link.remove();
			resolve();
		};
		element.onerror = () => {
			element.remove();
			reject(new Error("genui: the renderer's stylesheet didn't load"));
		};
		document.head.append(element);
	});
}
