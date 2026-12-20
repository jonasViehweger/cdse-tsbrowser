import { toRaw } from 'vue'
import type { CampaignFeature, CampaignMeta, CampaignParams, GithubSource, SampleRecord, StoredSource } from '../types/campaign'

const DB_NAME = 'cdse-tsbrowser'
const DB_VERSION = 5  // bumped to add campaign-added and campaign-meta stores

/** One object store per kind of campaign data, each keyed by campaign name. */
const STORES = ['campaign-features', 'campaign-records', 'campaign-schemas', 'campaign-sources', 'campaign-added', 'campaign-meta'] as const
type StoreName = typeof STORES[number]

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
      }
    }
    req.onsuccess = () => {
      const db = req.result
      // Another tab upgrading the schema needs this connection gone.
      db.onversionchange = () => { db.close(); dbPromise = null }
      resolve(db)
    }
    req.onerror = () => { dbPromise = null; reject(req.error) }
  })
  return dbPromise
}

async function idbGet<T>(store: StoreName, key: string): Promise<T | null> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key)
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null)
    req.onerror = () => reject(req.error)
  })
}

async function idbPut(store: StoreName, key: string, value: unknown): Promise<void> {
  // Structured clone throws on Vue proxies, including nested ones that toRaw
  // alone wouldn't reach; a JSON round-trip leaves plain data.
  const plain = JSON.parse(JSON.stringify(toRaw(value)))
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).put(plain, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbKeys(store: StoreName): Promise<string[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAllKeys()
    req.onsuccess = () => resolve(req.result as string[])
    req.onerror = () => reject(req.error)
  })
}

/** Run `work` on every store in one transaction, so it happens entirely or not at all. */
async function idbAll(work: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...STORES], 'readwrite')
    for (const name of STORES) work(tx.objectStore(name))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

// ── Whole campaigns ──────────────────────────────────────────────────────────

export const deleteStoredCampaign = (name: string) => idbAll(store => { store.delete(name) })

export const renameStoredCampaign = (from: string, to: string) => idbAll(store => {
  const req = store.get(from)
  req.onsuccess = () => {
    if (req.result === undefined) return
    store.put(store.name === 'campaign-schemas' ? { ...req.result, name: to } : req.result, to)
    store.delete(from)
  }
})

// ── Schemas ──────────────────────────────────────────────────────────────────

export const saveCampaignSchema = (name: string, params: CampaignParams) => idbPut('campaign-schemas', name, params)
export const loadCampaignSchema = (name: string) => idbGet<CampaignParams>('campaign-schemas', name)
export const listCampaignNames = () => idbKeys('campaign-schemas')

// ── Sources (where a campaign came from) ─────────────────────────────────────

export const saveCampaignSource = (name: string, source: StoredSource) => idbPut('campaign-sources', name, source)
export const loadCampaignSource = (name: string) => idbGet<StoredSource>('campaign-sources', name)

/** The campaign last synced with this file, or null. The most recent one if it was renamed. */
export async function findCampaignBySource(src: GithubSource): Promise<string | null> {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  let found: { name: string; syncedAt: number } | null = null
  for (const name of await idbKeys('campaign-sources')) {
    const stored = await loadCampaignSource(name)
    if (!stored || !same(stored.owner, src.owner) || !same(stored.repo, src.repo)) continue
    if (stored.path !== src.path || stored.ref !== src.ref) continue
    const syncedAt = stored.syncedAt ?? 0
    if (!found || syncedAt > found.syncedAt) found = { name, syncedAt }
  }
  return found?.name ?? null
}

// ── Meta (for the list of recent campaigns) ──────────────────────────────────

export const loadCampaignMeta = (name: string) => idbGet<CampaignMeta>('campaign-meta', name)

/** Update what is known about a campaign. Values left undefined stay as they are. */
export async function saveCampaignMeta(name: string, meta: CampaignMeta): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('campaign-meta', 'readwrite')
    const store = tx.objectStore('campaign-meta')
    const req = store.get(name)
    req.onsuccess = () => store.put({ ...req.result, ...JSON.parse(JSON.stringify(meta)) }, name)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

// ── Features ────────────────────────────────────────────────────────────────

export const saveCampaignFeatures = (name: string, features: CampaignFeature[]) => idbPut('campaign-features', name, features)
export const loadCampaignFeatures = (name: string) => idbGet<CampaignFeature[]>('campaign-features', name)

/** Points added here that aren't in the campaign's file yet; not part of the features above. */
export const saveAddedFeatures = (name: string, features: CampaignFeature[]) => idbPut('campaign-added', name, features)
export const loadAddedFeatures = (name: string) => idbGet<CampaignFeature[]>('campaign-added', name)

// ── Records (labelling results) ──────────────────────────────────────────────

export const saveCampaignRecords = (name: string, records: Record<string, SampleRecord>) => idbPut('campaign-records', name, records)
export const loadCampaignRecords = (name: string) => idbGet<Record<string, SampleRecord>>('campaign-records', name)
