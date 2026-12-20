import { describe, it, expect, vi, afterEach } from 'vitest'
import { normaliseCampaignUrl, fetchCampaignFromUrl, fetchJsonFromUrl, isCampaignFile } from './campaignUrl'

afterEach(() => vi.unstubAllGlobals())

const CAMPAIGN = { type: 'FeatureCollection', campaign: { name: 'A', flagLabels: {}, fields: [] }, features: [] }

describe('normaliseCampaignUrl', () => {
  it('turns a github.com file page into its raw file', () => {
    expect(normaliseCampaignUrl('https://github.com/acme/data/blob/feature/x/sub/c.geojson'))
      .toBe('https://raw.githubusercontent.com/acme/data/feature/x/sub/c.geojson')
    expect(normaliseCampaignUrl(' https://github.com/acme/data/raw/main/c.geojson '))
      .toBe('https://raw.githubusercontent.com/acme/data/main/c.geojson')
  })

  it('keeps other web addresses as they are', () => {
    expect(normaliseCampaignUrl('https://zenodo.org/records/1/files/c.geojson?download=1'))
      .toBe('https://zenodo.org/records/1/files/c.geojson?download=1')
    expect(normaliseCampaignUrl('https://github.com/acme/data')).toBe('https://github.com/acme/data')
  })

  it('refuses what is not a web address', () => {
    expect(normaliseCampaignUrl('campaign.geojson')).toBeNull()
    expect(normaliseCampaignUrl('javascript:alert(1)')).toBeNull()
    expect(normaliseCampaignUrl('file:///home/c.geojson')).toBeNull()
  })
})

describe('fetching', () => {
  it('returns a campaign file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(CAMPAIGN))))
    await expect(fetchCampaignFromUrl('https://x.org/c.geojson')).resolves.toEqual(CAMPAIGN)
  })

  it('explains a blocked or failed request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(fetchJsonFromUrl('https://x.org/c.geojson')).rejects.toMatchObject({ kind: 'network', message: expect.stringContaining('CORS') })
  })

  it('reports missing files and other HTTP errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })))
    await expect(fetchJsonFromUrl('https://x.org/c.geojson')).rejects.toMatchObject({ kind: 'http', message: expect.stringContaining('Nothing found') })
  })

  it('refuses what is not JSON, or not a campaign', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>')))
    await expect(fetchJsonFromUrl('https://x.org/c')).rejects.toMatchObject({ kind: 'format' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }))))
    await expect(fetchCampaignFromUrl('https://x.org/c')).rejects.toMatchObject({ kind: 'format' })
  })

  it('tells campaign files from plain GeoJSON', () => {
    expect(isCampaignFile(CAMPAIGN)).toBe(true)
    expect(isCampaignFile({ ...CAMPAIGN, campaign: { name: '' } })).toBe(false)
    expect(isCampaignFile({ type: 'FeatureCollection', features: [] })).toBe(false)
    expect(isCampaignFile(null)).toBe(false)
  })
})
