import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { CampaignParams, CampaignField, CampaignFeature, CampaignGeoJSON, SampleRecord } from '../types/campaign'
import type { Flags } from '../types/state'
import { saveCampaignFeatures, loadCampaignFeatures, saveCampaignRecords, loadCampaignRecords, saveCampaignSchema, loadCampaignSchema } from '../utils/campaignIdb'
import { deepEqual } from '../utils/url'
import { sameCoordinate } from '../utils/coordinate'
import { useAppStore } from './app'

/**
 * Labelling records embedded in a campaign file's features.
 *
 * Records are written to IDB through a JSON round-trip, which drops `undefined`
 * values — so anything built here that can't survive that would read as a local
 * divergence on the next load and show a campaign as having unpushed changes it
 * doesn't have. Keys are therefore only set when they carry something.
 */
export function recordsFromFeatures(features: CampaignFeature[]): Record<string, SampleRecord> {
  const records: Record<string, SampleRecord> = {}

  for (const feat of features) {
    const { sample_id, flags, ...rest } = feat.properties

    const record: SampleRecord = {}
    // Flags alone are a labelled sample: a campaign can have no metadata fields.
    if (flags && Object.keys(flags).length > 0) record.flags = flags
    for (const [key, value] of Object.entries(rest)) {
      if (value != null) record[key] = value
    }

    if (Object.keys(record).length > 0) records[sample_id] = record
  }

  return records
}

/** Whether two records hold the same labels. An emptied field counts as one never filled in. */
export function sameRecord(a: SampleRecord, b: SampleRecord): boolean {
  const filled = (r: SampleRecord) => Object.fromEntries(Object.entries(r).filter(([key, v]) =>
    v != null && v !== '' && !(key === 'flags' && Object.keys(v).length === 0)
  ))
  return deepEqual(filled(a), filled(b))
}

/**
 * Combine the records in a newly loaded file with the local ones.
 *
 * `base` is what the file held when it was last loaded. A local record that
 * still equals it was never edited here, so the file's version wins; otherwise
 * a correction made by someone else would be hidden, and undone by the next push.
 */
export function mergeRecords(
  file: Record<string, SampleRecord>,
  local: Record<string, SampleRecord>,
  base: Record<string, SampleRecord>,
): Record<string, SampleRecord> {
  const merged = { ...file }
  for (const [id, record] of Object.entries(local)) {
    if (!sameRecord(record, base[id] ?? {})) merged[id] = record
  }
  return merged
}

/** The parts of a campaign that define it, without undefined values. */
function definition({ name, flagLabels, fields, startDate, endDate }: CampaignParams): CampaignParams {
  return JSON.parse(JSON.stringify({ name, flagLabels, fields, startDate, endDate }))
}

export function sameDefinition(a: CampaignParams, b: CampaignParams): boolean {
  return deepEqual(definition(a), definition(b))
}

export const useCampaignStore = defineStore('campaign', () => {
  /** The active campaign schema. null = no campaign active. */
  const schema = ref<CampaignParams | null>(null)

  /** All sample points for the active campaign. */
  const features = ref<CampaignFeature[]>([])

  /** Per-sample labelling records, keyed by sample_id. Persisted in IndexedDB. */
  const sampleRecords = ref<Record<string, SampleRecord>>({})

  /** session_persistent field values — pre-fill next sample automatically. */
  const sessionValues = ref<Record<string, unknown>>({})

  /**
   * Bumped on every change to labelled data. Sync layers (see stores/github.ts)
   * remember the revision they last wrote out to tell "dirty" from "in sync"
   * without diffing the whole record set.
   */
  const revision = ref(0)

  /**
   * True when the campaign was opened from a link that carries its definition,
   * and that isn't the same as a campaign stored here. Only what the link holds
   * is shown, and nothing can be saved.
   */
  const readOnly = ref(false)

  const appStore = useAppStore()

  const isActive = computed(() => schema.value !== null)

  const currentFields = computed<CampaignField[]>(() => schema.value?.fields ?? [])

  /** Features by sample_id. Ids are numbers in some campaigns, so keys are strings. */
  const featureById = computed(() => new Map(features.value.map(f => [String(f.properties.sample_id), f])))

  /** The feature at a [lon, lat] coordinate, if any. */
  function featureAt(coordinate: readonly [number, number]): CampaignFeature | undefined {
    return features.value.find(f => sameCoordinate(f.geometry.coordinates, coordinate))
  }

  /**
   * The sample_id of the feature at the current coordinate.
   * Falls back to appStore.urlSampleId only for shared URLs where the recipient
   * doesn't have the campaign in their IDB (read-only, no features).
   * Anywhere else a point without a feature is no sample, and treating it as
   * the one from the URL would save its labels there.
   */
  const currentSampleId = computed<string | null>(() =>
    featureAt(appStore.coordinate)?.properties.sample_id
      ?? (readOnly.value ? appStore.urlSampleId : null)
  )

  /** Labelling status for each sample_id: 'unlabelled' | 'complete' */
  function labellingStatus(sampleId: string): 'unlabelled' | 'complete' {
    const record = sampleRecords.value[sampleId]
    if (!record) return 'unlabelled'
    const fields = schema.value?.fields ?? []
    const required = fields.filter(f => f.required && f.type !== 'display')
    if (required.length === 0) return 'complete'
    return required.every(f => record[f.key] != null && record[f.key] !== '') ? 'complete' : 'unlabelled'
  }

  /**
   * Load schema + features + records from IDB by campaign name.
   * Returns true if IDB had data for this campaign, false otherwise.
   */
  async function loadFromIdb(name: string): Promise<boolean> {
    const [storedSchema, storedFeatures, storedRecords] = await Promise.all([
      loadCampaignSchema(name),
      loadCampaignFeatures(name),
      loadCampaignRecords(name),
    ])

    if (!storedSchema && !storedFeatures) {
      return false
    }

    schema.value = storedSchema
    if (storedSchema?.startDate && storedSchema.endDate) {
      appStore.setDateRange(storedSchema.startDate, storedSchema.endDate)
    }
    features.value = storedFeatures ?? []
    sampleRecords.value = storedRecords ?? {}
    readOnly.value = false
    sessionValues.value = {}
    revision.value++
    return true
  }

  /**
   * Show a campaign from the definition in a link, without storing anything.
   * Nothing can be saved (readOnly).
   */
  function loadShared(linkSchema: CampaignParams): void {
    schema.value = linkSchema
    features.value = []
    sampleRecords.value = {}
    sessionValues.value = {}
    readOnly.value = true
  }

  /**
   * Open a campaign from a link that carries its definition: the stored one if
   * it is the same, otherwise just what the link holds. The two are never mixed.
   * Links don't carry the campaign's dates, so those don't count.
   */
  async function openFromLink(linkSchema: CampaignParams): Promise<void> {
    const withoutDates = (s: CampaignParams) => ({ ...s, startDate: undefined, endDate: undefined })
    const stored = await loadCampaignSchema(linkSchema.name).catch(() => null)
    if (stored && sameDefinition(withoutDates(stored), withoutDates(linkSchema))) {
      if (await loadFromIdb(linkSchema.name).catch(() => false)) return
    }
    loadShared(linkSchema)
  }

  /**
   * Load a full campaign GeoJSON.
   *
   * `prefer` decides about labels edited here since the file was last loaded:
   * 'local' (the default) keeps them, 'remote' discards them in favour of the
   * file — which is what an explicit "pull and overwrite" asks for.
   *
   * `keepSchema` replaces the file's definition, for local edits to it that
   * aren't in the file yet.
   *
   * Returns the revision that corresponds to the file's contents alone. A later
   * `revision` means there are local changes the file doesn't have yet, i.e. the
   * campaign is already dirty relative to its source.
   */
  async function loadGeoJSON(
    geojson: CampaignGeoJSON,
    opts: { prefer?: 'local' | 'remote'; keepSchema?: CampaignParams } = {},
  ): Promise<{ fileRevision: number }> {
    const next = opts.keepSchema ?? definition(geojson.campaign)
    const name = next.name
    const previous = schema.value
    /** Loading a newer version of what is already open. */
    const reopening = previous?.name === name && !readOnly.value
    const fromFile = recordsFromFeatures(geojson.features)

    // The local side of the merge. What is open is at least as recent as IDB.
    // Requested before the new features are written below, so it's the old ones.
    const openRecords = reopening ? mergeRecords(fromFile, sampleRecords.value, recordsFromFeatures(features.value)) : null
    const stored = reopening || opts.prefer === 'remote'
      ? null
      : Promise.all([loadCampaignRecords(name), loadCampaignFeatures(name)]).catch(() => null)

    // An unchanged definition keeps its object, so forms editing it aren't reset.
    if (!reopening || !sameDefinition(previous, next)) schema.value = next
    if (!reopening) sessionValues.value = {}
    const datesChanged = !reopening || previous.startDate !== next.startDate || previous.endDate !== next.endDate
    if (datesChanged && next.startDate && next.endDate) {
      appStore.setDateRange(next.startDate, next.endDate)
    }
    readOnly.value = false
    features.value = geojson.features
    revision.value++
    const fileRevision = revision.value
    saveCampaignSchema(name, next).catch(() => {})
    // Persist features separately (large, written once)
    saveCampaignFeatures(name, geojson.features).catch(() => {})

    // Set synchronously first so callers that don't await still see the file's
    // contents immediately; the IDB merge below only refines it.
    let records = opts.prefer !== 'remote' && openRecords ? openRecords : fromFile
    sampleRecords.value = records

    const local = await stored
    if (local) {
      const [storedRecords, storedFeatures] = local
      records = mergeRecords(fromFile, storedRecords ?? {}, recordsFromFeatures(storedFeatures ?? []))
    }
    // Unless another campaign was opened while IDB was reading.
    if (schema.value?.name === name) {
      if (local) sampleRecords.value = records
      if (opts.keepSchema || !deepEqual(records, fromFile)) revision.value++
    }
    await saveCampaignRecords(name, records).catch(() => {})

    return { fileRevision }
  }

  /** Note that the campaign's file now holds `pushed`: later loads compare against it. */
  function markPushed({ campaign: { name }, features: pushed }: CampaignGeoJSON) {
    if (schema.value?.name === name) features.value = pushed
    saveCampaignFeatures(name, pushed).catch(() => {})
  }

  function loadMinimalGeoJSON(geojson: { type: string; features: Array<{ type: string; geometry: CampaignFeature['geometry']; properties: { sample_id: string } }> }) {
    const mapped: CampaignFeature[] = geojson.features.map(f => ({
      type: 'Feature',
      geometry: f.geometry,
      properties: { sample_id: f.properties.sample_id },
    }))
    readOnly.value = false
    features.value = mapped
    revision.value++
    if (schema.value?.name) {
      saveCampaignFeatures(schema.value.name, mapped).catch(() => {})
    }
  }

  function saveSampleRecord(sampleId: string, record: SampleRecord) {
    sampleRecords.value[sampleId] = record
    revision.value++
    // Update session_persistent fields
    const fields = schema.value?.fields ?? []
    for (const field of fields) {
      if (field.session_persistent && record[field.key] !== undefined) {
        sessionValues.value[field.key] = record[field.key]
      }
    }
    if (schema.value?.name) {
      saveCampaignRecords(schema.value.name, sampleRecords.value).catch(() => {})
    }
  }

  function getSampleRecord(sampleId: string): SampleRecord {
    return sampleRecords.value[sampleId] ?? {}
  }

  /** Build initial record for a new sample, pre-filling session_persistent fields. */
  function buildInitialRecord(sampleId: string): SampleRecord {
    const existing = sampleRecords.value[sampleId]
    if (existing && Object.keys(existing).length > 0) return existing
    const record: SampleRecord = {}
    const fields = schema.value?.fields ?? []
    for (const field of fields) {
      if (field.session_persistent && sessionValues.value[field.key] !== undefined) {
        record[field.key] = sessionValues.value[field.key]
      }
    }
    return record
  }

  /**
   * Flags in date order, as the generating script writes them.
   *
   * The editor adds them in whatever order they were clicked, and ISO dates
   * sort lexically, so this is the same ordering `dict(sorted(flags.items()))`
   * produces on the Python side.
   */
  function sortFlags(flags: Flags): Flags {
    return Object.fromEntries(
      Object.entries(flags).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    )
  }

  /**
   * The campaign with all labels. The dates are those of the campaign, not the
   * range being viewed (which a link can change); the latter only fill in for
   * a campaign without any.
   */
  function exportGeoJSON(viewedStart: string, viewedEnd: string): CampaignGeoJSON {
    const camp = schema.value!
    const exportedFeatures: CampaignFeature[] = features.value.map(feat => {
      const record = sampleRecords.value[feat.properties.sample_id] ?? {}
      // Spreading the file's properties first keeps their original order:
      // overwriting a key leaves it where it was, so only genuinely new keys
      // land at the end. Campaign files are diffed in git — reordering the
      // properties of every sample would drown the labels that changed.
      const properties = { ...feat.properties, ...record }
      if (properties.flags) properties.flags = sortFlags(properties.flags)
      return {
        type: 'Feature',
        geometry: feat.geometry,
        properties,
      }
    })
    return {
      type: 'FeatureCollection',
      campaign: {
        name: camp.name,
        startDate: camp.startDate ?? viewedStart,
        endDate: camp.endDate ?? viewedEnd,
        flagLabels: camp.flagLabels,
        fields: camp.fields,
      },
      features: exportedFeatures,
    }
  }

  /** Activate a new campaign schema (e.g. from the admin panel). Saves to IDB.
   *  Features and records are preserved when only schema properties change, not the name. */
  function setSchema(params: CampaignParams) {
    const nameChanged = schema.value?.name !== params.name
    schema.value = params
    revision.value++
    if (nameChanged) {
      features.value = []
      sampleRecords.value = {}
      sessionValues.value = {}
      saveCampaignRecords(params.name, {}).catch(() => {})
    }
    if (params.startDate && params.endDate) {
      appStore.setDateRange(params.startDate, params.endDate)
    }
    saveCampaignSchema(params.name, params).catch(() => {})
  }

  function clear() {
    schema.value = null
    features.value = []
    sampleRecords.value = {}
    sessionValues.value = {}
    readOnly.value = false
    revision.value++
  }

  return {
    schema,
    features,
    sampleRecords,
    revision,
    readOnly,
    isActive,
    currentFields,
    currentSampleId,
    featureById,
    featureAt,
    labellingStatus,
    loadFromIdb,
    loadShared,
    openFromLink,
    setSchema,
    loadGeoJSON,
    markPushed,
    loadMinimalGeoJSON,
    saveSampleRecord,
    getSampleRecord,
    buildInitialRecord,
    exportGeoJSON,
    clear,
  }
})
