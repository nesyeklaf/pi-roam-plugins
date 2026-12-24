/** The engines a saved page ships, each loaded by its start code before anything renders. */
export function loadGenuiAsset<T>(name: string): Promise<T> {
  const key = name.replace(/-(\w)/g, (_match, character: string) => character.toUpperCase())
  const asset = (window as unknown as { __GenuiAssets__?: Record<string, unknown> }).__GenuiAssets__?.[key]
  if (asset === undefined) return Promise.reject(new Error(`standalone asset '${name}' was not preloaded`))
  return Promise.resolve(asset as T)
}

/** No address: a saved page holds everything it shows. */
export function assetUrl(file: string): string {
  throw new Error(`standalone page: no file '${file}'`)
}

/** None: a saved page holds its styles. */
export function linkGenuiStyle(file: string): Promise<void> {
  return Promise.reject(new Error(`standalone page: no file '${file}'`))
}
