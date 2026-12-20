import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia, disposePinia, type Pinia } from 'pinia'
import type { CampaignFeature, CampaignGeoJSON, CampaignParams } from '../types/campaign'
import { fetchCampaignFromUrl, CampaignUrlError } from '../services/campaignUrl'
import { clearIdb } from '../test/fakeCampaignIdb'
import { useCampaignStore } from './campaign'
import { useCampaignUrlStore } from './campaignUrl'

vi.mock('../utils/campaignIdb', () => import('../test/fakeCampaignIdb'))
vi.mock('../composables/useTimeSeries', () => ({ usePrefetchTimeSeries: vi.fn() }))
vi.mock('../services/campaignUrl', async importOriginal => ({
  ...await importOriginal<typeof import('../services/campaignUrl')>(),
  fetchCampaignFromUrl: vi.fn(),
}))

const URL_A = 'https://example.org/a.geojson'
const OFFLINE = new CampaignUrlError('Could not load it.', 'network')
const field = (key: string) => ({ key, label: key, type: 'text' as const })
const DATES = { startDate: '2020-01-01', endDate: '2021-01-01' }

function file(ids: number[], campaign: Partial<CampaignParams> = {}): CampaignGeoJSON {
  return {
    type: 'FeatureCollection',
    campaign: { name: 'A', flagLabels: {}, fields: [field('kind')], ...DATES, ...campaign },
    features: ids.map((id): CampaignFeature => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [id, id] },
      properties: { sample_id: String(id) },
    })),
  }
}

const served = (geojson: CampaignGeoJSON) => vi.mocked(fetchCampaignFromUrl).mockResolvedValue(geojson)
const unreachable = () => vi.mocked(fetchCampaignFromUrl).mockRejectedValue(OFFLINE)

let pinia: Pinia
/** Fresh stores, as after a reload; IndexedDB and localStorage stay. */
function newPage() {
  if (pinia) disposePinia(pinia)
  pinia = createPinia()
  setActivePinia(pinia)
  return { campaign: useCampaignStore(), urls: useCampaignUrlStore() }
}

const settle = () => new Promise(resolve => setTimeout(resolve))

let storage: Map<string, string>
beforeEach(() => {
  clearIdb()
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v) },
    removeItem: (k: string) => { storage.delete(k) },
  })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
})
afterEach(() => vi.unstubAllGlobals())

describe('opening a url link', () => {
  it('loads the file and follows its address', async () => {
    served(file([1, 2]))
    const { campaign, urls } = newPage()
    await urls.openLink(URL_A)
    expect(campaign.features).toHaveLength(2)
    expect(urls.current).toBe(URL_A)
    expect(urls.loadFailure).toBeNull()
    expect(newPage().urls.entries.A.url).toBe(URL_A)
  })

  it('falls back to the local copy, and says so', async () => {
    served(file([1]))
    await newPage().urls.openLink(URL_A)
    await settle()

    unreachable()
    const { campaign, urls } = newPage()
    await urls.openLink(URL_A)
    expect(campaign.schema?.name).toBe('A')
    expect(campaign.features).toHaveLength(1)
    expect(urls.loadFailure).toMatchObject({ campaign: 'A', hasCopy: true, url: URL_A })
  })

  it('without a local copy, keeps the address so it can be retried', async () => {
    unreachable()
    const { campaign, urls } = newPage()
    await urls.openLink(URL_A)
    expect(campaign.schema).toBeNull()
    expect(urls.loadFailure).toMatchObject({ campaign: null, hasCopy: false, url: URL_A })

    served(file([1]))
    await urls.retry()
    expect(campaign.schema?.name).toBe('A')
    expect(urls.loadFailure).toBeNull()
  })
})

describe('updates from the address', () => {
  it('bring in new samples and keep the labels made here', async () => {
    served(file([1]))
    const first = newPage()
    await first.urls.openLink(URL_A)
    first.campaign.saveSampleRecord('1', { kind: 'forest' })
    await settle()

    served(file([1, 2]))
    const { campaign, urls } = newPage()
    await campaign.loadFromIdb('A')
    await urls.checkForUpdates()
    expect(campaign.features).toHaveLength(2)
    expect(campaign.getSampleRecord('1')).toEqual({ kind: 'forest' })
  })

  it('keep a form edited here, but take one changed at the address', async () => {
    served(file([1]))
    const first = newPage()
    await first.urls.openLink(URL_A)
    await first.campaign.updateSchema({ ...first.campaign.schema!, fields: [field('kind'), field('note')] })
    await settle()

    const { campaign, urls } = newPage()
    await campaign.loadFromIdb('A')
    await urls.checkForUpdates()
    expect(campaign.schema?.fields?.map(f => f.key)).toEqual(['kind', 'note'])
  })

  it('take a form changed at the address when it was not edited here', async () => {
    served(file([1]))
    await newPage().urls.openLink(URL_A)
    await settle()

    served(file([1], { fields: [field('other')] }))
    const { campaign, urls } = newPage()
    await campaign.loadFromIdb('A')
    await urls.checkForUpdates()
    expect(campaign.schema?.fields?.map(f => f.key)).toEqual(['other'])
  })

  it('warn when the address now holds another campaign', async () => {
    served(file([1]))
    await newPage().urls.openLink(URL_A)
    await settle()

    served(file([1], { name: 'B' }))
    const { campaign, urls } = newPage()
    await campaign.loadFromIdb('A')
    await urls.checkForUpdates()
    expect(campaign.schema?.name).toBe('A')
    expect(urls.loadFailure?.message).toMatch(/"B"/)
  })

  it('stop once the campaign is forgotten', async () => {
    served(file([1]))
    const { urls } = newPage()
    await urls.openLink(URL_A)
    urls.forget('A')
    expect(urls.current).toBeNull()
    expect(newPage().urls.entries).toEqual({})
  })
})
