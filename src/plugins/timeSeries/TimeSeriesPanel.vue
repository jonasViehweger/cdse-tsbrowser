<template>
  <div class="ts-panel">
    <div v-if="error" class="ts-error">
      <span class="ts-error-message">{{ error }}</span>
      <button v-if="canRetry" type="button" class="ts-retry" @click="retry">Retry</button>
    </div>

    <div v-if="loading && data.length === 0" class="ts-loading">Loading…</div>

    <div v-if="!loading || data.length > 0" class="ts-chart-wrapper">
      <span v-if="appStore.selectedDate" class="selected-date-label">
        {{ appStore.selectedDate }}
      </span>
      <TimeSeriesChart
        ref="chartRef"
        :data="data"
        :flags="appStore.flags"
        :flag-labels="appStore.flagLabels"
        :selected-date="appStore.selectedDate"
        :y-mode="config.yMode"
        :y-min="config.yMin"
        :y-max="config.yMax"
        :unit="dataSource?.unit ?? ''"
        class="ts-chart"
        @point-click="appStore.setSelectedDate"
      />
    </div>

    <PanelSettingsModal
      v-if="showSettings"
      title="Time Series Settings"
      @cancel="showSettings = false"
      @apply="applySettings"
    >
      <label class="field-row">
        <span class="field-label">Data source</span>
        <select v-model="draft.dataSourceId" class="field-select">
          <option v-for="ds in allDataSources" :key="ds.id" :value="ds.id">{{ ds.name }}</option>
        </select>
      </label>

      <label class="field-row toggle-row">
        <span class="field-label">Cloud mask</span>
        <input v-model="draft.maskClouds" type="checkbox" />
      </label>

      <div v-if="draft.maskClouds" class="field-row scl-row">
        <div class="scl-header">
          <span class="field-label">Keep classes</span>
          <button type="button" class="link-btn" @click="resetSclToDefault">Reset</button>
        </div>
        <div class="scl-grid">
          <label v-for="c in SCL_CLASSES" :key="c.value" class="scl-item">
            <input v-model="draft.validSclClasses" type="checkbox" :value="c.value" />
            <span>{{ c.value }} — {{ c.label }}</span>
          </label>
        </div>
      </div>

      <p v-if="draft.maskClouds && draft.validSclClasses.length === 0" class="field-hint scl-hint">
        With no classes selected every classified acquisition is masked out.
      </p>

      <label class="field-row">
        <span class="field-label">Y-axis</span>
        <select v-model="draft.yMode" class="field-select">
          <option v-for="m in Y_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
      </label>

      <div v-if="draft.yMode === 'manual'" class="field-row">
        <span class="field-label">Range</span>
        <input
          v-model="draft.yMin"
          type="number"
          step="any"
          placeholder="min"
          class="field-input"
        />
        <input
          v-model="draft.yMax"
          type="number"
          step="any"
          placeholder="max"
          class="field-input"
        />
      </div>

      <p v-if="manualRangeInvalid" class="field-hint">
        Enter a min below the max, or the axis will fall back to auto.
      </p>
      <p v-else-if="draft.yMode === 'robust'" class="field-hint">
        Ignores outliers (e.g. missed cloud/snow) when fitting the axis. Off-scale
        acquisitions are marked with a triangle at the plot edge.
      </p>
    </PanelSettingsModal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, toRef } from 'vue'
import { useAppStore } from '../../stores/app'
import { useTimeSeries } from '../../composables/useTimeSeries'
import { usePanelAction, usePanelParams, type PanelProps } from '../../composables/usePanel'
import { DATA_SOURCES, getDataSource } from '../../config/datasources'
import {
  Y_MODES,
  SCL_CLASSES,
  DEFAULT_VALID_SCL,
  DEFAULT_TIME_SERIES_CONFIG,
  type TimeSeriesConfig,
} from './timeSeriesConfig'
import { computeRobustRange } from '../../utils/chartData'
import { buildTimeSeriesCsv, downloadCsv, timeSeriesCsvFilename } from '../../utils/csv'
import TimeSeriesChart from './TimeSeriesChart.vue'
import PanelSettingsModal from '../../components/PanelSettingsModal.vue'

const props = defineProps<PanelProps<TimeSeriesConfig>>()

const appStore = useAppStore()

const config = usePanelParams(props, DEFAULT_TIME_SERIES_CONFIG)
const dataSource = computed(() => getDataSource(config.dataSourceId))
const allDataSources = DATA_SOURCES

function updateTitle() {
  props.params?.api?.setTitle(dataSource.value?.name ?? 'Time Series')
}
watch(dataSource, updateTitle)

// ── Settings modal ──────────────────────────────────────────────────────────

/**
 * The config being edited. yMin/yMax are kept as strings: <input type="number">
 * yields '' when cleared, which must stay distinguishable from a genuine 0.
 */
type Draft = Omit<TimeSeriesConfig, 'yMin' | 'yMax'> & { yMin: string; yMax: string }

const showSettings = ref(false)
const draft = ref<Draft>(toDraft())

function toDraft(): Draft {
  return {
    ...config,
    validSclClasses: [...config.validSclClasses],
    yMin: config.yMin?.toString() ?? '',
    yMax: config.yMax?.toString() ?? '',
  }
}

function parseBound(s: string): number | null {
  const trimmed = String(s).trim()
  if (trimmed === '') return null
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : null
}

const manualRangeInvalid = computed(() => {
  if (draft.value.yMode !== 'manual') return false
  const lo = parseBound(draft.value.yMin)
  const hi = parseBound(draft.value.yMax)
  return lo == null || hi == null || lo >= hi
})

function resetSclToDefault() {
  draft.value.validSclClasses = [...DEFAULT_VALID_SCL]
}

function openSettings() {
  draft.value = toDraft()
  showSettings.value = true
}

function applySettings() {
  const d = draft.value
  Object.assign(config, {
    dataSourceId: d.dataSourceId,
    maskClouds: d.maskClouds,
    // Sorted so the persisted order is stable regardless of click order.
    validSclClasses: [...d.validSclClasses].sort((a, b) => a - b),
    yMode: d.yMode,
    yMin: parseBound(d.yMin),
    yMax: parseBound(d.yMax),
  })
  showSettings.value = false
}

usePanelAction(props, 'settings', openSettings)
usePanelAction(props, 'download', downloadData)

// ── Data & display ──────────────────────────────────────────────────────────

const { data, loading, error, canRetry, retry } = useTimeSeries(
  dataSource,
  toRef(config, 'maskClouds'),
  toRef(config, 'validSclClasses'),
)

// Switching to manual with empty fields: seed them from the range the user is
// currently looking at, so they adjust rather than guess from scratch.
watch(() => draft.value.yMode, (mode) => {
  const d = draft.value
  if (mode !== 'manual' || d.yMin !== '' || d.yMax !== '') return
  const seed = computeRobustRange(data.value)
  if (!seed) return
  d.yMin = seed[0].toPrecision(3)
  d.yMax = seed[1].toPrecision(3)
})

const chartRef = ref<InstanceType<typeof TimeSeriesChart> | null>(null)
let dimensionsListener: { dispose(): void } | undefined

onMounted(() => {
  updateTitle()
  // The chart's observer belongs to the main window, so in a popout it can stall
  // until that window next renders. Dockview's event follows the popout's own resize.
  dimensionsListener = props.params?.api?.onDidDimensionsChange(() => chartRef.value?.resize())
})

onUnmounted(() => dimensionsListener?.dispose())

function downloadData() {
  const csv = buildTimeSeriesCsv(data.value, dataSource.value?.unit || 'value')
  const filename = timeSeriesCsvFilename(
    dataSource.value?.name ?? 'timeseries',
    appStore.coordinate,
    appStore.startDate,
    appStore.endDate,
  )
  downloadCsv(filename, csv)
}
</script>

<style scoped>
.ts-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg);
  color: var(--text);
}

.ts-chart-wrapper {
  flex: 1;
  min-height: 0;
  position: relative;
}

.ts-chart {
  width: 100%;
  height: 100%;
}

.selected-date-label {
  position: absolute;
  bottom: 24px;
  left: 52px;
  font-size: 0.78rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--accent);
  letter-spacing: 0.03em;
  pointer-events: none;
  z-index: 1;
}

.ts-error {
  background: var(--bg-error);
  border-bottom: 1px solid var(--red);
  color: var(--red);
  font-size: 0.82rem;
  padding: 6px 10px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.ts-error-message {
  flex: 1;
  min-width: 0;
}

.ts-retry {
  flex-shrink: 0;
  background: none;
  border: 1px solid var(--red);
  border-radius: 4px;
  color: var(--red);
  cursor: pointer;
  font-size: 0.78rem;
  padding: 2px 10px;
}

.ts-retry:hover {
  background: var(--red);
  color: var(--bg);
}

.ts-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-muted);
  font-size: 0.9rem;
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

.field-select,
.field-input {
  flex: 1;
  /* Override min-width:auto so flex items can shrink past the input's
     intrinsic size — otherwise the paired min/max inputs overflow the modal. */
  min-width: 0;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  color: var(--text);
  font-size: 0.85rem;
  padding: 6px 8px;
  outline: none;
}

.field-select:focus,
.field-input:focus {
  border-color: var(--accent);
}

.toggle-row {
  cursor: pointer;
  user-select: none;
}

/* ── SCL class picker ── */

.scl-row {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}

.scl-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.link-btn {
  background: none;
  border: none;
  color: var(--accent);
  cursor: pointer;
  font-size: 0.75rem;
  padding: 0;
}

.scl-grid {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 180px;
  overflow-y: auto;
  background: var(--bg-input);
  border: 1px solid var(--border-mid);
  border-radius: 4px;
  padding: 8px;
}

.scl-item {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 0.8rem;
  user-select: none;
}

.field-hint {
  margin: -8px 0 0 102px;
  font-size: 0.75rem;
  line-height: 1.35;
  color: var(--text-muted);
}

/* The class picker is full-width, so its hint isn't indented past a label. */
.scl-hint {
  margin-left: 0;
}

</style>
