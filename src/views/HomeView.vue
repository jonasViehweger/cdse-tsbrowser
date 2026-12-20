<template>
  <div class="home" :data-theme="appStore.effectiveTheme === 'light' ? 'light' : undefined">
    <!-- Left panel -->
    <aside class="sidebar">
      <div class="brand">
        <img src="/favicon.svg" alt="Logo" class="logo" />
        <div>
          <h1 class="app-title">CDSE TS Browser</h1>
          <p class="app-sub">Copernicus Dataspace Time-Series Explorer</p>
        </div>
      </div>

      <!-- Credentials: a card only while there is something to do -->
      <div v-if="authStore.isAuthenticated" class="connected">
        <span>● {{ authStore.cdseUser ? `Logged in as ${authStore.cdseUser}` : 'Connected to CDSE' }}</span>
        <button class="link" @click="disconnect">Log out</button>
      </div>
      <section v-else class="card">
        <div class="card-header">
          <h2 class="card-title">Credentials</h2>
          <span class="badge badge-off">Not connected</span>
        </div>
        <CdseLogin />
      </section>

      <section class="card">
        <h2 class="card-title">Campaigns</h2>
        <!-- Above the list, so they stay put when it arrives. -->
        <div class="button-row">
          <button class="btn btn-ghost" @click="ui.openDialog('new')">New…</button>
          <button class="btn btn-ghost" @click="ui.openDialog('open')">Open…</button>
        </div>
        <CampaignList v-if="campaigns.length" :campaigns="shownCampaigns" :disabled="opening" @open="openCampaign" />
        <p v-else class="hint">Label many points with the same form and flags. Campaigns you work on show up here.</p>
        <button v-if="campaigns.length > shownCampaigns.length" class="link" @click="showAll = true">Show all {{ campaigns.length }}</button>
        <p v-if="campaignError" class="coord-error" role="alert">{{ campaignError }}</p>
      </section>

      <!-- Coordinate: type it, or click the map -->
      <section class="card">
        <h2 class="card-title">Explore a point</h2>
        <input
          v-model="coordInput"
          type="text"
          class="coord-input"
          :class="{ 'input-error': coordError }"
          placeholder="lat, lon  e.g. 47.3456, 15.0439"
          aria-label="Coordinate"
          inputmode="decimal"
          @keydown.enter="applyCoord"
          @input="coordError = ''"
        />
        <p v-if="coordError" class="coord-error">{{ coordError }}</p>
        <p v-else-if="!picked" class="hint">Click on the map, or type a coordinate above.</p>
        <div class="date-row">
          <div class="field">
            <label for="home-start">Start</label>
            <input id="home-start" v-model="startDate" type="date" />
          </div>
          <div class="field">
            <label for="home-end">End</label>
            <input id="home-end" v-model="endDate" type="date" />
          </div>
        </div>
        <button class="btn btn-accent btn-full" :disabled="!coordInput.trim()" @click="open">Open time series →</button>
      </section>
    </aside>

    <!-- Map -->
    <div ref="mapEl" class="map"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { disconnect } from '../services/auth'
import CdseLogin from '../components/CdseLogin.vue'
import CampaignList from '../components/campaign/CampaignList.vue'
import { useUiStore } from '../stores/ui'
import { useCampaignActions } from '../composables/useCampaignActions'
import { listCampaigns, type CampaignSummary } from '../utils/recentCampaigns'
import { errorMessage } from '../utils/error'
import { BASEMAP_URL } from '../utils/basemap'
import { parseLatLon, formatLatLon } from '../utils/coordinate'

const appStore = useAppStore()
const authStore = useAuthStore()
const ui = useUiStore()
const actions = useCampaignActions()

// ── Campaigns ───────────────────────────────────────────────────────────────
const MAX_SHOWN = 3
const campaigns = ref<CampaignSummary[]>([])
const showAll = ref(false)
const opening = ref(false)
const campaignError = ref('')
const shownCampaigns = computed(() => showAll.value ? campaigns.value : campaigns.value.slice(0, MAX_SHOWN))

onMounted(async () => { campaigns.value = await listCampaigns().catch(() => []) })

async function openCampaign(name: string) {
  campaignError.value = ''
  opening.value = true
  try {
    await actions.openStored(name)
  } catch (e) {
    campaignError.value = errorMessage(e)
  } finally {
    opening.value = false
  }
}

// ── Date range ──────────────────────────────────────────────────────────────
const startDate = ref(appStore.startDate)
const endDate   = ref(appStore.endDate)

// ── Map ─────────────────────────────────────────────────────────────────────
const mapEl = ref<HTMLDivElement | null>(null)
const picked = ref<[number, number] | null>(null)
const coordInput = ref('')
const coordError = ref('')

/** Zoom to settle on when a coordinate is typed rather than clicked. */
const TYPED_ZOOM = 13

let map: L.LeafletMap | null = null
let marker: L.CircleMarker | null = null

/** Single place a coordinate becomes the selection, whoever chose it. */
function setPicked(lon: number, lat: number, recentre: boolean) {
  picked.value = [lon, lat]
  coordInput.value = formatLatLon(lon, lat)
  coordError.value = ''

  if (!map) return
  if (marker) {
    marker.setLatLng([lat, lon])
  } else {
    marker = new L.CircleMarker([lat, lon], {
      radius: 7,
      color: 'var(--accent)',
      fillColor: 'var(--accent)',
      fillOpacity: 0.9,
      weight: 2,
    }).addTo(map)
  }

  // Typing a far-away coordinate should bring the map to it; clicking should
  // not yank the view out from under the click.
  if (recentre) map.setView([lat, lon], Math.max(map.getZoom(), TYPED_ZOOM))
}

function applyCoord() {
  if (!coordInput.value.trim()) return

  const parsed = parseLatLon(coordInput.value)
  if (!parsed.ok) {
    coordError.value = parsed.error
    return
  }

  setPicked(parsed.value.lon, parsed.value.lat, true)
}

onMounted(() => {
  if (!mapEl.value) return
  map = new L.LeafletMap(mapEl.value, { zoomControl: true, attributionControl: false }).setView([20, 0], 2)
  new L.TileLayer(BASEMAP_URL, { maxZoom: 19 }).addTo(map)

  map.on('click', (e: L.LeafletPointerEvent) => {
    const { lng: lon, lat } = e.latlng.wrap()
    setPicked(lon, lat, false)
  })
})

onUnmounted(() => { map?.remove(); map = null })

// ── Navigate ─────────────────────────────────────────────────────────────────
function open() {
  // Typed or edited without confirming it: honour what is in the box.
  if (!picked.value || coordInput.value.trim() !== formatLatLon(...picked.value)) applyCoord()
  if (!picked.value || coordError.value) return

  const [lon, lat] = picked.value
  appStore.setCoordinate(lon, lat)
  if (startDate.value && endDate.value) appStore.setDateRange(startDate.value, endDate.value)
  ui.leaveHome()
}
</script>

<style scoped>
.home {
  display: grid;
  grid-template-columns: 360px 1fr;
  height: 100vh;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
}

/* ── Sidebar ── */
.sidebar {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 24px 20px;
  background: var(--bg-panel);
  border-right: 1px solid var(--border);
  overflow-y: auto;
}

/* Without this the cards and the Open button compress to fit a short viewport
   instead of overflowing, so the sidebar never scrolls and the button vanishes. */
.sidebar > * {
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 4px;
}

.logo {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
}

.app-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--text);
}

.app-sub {
  margin: 2px 0 0;
  font-size: 0.75rem;
  color: var(--text-muted);
}

/* ── Cards ── */
.card {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-title {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-sub);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.badge {
  font-size: 0.72rem;
  padding: 2px 8px;
  border-radius: 99px;
  font-weight: 600;
}

.badge-off { background: var(--bg-error);   color: var(--red);   }

.hint {
  font-size: 0.82rem;
  color: var(--text-muted);
  line-height: 1.55;
  margin: 0;
}

.connected {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--green);
  font-size: 0.82rem;
}

.link {
  background: none;
  border: none;
  color: var(--text-sub);
  cursor: pointer;
  font: inherit;
  font-size: 0.8rem;
  text-align: left;
  text-decoration: underline;
}

.button-row { display: flex; gap: 8px; }
.button-row .btn { flex: 1; }

/* ── Fields ── */
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field label {
  font-size: 0.78rem;
  color: var(--text-sub);
}

.field input,
.coord-input {
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  padding: 7px 10px;
  font-size: 0.88rem;
  outline: none;
  width: 100%;
  box-sizing: border-box;
  color-scheme: dark;
}

.field input:focus,
.coord-input:focus { border-color: var(--accent); }

.field input { padding: 7px 6px; font-size: 0.82rem; }

[data-theme="light"] .field input,
[data-theme="light"] .coord-input { color-scheme: light; }

.date-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.coord-input {
  font-family: monospace;
  color: var(--accent);
}

.coord-input.input-error { border-color: var(--red); }

.coord-error {
  margin: 6px 0 0;
  color: var(--red);
  font-size: 0.78rem;
}

/* ── Buttons ── */
.btn {
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.88rem;
  padding: 9px 16px;
  font-weight: 600;
  transition: opacity 0.1s;
}

.btn:disabled { opacity: 0.4; cursor: not-allowed; }

.btn-accent {
  background: var(--accent);
  color: var(--bg-panel);
}

.btn-accent:not(:disabled):hover { opacity: 0.85; }

.btn-ghost {
  background: var(--bg-input);
  color: var(--text);
}

.btn-ghost:hover { background: var(--bg-hover); }

.btn-full { width: 100%; }

/* ── Map ── */
.map {
  height: 100%;
  cursor: crosshair;
}

/* ── Narrow screens ──
   Stack map over sidebar. The app shell sets `overflow: hidden` on html/body,
   so the page itself cannot scroll — .home has to be the scroll container. */
@media (max-width: 860px) {
  .home {
    grid-template-columns: 1fr;
    grid-template-rows: auto auto;
    height: 100%;
    overflow-y: auto;
  }

  /* Map first: picking a location is the point of this page. */
  .map {
    order: -1;
    height: 45vh;
    min-height: 240px;
  }

  .sidebar {
    /* .home scrolls now; a nested scroller here would trap the content. */
    overflow-y: visible;
    border-right: none;
    border-top: 1px solid var(--border);
    padding: 16px;
  }
}
</style>
