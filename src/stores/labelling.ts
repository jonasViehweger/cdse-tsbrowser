import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import type { SampleRecord } from '../types/campaign'
import { usePrefetchTimeSeries } from '../composables/useTimeSeries'
import { useAppStore } from './app'
import { saveCampaignMeta } from '../utils/campaignIdb'
import { useCampaignStore, sameRecord } from './campaign'

const NAV_KEY = 'campaign-nav'
const DEFAULT_PREFETCH = 2
const MAX_PREFETCH = 20

/** Move or drop the navigation settings of a campaign that was renamed or removed. */
export function moveNavSettings(from: string, to?: string) {
  try {
    const raw = localStorage.getItem(`${NAV_KEY}:${from}`)
    if (raw && to) localStorage.setItem(`${NAV_KEY}:${to}`, raw)
    localStorage.removeItem(`${NAV_KEY}:${from}`)
  } catch { /* storage unavailable */ }
}

export interface NavSettings {
  /** Field whose emptiness marks a sample as still to do. '' = any required field. */
  field: string
  /** Sample ids to walk in order, as typed. */
  queueText: string
  prefetch: number
}

/**
 * The labelling session: moving the draft (appStore.flags + sampleMeta) in and
 * out of the campaign's records, and which sample "Save & Next" goes to.
 *
 * Lives outside the panels so labelling works whichever of them are open.
 * Instantiated by App.vue once the URL state is in place.
 */
export const useLabellingStore = defineStore('labelling', () => {
  const appStore = useAppStore()
  const campaignStore = useCampaignStore()

  const saveError = ref('')

  // ── Navigation settings ───────────────────────────────────────────────────
  //
  // Which sample "Save & Next" goes to. By default that's the first one still
  // missing a required field, but an interpreter working through a specific
  // subset — a review round, a list from a colleague — needs to say so.

  const navField = ref('')
  /** Explicit sample order. Non-empty, it overrides {@link navField} entirely. */
  const queue = ref<string[]>([])
  const queueNote = ref('')
  /** How many upcoming samples to load ahead of time. */
  const prefetchCount = ref(DEFAULT_PREFETCH)

  function loadNav() {
    navField.value = ''
    queue.value = []
    queueNote.value = ''
    prefetchCount.value = DEFAULT_PREFETCH
    const name = campaignStore.schema?.name
    if (!name) return
    try {
      const raw = localStorage.getItem(`${NAV_KEY}:${name}`)
      if (!raw) return
      const saved = JSON.parse(raw) as { field?: string; queue?: string[]; prefetch?: number }
      navField.value = saved.field ?? ''
      prefetchCount.value = saved.prefetch ?? DEFAULT_PREFETCH
      queue.value = saved.queue ?? []
    } catch { /* unreadable settings aren't worth failing over */ }
  }

  function saveNav() {
    const name = campaignStore.schema?.name
    if (!name) return
    try {
      localStorage.setItem(`${NAV_KEY}:${name}`, JSON.stringify({ field: navField.value, queue: queue.value, prefetch: prefetchCount.value }))
    } catch { /* quota */ }
  }

  // Settings belong to a campaign, so they follow whichever one is open.
  watch(() => campaignStore.schema?.name, loadNav, { immediate: true })

  /**
   * Ids this campaign actually has, in the order given and without repeats.
   * Anything else is counted so the dialog can say how much it is dropping.
   */
  function parseQueue(text: string): { ids: string[]; unknown: number } {
    const known = campaignStore.featureById
    const seen = new Set<string>()
    const ids: string[] = []
    let unknown = 0
    for (const id of text.split(/[\s,;]+/).filter(Boolean)) {
      if (!known.has(id)) { unknown++; continue }
      if (seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    return { ids, unknown }
  }

  function navSettings(): NavSettings {
    return { field: navField.value, queueText: queue.value.join(', '), prefetch: prefetchCount.value }
  }

  function setNavSettings(settings: NavSettings) {
    navField.value = settings.field
    const prefetch = Math.round(settings.prefetch)
    prefetchCount.value = Number.isFinite(prefetch) ? Math.min(MAX_PREFETCH, Math.max(0, prefetch)) : DEFAULT_PREFETCH

    const { ids } = parseQueue(settings.queueText)
    const started = ids.length > 0 && ids[0] !== queue.value[0]
    queue.value = ids
    queueNote.value = ''
    saveNav()

    // Opening the first queued sample is the point of setting a queue; don't do
    // it when the queue was left as it was, or the user would be yanked back.
    if (started) goTo(ids[0])
  }

  // ── Moving between samples ────────────────────────────────────────────────

  function goTo(sampleId: string): boolean {
    const feat = campaignStore.featureById.get(sampleId)
    if (!feat) return false
    const [lon, lat] = feat.geometry.coordinates
    appStore.setCoordinate(lon, lat)
    return true
  }

  /** Whether a sample still counts as outstanding under the current setting. */
  function needsLabelling(sampleId: string): boolean {
    if (!navField.value) return campaignStore.labellingStatus(sampleId) === 'unlabelled'
    const value = campaignStore.sampleRecords[sampleId]?.[navField.value]
    return value == null || value === ''
  }

  /** The first `n` samples other than `skipId` that the rule still wants. */
  function byRule(skipId: string | null, n: number): string[] {
    const ids: string[] = []
    for (const id of campaignStore.featureById.keys()) {
      if (ids.length === n) break
      if (id !== skipId && needsLabelling(id)) ids.push(id)
    }
    return ids
  }

  /**
   * The samples "Save & Next" will visit after `currentId`, in order: the rest of
   * the queue when one is set, otherwise the ones the rule still wants.
   */
  function upcoming(currentId: string | null, n: number): string[] {
    if (n <= 0) return []
    if (queue.value.length) return queue.value.filter(id => id !== currentId).slice(0, n)
    return byRule(currentId, n)
  }

  /**
   * Move on after a save: down the queue when one is set, otherwise to the first
   * sample the rule still wants.
   *
   * A saved sample leaves the queue whether or not it was the one at the front —
   * labelling it is what the queue was asking for, however the user got there.
   */
  function advance(savedId: string) {
    if (queue.value.length) {
      queue.value = queue.value.filter(id => id !== savedId)
      saveNav()
      if (!queue.value.length) {
        queueNote.value = 'Queue finished.'
        return
      }
      if (goTo(queue.value[0])) return
    }

    const [next] = byRule(savedId, 1)
    if (next) goTo(next)
  }

  /** Open the first sample still to do, unless the coordinate is already on one of this campaign's. */
  function goToFirstOpen() {
    if (campaignStore.featureAt(appStore.coordinate)) return
    const [first] = byRule(null, 1)
    const feat = (first && campaignStore.featureById.get(first)) || campaignStore.features[0]
    if (!feat) return
    const [lon, lat] = feat.geometry.coordinates
    appStore.setCoordinate(lon, lat)
  }

  /**
   * Continue where the campaign was left: at `lastId` if that one is still to
   * do, otherwise with the queue, otherwise at the first sample that is.
   */
  function resume(lastId?: string) {
    // The watcher that loads these may not have run yet for a campaign just opened.
    loadNav()
    if (lastId != null && needsLabelling(lastId) && goTo(lastId)) return
    const next = queue.value[0] ?? byRule(null, 1)[0]
    if (next != null && goTo(next)) return
    if (lastId != null && goTo(lastId)) return
    const [first] = campaignStore.featureById.keys()
    if (first != null) goTo(first)
  }

  // Remember where this campaign was left, for the list of recent ones.
  watch([
    () => campaignStore.schema?.name,
    () => campaignStore.readOnly,
    () => campaignStore.currentSampleId,
    () => campaignStore.revision,
  ], ([name, readOnly, id]) => {
    if (!name || readOnly) return
    saveCampaignMeta(name, {
      openedAt: Date.now(),
      sampleId: id == null ? undefined : String(id),
      total: campaignStore.features.length,
      done: campaignStore.completedCount,
    }).catch(() => {})
  }, { immediate: true })

  // The samples after the current one, loaded ahead so "Save & Next" lands on a
  // ready chart.
  const prefetchTargets = computed(() =>
    upcoming(campaignStore.currentSampleId, prefetchCount.value).flatMap(id => {
      const feat = campaignStore.featureById.get(id)
      if (!feat) return []
      const [lon, lat] = feat.geometry.coordinates
      return [{ lon, lat }]
    }),
  )
  usePrefetchTimeSeries(prefetchTargets)

  // ── The draft ─────────────────────────────────────────────────────────────

  function draftRecord(): SampleRecord {
    const record: SampleRecord = { ...appStore.sampleMeta }
    // Copied, so later edits to the draft don't reach the saved record.
    if (Object.keys(appStore.flags).length) record.flags = { ...appStore.flags }
    return record
  }

  /** What the draft held when it was loaded or last saved. */
  let baseline: SampleRecord = {}

  function isDraftEdited(): boolean {
    return !sameRecord(draftRecord(), baseline)
  }

  /** Replace the draft with the open sample's record (or session pre-fills). */
  function reloadDraft() {
    const id = campaignStore.currentSampleId
    if (id == null) return
    const { flags, ...meta } = campaignStore.buildInitialRecord(id)
    appStore.setFlags({ ...flags })
    appStore.setSampleMeta(meta)
    baseline = draftRecord()
  }

  /**
   * Store an edited draft as it is, without checking required fields — for
   * leaving the campaign. Returns false if there are edits that can't be saved.
   */
  function saveDraft(): boolean {
    const id = campaignStore.currentSampleId
    if (id == null || !campaignStore.isActive || !isDraftEdited()) return true
    if (campaignStore.readOnly) return false
    saveRecord(id)
    return true
  }

  function saveRecord(id: string) {
    baseline = draftRecord()
    campaignStore.saveSampleRecord(id, draftRecord())
  }

  function saveAndNext() {
    const id = campaignStore.currentSampleId
    // Ids can be numbers, and 0 is a valid one.
    if (id == null) return

    if (campaignStore.readOnly) {
      saveError.value = 'Read-only: this link differs from the campaigns stored here — cannot save'
      return
    }

    const missing = campaignStore.currentFields.filter(f => {
      if (!f.required || f.type === 'display') return false
      const v = appStore.sampleMeta[f.key]
      return v == null || v === ''
    })
    if (missing.length) {
      saveError.value = `Required: ${missing.map(f => f.label).join(', ')}`
      return
    }
    saveError.value = ''

    saveRecord(id)
    advance(String(id))
  }

  // Load the draft whenever the selected sample changes. The campaign is watched
  // too, since two campaigns can use the same sample ids, and so is replacing
  // all records at once, which is what pulling or uploading the open campaign does.
  let starting = true

  /**
   * Treat the next campaign load like startup: labels that came with the link
   * stay in the form instead of being replaced by the sample's record.
   */
  function keepDraftOnLoad(keep: boolean) {
    starting = keep
  }

  watch([
    () => campaignStore.currentSampleId,
    () => campaignStore.schema?.name,
    () => campaignStore.readOnly,
    () => campaignStore.sampleRecords,
  ], ([id, name, readOnly], [prevId, prevName, prevReadOnly]) => {
    const atStartup = starting
    starting = false
    if (!atStartup && id === prevId && name === prevName && readOnly === prevReadOnly) {
      // Same sample, new records: show them unless that would lose edits.
      if (!isDraftEdited()) reloadDraft()
      return
    }
    saveError.value = ''
    queueNote.value = ''
    if (id == null) {
      // Only wipe state when actively navigating away from a known sample.
      if (prevId != null) {
        appStore.setSampleMeta({})
        appStore.setFlags({})
      }
      baseline = {}
      return
    }
    // On startup: if App.vue already set sampleMeta/flags from the URL (e.g. a
    // shared URL with in-progress meta), keep them — they represent newer state.
    if (atStartup &&
        (Object.keys(appStore.sampleMeta).length > 0 || Object.keys(appStore.flags).length > 0)) {
      // Anything beyond the saved record is an unsaved edit — except in someone
      // else's shared campaign, where the labels in the link are all there is.
      baseline = readOnly ? draftRecord() : campaignStore.buildInitialRecord(id)
      return
    }
    reloadDraft()
  }, { immediate: true })

  return {
    saveError,
    queue,
    queueNote,
    navSettings,
    setNavSettings,
    parseQueue,
    goToFirstOpen,
    resume,
    goTo,
    reloadDraft,
    keepDraftOnLoad,
    saveDraft,
    saveAndNext,
  }
})
