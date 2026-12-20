import {
  listCampaignNames, loadAddedFeatures, loadCampaignFeatures, loadCampaignMeta,
  loadCampaignRecords, loadCampaignSchema, loadCampaignSource, saveCampaignMeta,
} from './campaignIdb'
import { isComplete } from './samples'

export interface CampaignSummary {
  name: string
  /** Epoch ms, or 0 if unknown. */
  openedAt: number
  total: number
  done: number
  onGithub: boolean
}

/** The campaigns stored in this browser, most recently used first. */
export async function listCampaigns(): Promise<CampaignSummary[]> {
  const campaigns = await Promise.all((await listCampaignNames()).map(summarise))
  return campaigns.sort((a, b) => b.openedAt - a.openedAt || a.name.localeCompare(b.name))
}

async function summarise(name: string): Promise<CampaignSummary> {
  const [meta, source] = await Promise.all([loadCampaignMeta(name), loadCampaignSource(name)])
  const base = { name, onGithub: source !== null, openedAt: meta?.openedAt || source?.syncedAt || 0 }
  if (meta) return { ...base, total: meta.total, done: meta.done }

  // Not opened since progress is remembered. Reading everything is slow for large
  // campaigns, so do it only once.
  const [schema, features, added, records] = await Promise.all([
    loadCampaignSchema(name), loadCampaignFeatures(name), loadAddedFeatures(name), loadCampaignRecords(name),
  ])
  const ids = [...features ?? [], ...added ?? []].map(f => f.properties.sample_id)
  const progress = { total: ids.length, done: ids.filter(id => isComplete(records?.[id], schema?.fields)).length }
  // Unless it was opened meanwhile, which knows better.
  if (!await loadCampaignMeta(name)) await saveCampaignMeta(name, { openedAt: base.openedAt, ...progress }).catch(() => {})
  return { ...base, ...progress }
}

export function timeAgo(at: number, now = Date.now()): string {
  if (!at) return ''
  const mins = Math.floor((now - at) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} h ago`
  const days = Math.floor(mins / (24 * 60))
  return days < 7 ? `${days} d ago` : new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' })
}
