/**
 * The heavy engines (ECharts, three.js, MapLibre, the icon catalogue), each fetched once per page and only when a block
 * needs it: a script registering its engine on `window.__GenuiAssets__`.
 *
 * Pi Roam: the host gives each file's address (`setGenuiAssets`): the page's CSP takes scripts only from the web build's
 * own folder, where the plugin's web facet has them by `?url`.
 */
import { loadAssetScript } from './asset-script.ts'

/** The files the host serves, by their name in `assets/`. */
export type GenuiAssets = Readonly<Record<string, string>>

// On the page, not in this module: an engine's own script (the map's worker and stylesheet) reads the same addresses.
type AssetPage = { __GenuiAssets__?: Record<string, unknown>; __GenuiAssetUrls__?: GenuiAssets }
const page = globalThis as unknown as AssetPage

/** Set by the host before anything renders. */
export function setGenuiAssets(next: GenuiAssets): void {
  page.__GenuiAssetUrls__ = next
}

/** The address of one file; throws when the host has none (the block shows its fallback). */
export function assetUrl(file: string): string {
  const assets = page.__GenuiAssetUrls__ ?? {}
  const url = Object.hasOwn(assets, file) ? assets[file] : undefined
  if (url === undefined) throw new Error(`genui: no asset '${file}'`)
  return url
}

export type GenuiAssetName = 'three' | 'echarts-core' | 'echarts-full' | 'icons' | 'maplibre'

const pending = new Map<string, Promise<unknown>>()

/** Load one engine: its script runs once per page; a failed load is tried again by the next block that asks. */
export function loadGenuiAsset<T>(name: GenuiAssetName): Promise<T> {
  const key = name.replace(/-(\w)/g, (_match, char: string) => char.toUpperCase())
  const preloaded = page.__GenuiAssets__?.[key]
  if (preloaded !== undefined) return Promise.resolve(preloaded as T)
  const existing = pending.get(name)
  if (existing !== undefined) return existing as Promise<T>
  const file = `${name}.js`
  const task = (async () => loadAssetScript(document, assetUrl(file), file, key))()
  pending.set(name, task)
  task.catch(() => pending.delete(name))
  return task as Promise<T>
}

/** Link one stylesheet of the host's files once, resolved when its rules apply. */
export function linkGenuiStyle(file: string): Promise<void> {
  const existing = pending.get(file)
  if (existing !== undefined) return existing as Promise<void>
  const task = new Promise<void>((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = assetUrl(file)
    link.dataset.genuiStyle = file
    link.onload = () => resolve()
    link.onerror = () => reject(new Error(`genui: '${file}' failed to load`))
    document.head.appendChild(link)
  })
  pending.set(file, task)
  task.catch(() => pending.delete(file))
  return task
}
