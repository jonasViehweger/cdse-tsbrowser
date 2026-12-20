<template>
  <div class="dlg-section">
    <div class="dlg-row">
      <label class="dlg-btn dlg-file">
        Choose GeoJSON…
        <input type="file" accept=".geojson,.json" @change="onFile" />
      </label>
      <span class="dlg-hint">Or drop it here. Point geometries; <code>sample_id</code> is used if present.</span>
    </div>

    <div class="dlg-field">
      <label class="dlg-label" for="points-text">Or paste coordinates, one <code>lat, lon</code> or <code>lat, lon, id</code> per line</label>
      <div class="dlg-row paste">
        <textarea id="points-text" v-model="text" class="dlg-input" rows="3" placeholder="47.3456, 15.0439" spellcheck="false"></textarea>
        <button class="dlg-btn" :disabled="!text.trim()" @click="addText">Add</button>
      </div>
    </div>

    <p class="dlg-hint">Or click the map. Click a new point again to take it out.</p>
    <div ref="mapEl" class="map"></div>

    <p v-if="error" class="dlg-error" role="alert">{{ error }}</p>
    <p v-if="points.length" class="summary" role="status">
      <strong>{{ result.features.length }} new {{ result.features.length === 1 ? 'point' : 'points' }}</strong>
      <span v-if="result.duplicates"> · {{ result.duplicates }} already there, skipped</span>
      <span v-if="result.renumbered"> · {{ result.renumbered }} got a new ID, theirs was taken</span>
      · <button class="dlg-link" @click="points = []">Clear</button>
    </p>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { CampaignFeature } from '../../types/campaign'
import { newSamples, pointsFromGeoJSON, pointsFromText, type ParsedPoints, type PointCandidate } from '../../utils/samples'
import { BASEMAP_URL } from '../../utils/basemap'
import { FILE_WITHHELD } from '../../utils/fileDrop'
import { errorMessage } from '../../utils/error'

const props = defineProps<{ existing: CampaignFeature[] }>()
const points = defineModel<PointCandidate[]>({ required: true })

const text = ref('')
const error = ref('')
const result = computed(() => newSamples(points.value, props.existing))

/** Returns whether all of them could be read. */
function add({ points: read, unreadable }: ParsedPoints): boolean {
  points.value = [...points.value, ...read]
  error.value = unreadable ? `${unreadable} could not be read as a point with valid coordinates (degrees, WGS 84).` : ''
  fit()
  return unreadable === 0
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await addFile(file)
  // Cleared so choosing the same file again counts as a change.
  input.value = ''
}

async function addFile(file: File | null) {
  if (!file) { error.value = FILE_WITHHELD; return }
  try {
    add(pointsFromGeoJSON(JSON.parse(await file.text())))
  } catch (err) {
    error.value = errorMessage(err)
  }
}

defineExpose({ addFile })

function addText() {
  if (add(pointsFromText(text.value))) text.value = ''
}

// ── Map ─────────────────────────────────────────────────────────────────────

const mapEl = ref<HTMLElement | null>(null)
let map: L.LeafletMap | null = null
const existingLayer = new L.LayerGroup()
const newLayer = new L.LayerGroup()

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

const RADIUS = 6

function circle(lon: number, lat: number, colour: string) {
  // Not interactive: checking thousands of them on every mouse move is slow.
  return new L.CircleMarker([lat, lon], { interactive: false, radius: RADIUS, color: colour, fillColor: colour, fillOpacity: 0.85, weight: 1.5 })
}

function drawExisting() {
  existingLayer.clearLayers()
  const colour = cssVar('--text-muted')
  for (const { geometry: { coordinates: [lon, lat] } } of props.existing) {
    existingLayer.addLayer(circle(lon, lat, colour))
  }
}

function drawNew() {
  newLayer.clearLayers()
  const colour = cssVar('--orange')
  for (const { lon, lat } of points.value) newLayer.addLayer(circle(lon, lat, colour))
}

/** Take out the new point under the cursor, or add one there. */
function onMapClick(e: L.LeafletPointerEvent) {
  const { lng: lon, lat } = e.latlng.wrap()
  const hit = points.value.findIndex(p =>
    map!.latLngToContainerPoint([p.lat, p.lon]).distanceTo(e.containerPoint) <= RADIUS + 2)
  points.value = hit < 0 ? [...points.value, { lon, lat }] : points.value.filter((_, i) => i !== hit)
}

/** Show the new points, or the campaign's if there are none. */
function fit() {
  const at = points.value.length
    ? points.value.map(p => [p.lat, p.lon] as [number, number])
    : props.existing.map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0]] as [number, number])
  if (map && at.length) map.fitBounds(new L.LatLngBounds(at), { maxZoom: 13, padding: [20, 20], animate: false })
}

watch(points, drawNew)
watch(() => props.existing, () => { drawExisting(); fit() })

onMounted(() => {
  if (!mapEl.value) return
  // Two points placed quickly are a double click.
  map = new L.LeafletMap(mapEl.value, { attributionControl: false, doubleClickZoom: false, renderer: new L.Canvas() }).setView([20, 0], 1)
  new L.TileLayer(BASEMAP_URL, { maxZoom: 19 }).addTo(map)
  existingLayer.addTo(map)
  newLayer.addTo(map)
  map.on('click', onMapClick)
  drawExisting()
  drawNew()
  fit()
})

onUnmounted(() => { map?.remove(); map = null })
</script>

<style scoped>
.map {
  height: 260px;
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: crosshair;
}

.paste { align-items: flex-end; }
textarea { resize: vertical; font-family: monospace; }
.summary { line-height: 1.5; }
</style>
