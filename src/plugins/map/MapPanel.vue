<template>
  <div class="map-panel">
    <div v-if="status === 'loading'" class="map-status">
      Setting up WMS instance…
    </div>
    <div v-else-if="status === 'error'" class="map-status map-status-error" :title="errorDetail">
      WMS setup failed — {{ errorDetail }}
    </div>
    <div ref="mapEl" class="map-container"></div>

    <PanelSettingsModal
      v-if="showSettings"
      title="Map Settings"
      @cancel="showSettings = false"
      @apply="applySettings"
    >
      <label class="field-row">
        <span class="field-label">Layer</span>
        <select v-model="pendingLayer" class="field-select" :disabled="layersStatus !== 'ready'">
          <option v-if="layersStatus === 'loading'" value="" disabled>Loading…</option>
          <option v-else-if="layersStatus === 'error'" value="" disabled>Failed to load layers</option>
          <option v-for="l in layers" :key="l.id" :value="l.id">{{ l.title }}</option>
        </select>
      </label>
    </PanelSettingsModal>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import * as L from 'leaflet'
import { useAppStore } from '../../stores/app'
import { ensureWmsInstance, listWmsLayers } from '../../services/wmsConfigApi'
import type { WmsLayer } from '../../services/wmsConfigApi'
import { useAuthStore } from '../../stores/auth'
import { useMapPointPicker } from '../../composables/useMapPointPicker'
import { useLeafletMap } from '../../composables/useLeafletMap'
import { usePanelAction, usePanelParams, type PanelProps } from '../../composables/usePanel'
import PanelSettingsModal from '../../components/PanelSettingsModal.vue'
import { SingleImageWms, MAX_WMS_IMAGE_SIZE } from './singleImageWms'
import { errorMessage } from '../../utils/error'

const props = defineProps<PanelProps<{ activeLayer: string }>>()

const appStore = useAppStore()
const authStore = useAuthStore()
const pointPicker = useMapPointPicker()

const config = usePanelParams(props, { activeLayer: 'TRUE-COLOR' })

const mapEl = ref<HTMLDivElement | null>(null)
const leaflet = useLeafletMap(mapEl, props, { zoom: 16, pixelMarker: true, follow: 'offscreen' })
const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const errorDetail = ref('')

const layers = ref<WmsLayer[]>([])
const layersStatus = ref<'loading' | 'ready' | 'error'>('loading')

let wmsLayer: L.WMSTileLayer | SingleImageWms | null = null
let wmsBaseUrl = ''

/** The date the map shows: selectedDate, debounced. */
const mapDate = ref(appStore.selectedDate)

function timeParam(date: string | null): string {
  if (!date) return ''
  return `${date}T00:00:00Z/${date}T23:59:59Z`
}

function wmsParams(): { layers: string } & Record<string, string | boolean> {
  const time = timeParam(mapDate.value)
  return {
    layers: config.activeLayer,
    format: 'image/png',
    transparent: false,
    ...(time ? { TIME: time } : {}),
  }
}

// Fetch one image for the whole viewport while it fits in a single GetMap
// request; fall back to tiles for larger panels.
function syncWmsLayer() {
  const map = leaflet.map
  if (!map || !wmsBaseUrl) return
  const size = map.getSize()
  const single = size.x <= MAX_WMS_IMAGE_SIZE && size.y <= MAX_WMS_IMAGE_SIZE
  if (wmsLayer && (wmsLayer instanceof SingleImageWms) === single) return

  wmsLayer?.remove()
  wmsLayer = single
    ? new SingleImageWms(wmsBaseUrl, wmsParams())
    : new L.WMSTileLayer(wmsBaseUrl, { ...wmsParams(), version: '1.1.1' } as L.WMSTileLayerOptions)
  wmsLayer.addTo(map)
}

function refreshWmsParams() {
  if (wmsLayer instanceof SingleImageWms) wmsLayer.setParams(wmsParams())
  else wmsLayer?.setParams(wmsParams() as L.WMSParams)
}

function updateTitle() {
  const id = config.activeLayer
  props.params?.api?.setTitle(layers.value.find(l => l.id === id)?.title ?? id)
}

async function setup() {
  if (!authStore.isAuthenticated) return
  status.value = 'loading'
  // Fetch the layer list first: it exercises the configuration API with the
  // cached instance ID and repairs it if that ID belongs to another account.
  // The map's tile requests are plain <img> loads whose 403s we cannot inspect,
  // so the instance has to be validated before the WMS layer is built.
  try {
    layers.value = await listWmsLayers()
    layersStatus.value = 'ready'
  } catch {
    layersStatus.value = 'error'
  }
  try {
    const instanceId = await ensureWmsInstance()
    const map = leaflet.init()
    if (!map) return
    wmsBaseUrl = `${import.meta.env.VITE_API_BASE}/ogc/wms/${instanceId}`
    syncWmsLayer()
    map.on('resize', syncWmsLayer)
    pointPicker.attach(map)
    status.value = 'ready'
    updateTitle()
  } catch (e) {
    status.value = 'error'
    errorDetail.value = errorMessage(e)
  }
}

// ── Settings ────────────────────────────────────────────────────────────────

const showSettings = ref(false)
const pendingLayer = ref(config.activeLayer)

function openSettings() {
  pendingLayer.value = config.activeLayer
  showSettings.value = true
}

function applySettings() {
  config.activeLayer = pendingLayer.value
  showSettings.value = false
}

usePanelAction(props, 'settings', openSettings)

// ── Watchers ────────────────────────────────────────────────────────────────

// Re-try setup when credentials become available
watch(() => authStore.isAuthenticated, (authenticated) => {
  if (authenticated && status.value === 'idle') setup()
})

// Update WMS TIME when the selected date settles. Stepping through dates with
// held or rapidly pressed arrow keys would otherwise request every one of them.
const DATE_DEBOUNCE_MS = 300
let dateTimer: ReturnType<typeof setTimeout> | undefined

watch(() => appStore.selectedDate, (date) => {
  clearTimeout(dateTimer)
  dateTimer = setTimeout(() => {
    mapDate.value = date
    if (timeParam(date)) refreshWmsParams()
  }, DATE_DEBOUNCE_MS)
})

watch(() => config.activeLayer, () => {
  updateTitle()
  refreshWmsParams()
})

onMounted(() => {
  updateTitle()
  if (authStore.isAuthenticated) setup()
})

onUnmounted(() => {
  clearTimeout(dateTimer)
  wmsLayer = null
})
</script>

<style scoped>
.map-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.map-status {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px 16px;
  font-size: 0.85rem;
  color: var(--text-muted);
  font-style: italic;
  flex-shrink: 0;
}

.map-status-error {
  color: var(--red);
  font-style: normal;
  cursor: help;
  background: var(--bg-error);
  border-bottom: 1px solid var(--red);
}

.map-container {
  flex: 1;
  min-height: 0;
}

/* ── Settings modal fields ── */

.field-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.field-label {
  width: 90px;
  flex-shrink: 0;
  font-size: 0.85rem;
  color: var(--text-sub);
}

.field-select {
  flex: 1;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  font-size: 0.85rem;
  padding: 6px 8px;
  outline: none;
}

.field-select:focus {
  border-color: var(--accent);
}
</style>
