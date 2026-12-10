import { watch, onUnmounted, type Ref } from 'vue'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useAppStore } from '../stores/app'
import { basemapUrl } from '../utils/basemap'
import { buildPixelPolygon } from '../utils/geometry'
import type { PanelProps } from './usePanel'

export interface LeafletMapOptions {
  zoom: number
  /** Outline the analysed 10 m pixel at the current coordinate. */
  pixelMarker?: boolean
  /**
   * How the view follows the current coordinate: `offscreen` only pans when it
   * left the view, so a point picked inside the map doesn't slide out from
   * under the cursor; `always` keeps it centred.
   */
  follow: 'offscreen' | 'always'
}

function pixelLatLngs(lon: number, lat: number): L.LatLngExpression[] {
  return buildPixelPolygon(lon, lat).coordinates[0].map(([lng, la]) => [la, lng] as L.LatLngExpression)
}

/**
 * A Leaflet map inside a dockview panel: basemap, resize handling (popouts
 * included), following the app coordinate, and teardown on unmount.
 *
 * Call `init()` once the element is mounted (and whatever else the panel needs
 * is ready); it returns the map, or null if there is no element yet.
 */
export function useLeafletMap(el: Ref<HTMLElement | null>, props: PanelProps<object>, opts: LeafletMapOptions) {
  const appStore = useAppStore()

  let map: L.LeafletMap | null = null
  let basemap: L.TileLayer | null = null
  let pixel: L.Polygon | null = null
  let resizeObserver: ResizeObserver | null = null
  let dimensionsListener: { dispose(): void } | undefined

  function init(): L.LeafletMap | null {
    if (map) return map
    if (!el.value) return null

    const [lon, lat] = appStore.coordinate
    map = new L.LeafletMap(el.value, { zoomControl: true, attributionControl: false }).setView([lat, lon], opts.zoom)
    basemap = new L.TileLayer(basemapUrl(), { maxZoom: 19 }).addTo(map)

    if (opts.pixelMarker) {
      // Outline only so the centre pixel stays visible; bright yellow stands out
      // against natural earth tones.
      pixel = new L.Polygon(pixelLatLngs(lon, lat), { color: '#ffff00', fillOpacity: 0, weight: 2 }).addTo(map)
    }

    resizeObserver = new ResizeObserver(() => map?.invalidateSize())
    resizeObserver.observe(el.value)
    // The observer belongs to the main window, so in a popout it can stall until
    // that window next renders. Dockview's event follows the popout's own resize.
    dimensionsListener = props.params?.api?.onDidDimensionsChange(() => map?.invalidateSize())

    return map
  }

  watch(() => appStore.coordinate, ([lon, lat]) => {
    pixel?.setLatLngs(pixelLatLngs(lon, lat))
    if (!map) return
    if (opts.follow === 'always' || !map.getBounds().contains([lat, lon])) map.panTo([lat, lon])
  })

  watch(() => appStore.effectiveTheme, () => { basemap?.setUrl(basemapUrl()) })

  onUnmounted(() => {
    resizeObserver?.disconnect()
    dimensionsListener?.dispose()
    map?.remove()
    map = basemap = pixel = null
  })

  return {
    init,
    /** The map once `init()` created it. */
    get map() { return map },
    /** Keep the pixel outline above a newly added layer. */
    raisePixelMarker: () => pixel?.bringToFront(),
  }
}
