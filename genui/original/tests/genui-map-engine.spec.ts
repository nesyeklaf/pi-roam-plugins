// Mocked MapLibre contract and resource lifecycle, not real WebGL acceptance.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({ maps: [] as any[], markers: [] as any[], setWorkerUrl: vi.fn(), constructorFailure: false, resetFailure: false, duringConstructor: undefined as (() => void) | undefined }))
vi.mock('../src/client/maplibre-resources.ts', () => ({ maplibreCss: '.maplibre-test{}', maplibreWorker: 'self.onmessage = () => {}' }))
vi.mock('maplibre-gl', () => ({
  setWorkerUrl: fake.setWorkerUrl,
  Map: class {
    options: any; events = new Map<string, () => void>(); sources = new Map<string, any>(); loaded = false
    remove = vi.fn(); easeTo = vi.fn(); jumpTo = vi.fn(); fitBounds = vi.fn(); zoomTo = vi.fn(); resize = vi.fn(); addLayer = vi.fn()
    constructor(options: any) { fake.duringConstructor?.(); if (fake.constructorFailure) throw new Error('WebGL unavailable'); this.options = options; fake.maps.push(this); if (fake.resetFailure) this.fitBounds.mockImplementationOnce(() => { throw new Error('reset failed') }) }
    on(event: string, callback: () => void) { this.events.set(event, callback) }
    off(event: string, callback: () => void) { if (this.events.get(event) === callback) this.events.delete(event) }
    isStyleLoaded() { return this.loaded }
    getSource(id: string) { return this.sources.get(id) }
    addSource(id: string, source: any) { this.sources.set(id, { ...source, setData: vi.fn() }) }
    getZoom() { return 10 }
  },
  Marker: class {
    options: any; setLngLat = vi.fn().mockReturnThis(); addTo = vi.fn().mockReturnThis(); remove = vi.fn()
    constructor(options: any) { this.options = options; fake.markers.push(this) }
  },
}))
let mountMap: typeof import('../src/client/map-core.ts').mountMap
let offlineMapStyle: typeof import('../src/client/map-core.ts').offlineMapStyle
let unwrapRoute: typeof import('../src/client/map-core.ts').unwrapRoute
import type { GenuiMap } from '../src/client/spec.ts'
const node: GenuiMap = { type: 'map', locations: [{ id: 'a', label: '<script>attack</script>', coordinates: [179, 10] }, { id: 'b', label: 'B', coordinates: [-179, 20] }], routes: [{ id: 'route', label: 'Route', coordinates: [[179, 10], [-179, 20]] }] }
const options = () => ({ onSelect: vi.fn(), onError: vi.fn(), onReady: vi.fn(), markerLabel: (s: string) => s })
const destroy: Array<() => void> = []
beforeEach(async () => {
  vi.resetModules()
  ;(globalThis as Record<string, unknown>).__GenuiAssetUrls__ = { 'maplibre-worker.js': '/map-worker.js', 'maplibre.css': '/map.css' }
  ;({ mountMap, offlineMapStyle, unwrapRoute } = await import('../src/client/map-core.ts'))
  fake.maps.length = 0; fake.markers.length = 0; fake.constructorFailure = false; fake.resetFailure = false; fake.duringConstructor = undefined; vi.clearAllMocks()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:map-worker'), revokeObjectURL: vi.fn() }))
})
afterEach(() => { for (const dispose of destroy.splice(0)) dispose(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })
function mount(opts = options()) { const result = mountMap(document.createElement('div'), node, '', opts); destroy.push(result.destroy); return result }
function loaded(index = 0) { const map = fake.maps[index]; map.loaded = true; map.events.get('load')(); return map }
describe('MapLibre engine boundary', () => {
  it('has zero external default sources and does not hijack wheel scrolling', () => {
    expect(offlineMapStyle()).toMatchObject({ version: 8, sources: {} })
    const opts = options(); mount(opts)
    expect(opts.onReady).not.toHaveBeenCalled()
    expect(fake.maps[0].options.scrollZoom).toBe(false)
    loaded()
    expect(opts.onReady).toHaveBeenCalledOnce()
    expect(fake.maps[0].options.style).not.toHaveProperty('glyphs')
    expect(fake.maps[0].options.style).not.toHaveProperty('sprite')
  })
  it('adds real marker objects and inline GeoJSON routes without executing label HTML', () => {
    const opts = options(); mount(opts); const map = loaded()
    expect(fake.markers).toHaveLength(2)
    const button = fake.markers[0].options.element as HTMLButtonElement
    expect(button.querySelector('script')).toBeNull()
    button.click()
    expect(opts.onSelect).toHaveBeenCalledExactlyOnceWith('a')
    expect(map.sources.get('__genui_routes').data.features[0].geometry).toEqual({ type: 'LineString', coordinates: [[179, 10], [181, 20]] })
    expect(map.addLayer).toHaveBeenCalledWith(expect.objectContaining({ type: 'line' }))
    expect(map.fitBounds).toHaveBeenCalledWith([[179, 10], [181, 20]], expect.anything())
  })
  it('reconciles markers by stable ID, updates routes, and removes obsolete data', () => {
    const controller = mount(); const map = loaded()
    controller.select('a')
    controller.update({ ...node, locations: [{ ...node.locations[0]!, label: 'Updated' }], routes: [] }, 'a')
    expect(fake.markers).toHaveLength(2)
    expect(fake.markers[0].options.element.getAttribute('aria-pressed')).toBe('true')
    expect(fake.markers[0].options.element.getAttribute('aria-label')).toBe('Updated')
    expect(fake.markers[1].remove).toHaveBeenCalledOnce()
    expect(map.sources.get('__genui_routes').setData).toHaveBeenCalledWith({ type: 'FeatureCollection', features: [] })
  })
  it('unwraps adjacent route segments without mutating the source', () => {
    const points: [number, number][] = [[179, 0], [-179, 1], [178, 2]]
    expect(unwrapRoute(points)).toEqual([[179, 0], [181, 1], [178, 2]])
    expect(points[1]).toEqual([-179, 1])
  })
})

it('preserves polar records but never plots or centers them at a different location', () => {
  const polar: GenuiMap = { type: 'map', center: [0, 90], locations: [{ id: 'pole', label: 'North Pole', coordinates: [0, 90] }], routes: [{ id: 'polar-route', label: 'Polar', coordinates: [[0, 80], [0, 90]] }] }
  const controller = mountMap(document.createElement('div'), polar, 'pole', options())
  destroy.push(controller.destroy)
  const map = loaded()
  expect(fake.markers).toHaveLength(0)
  expect(map.options.center).toEqual([0, 0])
  expect(map.sources.get('__genui_routes').data.features).toEqual([])
  controller.select('pole')
  expect(map.easeTo).not.toHaveBeenCalled()
})


it('continues updating inline routes while an existing source is loading', () => {
  const controller = mount(); const map = loaded()
  map.loaded = false
  controller.update({ ...node, routes: [] }, '')
  expect(map.sources.get('__genui_routes').setData).toHaveBeenCalledWith({ type: 'FeatureCollection', features: [] })
})


function workerCsp(change: Partial<SecurityPolicyViolationEvent> = {}) {
  // jsdom lacks SecurityPolicyViolationEvent; use its browser-defined fields.
  document.dispatchEvent(Object.assign(new Event('securitypolicyviolation'), {
    disposition: 'enforce', effectiveDirective: 'worker-src', blockedURI: 'blob', ...change,
  }))
}
