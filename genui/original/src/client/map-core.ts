/** Heavy engine: imported ONLY by the maplibre asset entry. */
import * as maplibre from 'maplibre-gl'
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl'
import type { GenuiMap } from './spec.ts'
import type { MapController, MapMountOptions } from './map-lazy.ts'
import { mapBounds, isMapProjectable } from './map-data.ts'
import { assetUrl, linkGenuiStyle } from './asset-loader.ts'
import { plainColor } from './plain-color.ts'

const ROUTES = '__genui_routes'
// Pi Roam: MapLibre's worker and stylesheet are files of the plugin (the page's CSP refuses a blob worker and an inline
// style); the host's addresses of them are read as the first map mounts.
let prepared = false
function prepare(): void {
  if (prepared) return
  maplibre.setWorkerUrl(assetUrl('maplibre-worker.js'))
  void linkGenuiStyle('maplibre.css')
  prepared = true
}
export function offlineMapStyle(ground = '#eef2f6'): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': ground } }] }
}
/** Follow the shortest segment at the dateline without changing stored WGS84 data. */
export function unwrapRoute(points: readonly [number, number][]): [number, number][] {
  const result: [number, number][] = []
  for (const [lng, lat] of points) {
    const previous = result.at(-1)?.[0]
    const unwrapped = previous === undefined ? lng : lng + 360 * Math.round((previous - lng) / 360)
    result.push([unwrapped, lat])
  }
  return result
}
/** What a map's view depends on. */
function placesOf(node: GenuiMap): string {
  return JSON.stringify([node.center, node.zoom, node.locations.map(location => location.coordinates), node.routes?.map(route => route.coordinates)])
}
export function mountMap(container: HTMLElement, initial: GenuiMap, initialSelection: string, options: MapMountOptions): MapController {
  prepare()
  let destroyed = false, failed = false
  function error(): void {
    if (destroyed || failed) return
    failed = true
    options.onError()
  }
  // The page's own surface, light or dark.
  const ground = getComputedStyle(container).getPropertyValue('--dsw-alias-bg-layer-3').trim()
  let map: maplibre.Map
  map = new maplibre.Map({
      container, style: (options.config?.style as StyleSpecification | undefined) ?? offlineMapStyle(ground === '' ? undefined : plainColor(ground)),
      center: initial.center !== undefined && isMapProjectable(initial.center) ? initial.center : [0, 0], zoom: initial.zoom ?? 1,
      minZoom: 0, maxZoom: 20, scrollZoom: false, dragRotate: false, touchPitch: false, attributionControl: {}, renderWorldCopies: true,
  })
  let node = initial, selected = initialSelection, styleReady = false, moved = initialSelection !== ''
  const markers = new Map<string, { marker: maplibre.Marker; button: HTMLButtonElement; click: () => void }>()
  function clearMarkers(): void {
    for (const { marker, button, click } of markers.values()) { button.removeEventListener('click', click); marker.remove() }
    markers.clear()
  }
  function select(id: string): void {
    selected = id
    moved = true
    for (const [id, entry] of markers) entry.button.setAttribute('aria-pressed', String(id === selected))
    const location = node.locations.find(item => item.id === id)
    if (!destroyed && !failed && location !== undefined && isMapProjectable(location.coordinates)) map.easeTo({ center: location.coordinates, duration: 0 })
  }
  function reset(): void {
    if (destroyed || failed) return
    if (node.center !== undefined && isMapProjectable(node.center)) {
      map.jumpTo({ center: node.center, zoom: node.zoom ?? 10, bearing: 0, pitch: 0 })
      return
    }
    const points = [...node.locations.map(item => item.coordinates), ...(node.routes ?? []).flatMap(route => route.coordinates)].filter(isMapProjectable)
    const bounds = mapBounds(points)
    if (bounds === undefined) map.jumpTo({ center: [0, 0], zoom: node.zoom ?? 1, bearing: 0, pitch: 0 })
    else map.fitBounds(bounds, { padding: 40, maxZoom: node.zoom ?? 14, duration: 0, bearing: 0 })
  }
  function renderData(): void {
    if (destroyed || failed) return
    const visibleLocations = node.locations.filter(location => isMapProjectable(location.coordinates))
    const ids = new Set(visibleLocations.map(location => location.id))
    for (const [id, entry] of markers) if (!ids.has(id)) {
      entry.button.removeEventListener('click', entry.click)
      entry.marker.remove()
      markers.delete(id)
    }
    for (const location of visibleLocations) {
      let entry = markers.get(location.id)
      if (entry === undefined) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'genui-map-marker'
        button.textContent = '●'
        const click = (): void => options.onSelect(location.id)
        button.addEventListener('click', click)
        const marker = new maplibre.Marker({ element: button }).setLngLat(location.coordinates).addTo(map)
        entry = { marker, button, click }
        markers.set(location.id, entry)
      }
      entry.button.setAttribute('aria-label', options.markerLabel(location.label))
      entry.button.setAttribute('aria-pressed', String(location.id === selected))
      entry.marker.setLngLat(location.coordinates)
    }
    if (!styleReady) return
    const data: GeoJSON.FeatureCollection<GeoJSON.LineString> = {
      type: 'FeatureCollection', features: (node.routes ?? []).filter(route => route.coordinates.every(isMapProjectable)).map(route => ({
        type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: unwrapRoute(route.coordinates) },
      })),
    }
    const source = map.getSource(ROUTES) as GeoJSONSource | undefined
    if (source !== undefined) source.setData(data)
    else {
      map.addSource(ROUTES, { type: 'geojson', data })
      map.addLayer({ id: ROUTES, type: 'line', source: ROUTES, paint: { 'line-color': '#315fa8', 'line-width': 4 } })
    }
  }
  const styleLoad = (): void => { if (!destroyed && !failed) { styleReady = true; renderData() } }
  const load = (): void => {
    if (destroyed || failed) return
    styleLoad(); reset(); options.onReady()
  }
  map.on('load', load)
  map.on('dragstart', () => { moved = true })
  map.on('style.load', styleLoad)
  map.on('error', error)
  try { renderData(); reset() } catch (failure) {
    clearMarkers()
    map.off('load', load)
    map.off('style.load', styleLoad)
    map.off('error', error)
    map.remove()
    throw failure
  }
  return {
    update(next, nextSelected) {
      const before = placesOf(node)
      node = next
      selected = nextSelected
      renderData()
      // Pi Roam: a map drawn while its block is written gets its places one by one; the view follows them until the
      // reader moves it.
      if (!moved && placesOf(node) !== before) reset()
    },
    select, reset,
    zoom(delta) { moved = true; if (!destroyed && !failed) map.zoomTo(Math.min(20, Math.max(0, map.getZoom() + delta)), { duration: 0 }) },
    resize() { if (!destroyed && !failed) map.resize() },
    destroy() {
      if (destroyed) return
      destroyed = true
        clearMarkers()
      map.off('load', load)
      map.off('style.load', styleLoad)
      map.off('error', error)
      map.remove()
    },
  }
}
