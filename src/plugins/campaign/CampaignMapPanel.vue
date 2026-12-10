<template>
  <div class="campaign-map-panel">
    <div class="map-toolbar">
      <span v-if="!campaignStore.isActive" class="status-text">No campaign loaded.</span>
      <span v-else class="status-text">
        {{ campaignStore.features.length }} samples —
        {{ completedCount }} complete
      </span>
      <span v-if="labelling.queue.length" class="queue-badge">Queue: {{ labelling.queue.length }} left</span>
      <span v-if="labelling.queueNote" class="queue-note">{{ labelling.queueNote }}</span>
      <span v-if="labelling.saveError" class="save-error">{{ labelling.saveError }}</span>
      <button
        v-if="campaignStore.isActive && currentSampleId != null"
        class="btn-save-next"
        @click="labelling.saveAndNext()"
      >Save &amp; Next</button>
    </div>

    <div ref="mapEl" class="campaign-map"></div>

    <PanelSettingsModal
      v-if="showSettings"
      title="Campaign Map Settings"
      @cancel="showSettings = false"
      @apply="applySettings"
    >
      <label class="field-row">
        <span class="field-label">Next sample</span>
        <select v-model="draftField" class="field-select">
          <option value="">First missing a required field</option>
          <option v-for="f in campaignStore.currentFields" :key="f.key" :value="f.key">
            First with empty “{{ f.label }}”
          </option>
        </select>
      </label>

      <label class="field-row align-top">
        <span class="field-label">Queue</span>
        <div class="field-stack">
          <textarea
            v-model="draftQueue"
            class="field-textarea"
            rows="3"
            placeholder="12, 48, 103"
            spellcheck="false"
          ></textarea>
          <p class="field-hint">
            Walks these sample ids in order instead of the rule above. Each one leaves
            the queue once its sample is saved.
            <span v-if="draftUnknownCount" class="field-warn">
              {{ draftUnknownCount }} id{{ draftUnknownCount > 1 ? 's are' : ' is' }} not in this
              campaign and will be dropped.
            </span>
          </p>
        </div>
      </label>

      <label class="field-row align-top">
        <span class="field-label">Pre-fetch</span>
        <div class="field-stack">
          <input
            v-model.number="draftPrefetch"
            type="number"
            min="0"
            max="20"
            class="field-input"
          />
          <p class="field-hint">
            Loads the time series of this many upcoming samples in the background, so
            they show up right away. 0 turns it off. Each one costs processing units,
            even if you skip it.
          </p>
        </div>
      </label>
    </PanelSettingsModal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import * as L from 'leaflet'
import { useAppStore } from '../../stores/app'
import { useCampaignStore } from '../../stores/campaign'
import { useLabellingStore } from '../../stores/labelling'
import { useLeafletMap } from '../../composables/useLeafletMap'
import { usePanelAction, type PanelProps } from '../../composables/usePanel'
import { sameCoordinate } from '../../utils/coordinate'
import PanelSettingsModal from '../../components/PanelSettingsModal.vue'

const props = defineProps<PanelProps>()

const appStore = useAppStore()
const campaignStore = useCampaignStore()
const labelling = useLabellingStore()

const mapEl = ref<HTMLDivElement | null>(null)
const leaflet = useLeafletMap(mapEl, props, { zoom: 10, follow: 'always' })
const markerLayer = new L.LayerGroup()

const completedCount = computed(() =>
  campaignStore.features.filter(f => campaignStore.labellingStatus(f.properties.sample_id) === 'complete').length
)

const currentSampleId = computed(() => campaignStore.currentSampleId)

// ── Settings dialog (opened from the group header) ──────────────────────────

const showSettings = ref(false)
const draftField = ref('')
const draftQueue = ref('')
const draftPrefetch = ref(0)

const draftUnknownCount = computed(() => labelling.parseQueue(draftQueue.value).unknown)

function openSettings() {
  const current = labelling.navSettings()
  draftField.value = current.field
  draftQueue.value = current.queueText
  draftPrefetch.value = current.prefetch
  showSettings.value = true
}

function applySettings() {
  labelling.setNavSettings({ field: draftField.value, queueText: draftQueue.value, prefetch: draftPrefetch.value })
  showSettings.value = false
}

usePanelAction(props, 'settings', openSettings)

// ── Markers ─────────────────────────────────────────────────────────────────

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function markerColour(status: 'unlabelled' | 'complete', isSelected: boolean): string {
  if (isSelected) return cssVar('--accent')
  return status === 'complete' ? cssVar('--green') : cssVar('--text-muted')
}

function buildMarkers() {
  markerLayer.clearLayers()
  for (const feat of campaignStore.features) {
    const [lon, lat] = feat.geometry.coordinates
    const isSelected = sameCoordinate(appStore.coordinate, feat.geometry.coordinates)
    const colour = markerColour(campaignStore.labellingStatus(feat.properties.sample_id), isSelected)

    const marker = new L.CircleMarker([lat, lon], {
      radius: 6,
      color: colour,
      fillColor: colour,
      fillOpacity: 0.85,
      weight: isSelected ? 3 : 1.5,
    })
    marker.on('click', () => appStore.setCoordinate(lon, lat))
    markerLayer.addLayer(marker)
  }
}

watch(
  [() => campaignStore.features, () => campaignStore.sampleRecords, () => appStore.coordinate, () => appStore.effectiveTheme],
  () => buildMarkers(),
)

onMounted(() => {
  const map = leaflet.init()
  if (!map) return
  markerLayer.addTo(map)
  buildMarkers()
})
</script>

<style scoped>
.campaign-map-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.map-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  font-size: 0.82rem;
}

.status-text {
  color: var(--text-muted);
  font-style: italic;
  flex: 1;
}

.save-error {
  color: var(--red);
  font-style: italic;
  margin-right: 6px;
}

.btn-save-next {
  background: var(--accent);
  border: none;
  border-radius: 4px;
  color: var(--bg);
  cursor: pointer;
  font-size: 0.78rem;
  font-weight: 600;
  padding: 3px 10px;
  flex-shrink: 0;
}

.btn-save-next:hover {
  opacity: 0.85;
}

.queue-badge {
  color: var(--accent);
  flex-shrink: 0;
}

.queue-note {
  color: var(--text-muted);
  font-style: italic;
  flex-shrink: 0;
}

.field-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.field-row.align-top {
  align-items: flex-start;
}

.field-label {
  width: 90px;
  flex-shrink: 0;
  font-size: 0.85rem;
  color: var(--text-sub);
}

.field-select,
.field-input,
.field-textarea {
  width: 100%;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  font-size: 0.85rem;
  font-family: inherit;
  padding: 6px 8px;
  outline: none;
}

.field-select {
  flex: 1;
}

.field-textarea {
  resize: vertical;
}

.field-input {
  width: 80px;
}

.field-select:focus,
.field-input:focus,
.field-textarea:focus {
  border-color: var(--accent);
}

.field-stack {
  flex: 1;
  min-width: 0;
}

.field-hint {
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 1.4;
  margin-top: 5px;
}

.field-warn {
  color: var(--orange);
}

.campaign-map {
  flex: 1;
  min-height: 0;
}
</style>
