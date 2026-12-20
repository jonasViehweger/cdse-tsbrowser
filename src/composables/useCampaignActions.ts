import { nextTick } from 'vue'
import type { CampaignFeature, CampaignGeoJSON, CampaignParams, GithubSource } from '../types/campaign'
import { useAppStore } from '../stores/app'
import { useCampaignStore } from '../stores/campaign'
import { useGithubStore } from '../stores/github'
import { useCampaignUrlStore } from '../stores/campaignUrl'
import { moveNavSettings, useLabellingStore } from '../stores/labelling'
import { useUiStore } from '../stores/ui'
import { deleteStoredCampaign, loadCampaignMeta } from '../utils/campaignIdb'
import { stringifyCampaign } from '../utils/campaignJson'
import { downloadBlob } from '../utils/download'
import { pointsFromGeoJSON } from '../utils/samples'
import { fetchJsonFromUrl, isCampaignFile, normaliseCampaignUrl } from '../services/campaignUrl'

/**
 * What the campaign menu, its dialogs and the start page can do with campaigns.
 * All that open one keep the current draft first, and resolve to false if the
 * user chose to stay instead.
 */
export function useCampaignActions() {
  const appStore = useAppStore()
  const campaignStore = useCampaignStore()
  const githubStore = useGithubStore()
  const urlStore = useCampaignUrlStore()
  const ui = useUiStore()

  /** Keep the current draft. False if it can't be and the user doesn't want to lose it. */
  function keepDraft(): boolean {
    return ui.showHome || useLabellingStore().saveDraft() ||
      window.confirm('Your changes to this sample cannot be saved, because this campaign is read-only. Discard them?')
  }

  /** Open a campaign stored in this browser. `stay` keeps the current coordinate. */
  async function openStored(name: string, { stay = false } = {}): Promise<boolean> {
    if (!keepDraft()) return false
    await campaignStore.flush()
    const meta = await loadCampaignMeta(name)
    if (!await campaignStore.loadFromIdb(name)) throw new Error(`"${name}" is no longer stored in this browser.`)
    if (!stay) useLabellingStore().resume(meta?.sampleId)
    ui.leaveHome()
    // The local copy shows right away; this brings it up to date or warns that it isn't.
    void githubStore.checkForUpdates()
    void urlStore.checkForUpdates()
    return true
  }

  async function openFile(geojson: CampaignGeoJSON): Promise<boolean> {
    if (typeof geojson.campaign?.name !== 'string' || !geojson.campaign.name || !Array.isArray(geojson.features)) {
      throw new Error('This campaign file has no name or no samples list.')
    }
    if (!keepDraft()) return false
    await campaignStore.flush()
    const meta = await loadCampaignMeta(geojson.campaign.name)
    await campaignStore.loadGeoJSON(geojson)
    useLabellingStore().resume(meta?.sampleId)
    ui.leaveHome()
    return true
  }

  /** Throws if it can't be loaded; githubStore.error has the message then. */
  async function openGithub(src: GithubSource): Promise<boolean> {
    if (!keepDraft()) return false
    await campaignStore.flush()
    if (!await githubStore.pull(src)) return false
    const name = campaignStore.schema?.name
    const meta = name ? await loadCampaignMeta(name) : null
    useLabellingStore().resume(meta?.sampleId)
    ui.leaveHome()
    return true
  }

  /**
   * Open a campaign file from a web address, and follow that address from now on.
   * A plain GeoJSON with points there starts a new campaign instead, like a file.
   */
  async function openUrl(input: string): Promise<boolean> {
    const url = normaliseCampaignUrl(input)
    if (!url) throw new Error('Enter a web address starting with https://')
    const json = await fetchJsonFromUrl(url)
    if (!isCampaignFile(json)) {
      const { points } = pointsFromGeoJSON(json as CampaignGeoJSON)
      if (!points.length) throw new Error('There is neither a campaign nor any points at this address.')
      ui.openDialog('new', points)
      return false
    }
    if (!keepDraft()) return false
    await campaignStore.flush()
    const meta = await loadCampaignMeta(json.campaign.name)
    await urlStore.load(url, json)
    useLabellingStore().resume(meta?.sampleId)
    ui.leaveHome()
    return true
  }

  async function create(params: CampaignParams, samples: CampaignFeature[]): Promise<boolean> {
    if (!keepDraft()) return false
    await campaignStore.flush()
    await campaignStore.create(params, samples)
    useLabellingStore().resume()
    ui.leaveHome()
    return true
  }

  /** Change the open campaign's definition, and its name if that differs. */
  async function edit(params: CampaignParams): Promise<void> {
    const oldName = campaignStore.schema?.name
    if (!oldName) return
    if (params.name !== oldName) {
      // A new name reloads the form.
      useLabellingStore().saveDraft()
      await campaignStore.rename(params.name)
      moveNavSettings(oldName, params.name)
      // The file there still has the old name.
      urlStore.forget(oldName)
    }
    await campaignStore.updateSchema(params)
  }

  async function addPoints(samples: CampaignFeature[]): Promise<void> {
    const labelling = useLabellingStore()
    const wasOnSample = campaignStore.currentSampleId != null
    const name = campaignStore.schema?.name
    // What was set while looking at a point stays when the point becomes a sample.
    labelling.keepDraftOnLoad(true)
    try {
      await campaignStore.addFeatures(samples)
      await nextTick()
    } finally {
      labelling.keepDraftOnLoad(false)
    }
    if (samples.length && !wasOnSample && campaignStore.currentSampleId == null && campaignStore.schema?.name === name) {
      labelling.goTo(String(samples[0].properties.sample_id))
    }
  }

  function close() {
    if (keepDraft()) campaignStore.clear()
  }

  async function remove(): Promise<void> {
    const name = campaignStore.schema?.name
    if (!name || campaignStore.readOnly) return
    const consequence = githubStore.hasSource
      ? 'The file on GitHub stays, but labels and points you have not pushed are lost.'
      : urlStore.current
        ? 'The file at its web address stays, but the labels made here are lost unless you downloaded them.'
        : 'It is only stored here: unless you downloaded it, all its labels are lost.'
    if (!window.confirm(`Remove "${name}" from this browser?\n\n${consequence}`)) return
    await campaignStore.flush()
    campaignStore.clear()
    // Lets everything that follows the open campaign stop writing to it.
    await nextTick()
    await deleteStoredCampaign(name)
    moveNavSettings(name)
    urlStore.forget(name)
  }

  function download() {
    const geojson = campaignStore.exportGeoJSON(appStore.startDate, appStore.endDate)
    const blob = new Blob([stringifyCampaign(geojson)], { type: 'application/json' })
    downloadBlob(`${geojson.campaign.name.replace(/\s+/g, '_')}.geojson`, blob)
  }

  return { keepDraft, openStored, openFile, openGithub, openUrl, create, edit, addPoints, close, remove, download }
}
