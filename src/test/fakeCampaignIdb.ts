import type { CampaignMeta, GithubSource, StoredSource } from '../types/campaign'

/**
 * In-memory stand-in for utils/campaignIdb, for
 * `vi.mock('../utils/campaignIdb', () => import('../test/fakeCampaignIdb'))`.
 * Values are copied in and out, as structured clone does.
 */
export const idb = {
  schemas: new Map<string, string>(),
  features: new Map<string, string>(),
  records: new Map<string, string>(),
  sources: new Map<string, string>(),
  added: new Map<string, string>(),
  meta: new Map<string, string>(),
}

export function clearIdb() {
  Object.values(idb).forEach(store => store.clear())
}

const save = (store: Map<string, string>) => async (name: string, value: unknown) => { store.set(name, JSON.stringify(value)) }
const load = (store: Map<string, string>) => async (name: string) => JSON.parse(store.get(name) ?? 'null')

export const saveCampaignSchema = save(idb.schemas)
export const loadCampaignSchema = load(idb.schemas)
export const saveCampaignFeatures = save(idb.features)
export const loadCampaignFeatures = load(idb.features)
export const saveCampaignRecords = save(idb.records)
export const loadCampaignRecords = load(idb.records)
export const saveCampaignSource = save(idb.sources)
export const loadCampaignSource = load(idb.sources)

export const saveAddedFeatures = save(idb.added)
export const loadAddedFeatures = load(idb.added)
export const loadCampaignMeta = load(idb.meta)
export const saveCampaignMeta = async (name: string, meta: CampaignMeta) =>
  save(idb.meta)(name, { ...await load(idb.meta)(name), ...JSON.parse(JSON.stringify(meta)) })
export const listCampaignNames = async () => [...idb.schemas.keys()]

export async function deleteStoredCampaign(name: string) {
  Object.values(idb).forEach(store => store.delete(name))
}

export async function renameStoredCampaign(from: string, to: string) {
  for (const store of Object.values(idb)) {
    const raw = store.get(from)
    if (raw === undefined) continue
    store.set(to, store === idb.schemas ? JSON.stringify({ ...JSON.parse(raw), name: to }) : raw)
    store.delete(from)
  }
}

export async function findCampaignBySource(src: GithubSource): Promise<string | null> {
  for (const [name, raw] of idb.sources) {
    const s = JSON.parse(raw) as StoredSource
    if (s.owner === src.owner && s.repo === src.repo && s.path === src.path && s.ref === src.ref) return name
  }
  return null
}
