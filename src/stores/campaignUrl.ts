import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { CampaignGeoJSON, CampaignParams } from '../types/campaign'
import { CampaignUrlError, fetchCampaignFromUrl } from '../services/campaignUrl'
import { loadCampaignSchema } from '../utils/campaignIdb'
import { errorMessage } from '../utils/error'
import { useCampaignStore, sameDefinition } from './campaign'
import { useGithubStore } from './github'
import { useLabellingStore } from './labelling'

/** Where a campaign was opened from, by campaign name. */
interface UrlEntry {
  url: string
  /** The file's definition when it was last loaded, to tell local edits from remote ones. */
  schema?: CampaignParams
  /** Epoch ms of the last successful load. */
  loadedAt?: number
}

/** Why what is open may not be what's at its address. */
export interface UrlFailure {
  /** Campaign this is about, or null when nothing could be opened. */
  campaign: string | null
  url: string
  message: string
  /** Whether the local copy is shown instead. */
  hasCopy: boolean
  loadedAt: number | null
}

const STORAGE_KEY = 'campaign-urls'

function readEntries(): Record<string, UrlEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : null
    return parsed && typeof parsed === 'object' ? parsed as Record<string, UrlEntry> : {}
  } catch {
    return {}
  }
}

/**
 * Campaigns opened from a web address (services/campaignUrl.ts). The address is
 * remembered per campaign, so reopening it brings it up to date and links to it
 * point to the file instead of carrying its definition. Labels stay local: like
 * an opened file, the address is only ever read.
 *
 * A campaign that is also synced with GitHub follows GitHub instead.
 */
export const useCampaignUrlStore = defineStore('campaignUrl', () => {
  const campaignStore = useCampaignStore()
  const githubStore = useGithubStore()

  const entries = ref<Record<string, UrlEntry>>(readEntries())
  const failure = ref<UrlFailure | null>(null)
  const loading = ref(false)

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.value)) } catch { /* quota */ }
  }

  function remember(name: string, url: string, schema: CampaignParams) {
    entries.value = { ...entries.value, [name]: { url, schema, loadedAt: Date.now() } }
    persist()
  }

  /** Stop following an address, e.g. once the campaign is removed or renamed. */
  function forget(name: string) {
    if (!(name in entries.value)) return
    const { [name]: _, ...rest } = entries.value
    entries.value = rest
    persist()
  }

  /** The address the open campaign follows; null if none, or if GitHub's file is followed. */
  const current = computed(() => {
    const name = campaignStore.schema?.name
    if (!name || campaignStore.readOnly || githubStore.hasSource) return null
    return entries.value[name]?.url ?? null
  })

  /** Set until the open campaign has been loaded from its address successfully. */
  const loadFailure = computed(() =>
    failure.value?.campaign === (campaignStore.schema?.name ?? null) ? failure.value : null
  )

  /** The definition edited here since the last load, which a load shouldn't undo. */
  async function editedSchema(file: CampaignParams): Promise<CampaignParams | undefined> {
    const seen = entries.value[file.name]?.schema
    if (!seen) return undefined
    const isOpen = campaignStore.schema?.name === file.name && !campaignStore.readOnly
    const local = isOpen ? campaignStore.schema : await loadCampaignSchema(file.name).catch(() => null)
    return local && !sameDefinition(local, seen) && !sameDefinition(local, file) ? local : undefined
  }

  /** Load a fetched campaign file (labels made here stay) and follow its address from now on. */
  async function load(url: string, geojson: CampaignGeoJSON): Promise<void> {
    const keepSchema = await editedSchema(geojson.campaign)
    await campaignStore.loadGeoJSON(geojson, { keepSchema })
    remember(geojson.campaign.name, url, geojson.campaign)
    failure.value = null
  }

  /** Open the campaign a `url` link points to, or the local copy if it can't be loaded. */
  async function openLink(url: string): Promise<void> {
    loading.value = true
    try {
      await load(url, await fetchCampaignFromUrl(url))
    } catch (e) {
      const name = Object.entries(entries.value).find(([, entry]) => entry.url === url)?.[0] ?? null
      const hasCopy = !!name && await campaignStore.loadFromIdb(name).catch(() => false)
      failure.value = {
        campaign: hasCopy ? name : null,
        url,
        message: errorMessage(e),
        hasCopy,
        loadedAt: hasCopy ? entries.value[name!]?.loadedAt ?? null : null,
      }
    } finally {
      loading.value = false
    }
  }

  /** Bring the campaign just opened from local storage up to date, if it came from an address. */
  async function checkForUpdates(): Promise<void> {
    const name = campaignStore.schema?.name
    const entry = name ? entries.value[name] : undefined
    if (!name || !entry || campaignStore.readOnly) return
    if (githubStore.sourceCampaign !== name) await githubStore.restoreSource(name)
    if (githubStore.hasSource || campaignStore.schema?.name !== name) return
    loading.value = true
    try {
      const geojson = await fetchCampaignFromUrl(entry.url)
      if (campaignStore.schema?.name !== name) return
      if (geojson.campaign.name !== name) {
        throw new CampaignUrlError(`${entry.url} now holds the campaign "${geojson.campaign.name}" instead.`, 'format')
      }
      await load(entry.url, geojson)
    } catch (e) {
      if (campaignStore.schema?.name === name) {
        failure.value = { campaign: name, url: entry.url, message: errorMessage(e), hasCopy: true, loadedAt: entry.loadedAt ?? null }
      }
    } finally {
      loading.value = false
    }
  }

  /** Try again after a {@link loadFailure}. */
  async function retry(): Promise<void> {
    const failed = loadFailure.value
    if (!failed) return
    if (failed.hasCopy) return checkForUpdates()
    await openLink(failed.url)
    if (!failure.value && campaignStore.schema) useLabellingStore().goToFirstOpen()
  }

  return { entries, current, loadFailure, loading, load, forget, openLink, checkForUpdates, retry }
})
