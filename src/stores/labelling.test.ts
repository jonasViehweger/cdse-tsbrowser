import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia, disposePinia, type Pinia } from 'pinia'
import type { CampaignFeature, CampaignParams, SampleRecord } from '../types/campaign'
import { useAppStore } from './app'
import { useCampaignStore } from './campaign'
import { useLabellingStore } from './labelling'
import { useGithubStore } from './github'
import { fetchCampaignFile } from '../services/githubApi'

/** Stands in for IndexedDB; values are copied in and out, as structured clone does. */
const idb = vi.hoisted(() => {
  const stores: Record<string, Map<string, string>> = { schemas: new Map(), features: new Map(), records: new Map() }
  return {
    stores,
    save: (store: string) => async (name: string, value: unknown) => { stores[store].set(name, JSON.stringify(value)) },
    load: (store: string) => async (name: string) => JSON.parse(stores[store].get(name) ?? 'null'),
  }
})

vi.mock('../utils/campaignIdb', () => ({
  saveCampaignSchema: idb.save('schemas'),
  loadCampaignSchema: idb.load('schemas'),
  saveCampaignFeatures: idb.save('features'),
  loadCampaignFeatures: idb.load('features'),
  saveCampaignRecords: idb.save('records'),
  loadCampaignRecords: idb.load('records'),
  saveCampaignSource: async () => {},
  loadCampaignSource: async () => null,
}))
vi.mock('../services/githubApi', async importOriginal => ({
  ...await importOriginal<typeof import('../services/githubApi')>(),
  fetchCampaignFile: vi.fn(),
}))
vi.mock('../composables/useTimeSeries', () => ({ usePrefetchTimeSeries: vi.fn() }))

type Id = string | number
type Point = [number, number]

const OFF_SAMPLE: Point = [50, 50]
const P1: Point = [1, 1]
const P2: Point = [2, 2]
const P3: Point = [3, 3]

function feature(id: Id, coordinates: Point): CampaignFeature {
  // Some campaigns use numeric ids, which the type doesn't admit.
  return { type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { sample_id: id as string } }
}

function schema(name: string): CampaignParams {
  return {
    name,
    flagLabels: { '1': 'Disturbance' },
    fields: [{ key: 'confidence', label: 'Confidence', type: 'text', required: true }],
  }
}

function storeCampaign(name: string, samples: [Id, Point][] | null, records: Record<string, SampleRecord> = {}) {
  idb.stores.schemas.set(name, JSON.stringify(schema(name)))
  if (samples) idb.stores.features.set(name, JSON.stringify(samples.map(([id, at]) => feature(id, at))))
  idb.stores.records.set(name, JSON.stringify(records))
}

const storedRecords = (name: string) => JSON.parse(idb.stores.records.get(name) ?? '{}')

let pinia: Pinia

beforeEach(() => {
  Object.values(idb.stores).forEach(s => s.clear())
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { items.set(k, v) },
    removeItem: (k: string) => { items.delete(k) },
  })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  disposePinia(pinia)
  vi.unstubAllGlobals()
})

/** Open a stored campaign at a coordinate, the way main.ts and App.vue do. */
async function open(name: string, at: Point) {
  const app = useAppStore()
  const campaign = useCampaignStore()
  await campaign.loadFromIdb(name)
  app.setCoordinate(...at)
  const labelling = useLabellingStore()
  await nextTick()
  return { app, campaign, labelling }
}

async function moveTo(at: Point) {
  useAppStore().setCoordinate(...at)
  await nextTick()
}

/** What the toolbar does when another campaign is picked. */
async function switchTo(name: string) {
  const kept = useLabellingStore().saveDraft()
  await useCampaignStore().loadFromIdb(name)
  useLabellingStore().goToFirstOpen()
  await nextTick()
  return kept
}

/** Pull campaign A from GitHub, where sample 1 carries `properties`. */
async function pull(prefer: 'local' | 'remote', properties: Record<string, unknown>) {
  const sample = feature('1', P1)
  Object.assign(sample.properties, properties)
  vi.mocked(fetchCampaignFile).mockResolvedValue({
    text: JSON.stringify({ type: 'FeatureCollection', campaign: schema('A'), features: [sample] }),
    sha: 'sha',
  })
  await useGithubStore().pull({ owner: 'o', repo: 'r', path: 'a.geojson' }, { prefer })
  await nextTick()
}

describe('loading the draft', () => {
  it("loads a sample's saved record", async () => {
    storeCampaign('A', [['1', P1], ['2', P2]], { '2': { confidence: 'High', flags: { '2020-01-01': '1' } } })
    const { app } = await open('A', P1)
    expect(app.sampleMeta).toEqual({})
    await moveTo(P2)
    expect(app.sampleMeta).toEqual({ confidence: 'High' })
    expect(app.flags).toEqual({ '2020-01-01': '1' })
  })

  it('keeps a draft from the URL on startup', async () => {
    storeCampaign('A', [['1', P1]], { '1': { confidence: 'Low' } })
    useAppStore().setSampleMeta({ confidence: 'High' })
    const { app } = await open('A', P1)
    expect(app.sampleMeta).toEqual({ confidence: 'High' })
  })

  it('empties the draft when moving off a sample', async () => {
    storeCampaign('A', [['1', P1]], { '1': { confidence: 'Low' } })
    const { app } = await open('A', P1)
    await moveTo(OFF_SAMPLE)
    expect(app.sampleMeta).toEqual({})
  })

  it('does not carry flags set at a free point over to a sample', async () => {
    storeCampaign('A', [['1', P1]], { '1': { confidence: 'Low' } })
    const { app } = await open('A', OFF_SAMPLE)
    app.setFlag('2021-01-01', '1')
    await moveTo(P1)
    expect(app.flags).toEqual({})
    expect(app.sampleMeta).toEqual({ confidence: 'Low' })
  })

  it('leaves the saved record alone until the draft is saved', async () => {
    storeCampaign('A', [['1', P1], ['2', P2]], { '1': { confidence: 'Low', flags: { '2020-01-01': '1' } } })
    const { app, campaign } = await open('A', P1)
    app.removeFlag('2020-01-01')
    await moveTo(P2)
    expect(campaign.getSampleRecord('1').flags).toEqual({ '2020-01-01': '1' })
  })

  it('leaves a just-saved record alone while the sample stays open', async () => {
    storeCampaign('A', [['1', P1]])
    const { app, campaign, labelling } = await open('A', P1)
    app.setMetaField('confidence', 'High')
    app.setFlag('2020-01-01', '1')
    labelling.saveAndNext()
    app.setFlag('2021-01-01', '1')
    app.setMetaField('confidence', 'Low')
    expect(campaign.getSampleRecord('1')).toEqual({ confidence: 'High', flags: { '2020-01-01': '1' } })
  })
})

describe('a sample id from the URL', () => {
  it('does not stick once the coordinate is off the sample', async () => {
    storeCampaign('A', [['1', P1]], { '1': { confidence: 'Low' } })
    useAppStore().setUrlSampleId('1')
    const { app, campaign, labelling } = await open('A', P1)
    await moveTo(OFF_SAMPLE)
    expect(campaign.currentSampleId).toBeNull()

    app.setMetaField('confidence', 'High')
    labelling.saveAndNext()
    expect(storedRecords('A')).toEqual({ '1': { confidence: 'Low' } })
  })

  it('identifies the sample when the campaign is not stored locally', () => {
    useAppStore().setUrlSampleId('1')
    const campaign = useCampaignStore()
    campaign.loadEphemeral(schema('A'))
    expect(campaign.currentSampleId).toBe('1')
  })

  it('cannot be saved to when the campaign is not stored locally', () => {
    useAppStore().setUrlSampleId('1')
    useCampaignStore().loadEphemeral(schema('A'))
    const labelling = useLabellingStore()
    useAppStore().setMetaField('confidence', 'High')
    labelling.saveAndNext()
    expect(labelling.saveError).toMatch(/cannot save/)
    expect(idb.stores.records.has('A')).toBe(false)
  })
})

describe('switching campaigns', () => {
  it('saves the draft to the campaign being left', async () => {
    storeCampaign('A', [['1', P1]])
    storeCampaign('B', [['9', P2]])
    const { app } = await open('A', P1)
    app.setMetaField('confidence', 'High')
    await switchTo('B')
    expect(storedRecords('A')).toEqual({ '1': { confidence: 'High' } })
    expect(storedRecords('B')).toEqual({})
  })

  it.each([
    ['at the same point', P1],
    ['at another point', P2],
  ])("loads the new campaign's record when both share a sample id %s", async (_where, pointInB) => {
    storeCampaign('A', [['1', P1]], { '1': { confidence: 'from A' } })
    storeCampaign('B', [['1', pointInB]], { '1': { confidence: 'from B' } })
    useAppStore().setUrlSampleId('1')
    const { app, campaign } = await open('A', P1)
    expect(app.sampleMeta).toEqual({ confidence: 'from A' })
    await switchTo('B')
    expect(campaign.currentSampleId).toBe('1')
    expect(app.sampleMeta).toEqual({ confidence: 'from B' })
  })

  it('drops the old samples when the new campaign has none', async () => {
    storeCampaign('A', [['1', P1]])
    storeCampaign('B', null)
    const { campaign } = await open('A', P1)
    await switchTo('B')
    expect(campaign.features).toEqual([])
    expect(campaign.currentSampleId).toBeNull()
  })
})

describe('keeping the draft when leaving a campaign', () => {
  it('does not record a sample that was only looked at', async () => {
    storeCampaign('A', [['1', P1]])
    storeCampaign('B', [['9', P2]])
    await open('A', P1)
    expect(await switchTo('B')).toBe(true)
    expect(storedRecords('A')).toEqual({})
  })

  it('treats a field that was filled and emptied again as untouched', async () => {
    storeCampaign('A', [['1', P1]])
    storeCampaign('B', [['9', P2]])
    const { app } = await open('A', P1)
    app.setMetaField('confidence', 'High')
    app.setMetaField('confidence', '')
    expect(await switchTo('B')).toBe(true)
    expect(storedRecords('A')).toEqual({})
  })

  it('saves a draft that came in with the URL', async () => {
    storeCampaign('A', [['1', P1]])
    storeCampaign('B', [['9', P2]])
    useAppStore().setSampleMeta({ confidence: 'High' })
    await open('A', P1)
    await switchTo('B')
    expect(storedRecords('A')).toEqual({ '1': { confidence: 'High' } })
  })

  it('refuses to save edits despite a schema mismatch, and says so', async () => {
    storeCampaign('A', [['1', P1]])
    const { app, campaign, labelling } = await open('A', P1)
    expect(labelling.saveDraft()).toBe(true)
    campaign.schemaMismatch = true
    expect(labelling.saveDraft()).toBe(true) // nothing to lose
    app.setMetaField('confidence', 'High')
    expect(labelling.saveDraft()).toBe(false)
    expect(storedRecords('A')).toEqual({})
  })

  it("does not count a shared link's labels as the viewer's own edits", () => {
    useAppStore().setUrlSampleId('1')
    useAppStore().setSampleMeta({ confidence: 'High' })
    useCampaignStore().loadEphemeral(schema('A'))
    const labelling = useLabellingStore()
    expect(labelling.saveDraft()).toBe(true)
    useAppStore().setMetaField('confidence', 'Low')
    expect(labelling.saveDraft()).toBe(false)
  })
})

describe('pulling from GitHub with a sample open', () => {
  it('replaces the draft when local labels are discarded', async () => {
    storeCampaign('A', [['1', P1]], { '1': { confidence: 'mine' } })
    const { app, labelling } = await open('A', P1)
    app.setMetaField('confidence', 'edited')
    app.setFlag('2020-01-01', '1')
    await pull('remote', { confidence: 'theirs' })
    expect(app.sampleMeta).toEqual({ confidence: 'theirs' })
    expect(app.flags).toEqual({})
    labelling.saveDraft()
    expect(storedRecords('A')).toEqual({ '1': { confidence: 'theirs' } })
  })

  it('shows a newly pulled label when the draft is untouched', async () => {
    storeCampaign('A', [['1', P1]])
    const { app } = await open('A', P1)
    await pull('local', { confidence: 'theirs' })
    expect(app.sampleMeta).toEqual({ confidence: 'theirs' })
  })

  it('keeps unsaved edits otherwise', async () => {
    storeCampaign('A', [['1', P1]])
    const { app } = await open('A', P1)
    app.setMetaField('confidence', 'edited')
    await pull('local', { confidence: 'theirs' })
    expect(app.sampleMeta).toEqual({ confidence: 'edited' })
  })
})

describe('saveAndNext', () => {
  it('saves and opens the next unlabelled sample', async () => {
    storeCampaign('A', [['1', P1], ['2', P2], ['3', P3]], { '2': { confidence: 'High' } })
    const { app, labelling } = await open('A', P1)
    app.setMetaField('confidence', 'Low')
    labelling.saveAndNext()
    await nextTick()
    expect(storedRecords('A')).toEqual({ '1': { confidence: 'Low' }, '2': { confidence: 'High' } })
    expect(app.coordinate).toEqual(P3)
    expect(app.sampleMeta).toEqual({})
  })

  it('refuses while a required field is empty', async () => {
    storeCampaign('A', [['1', P1], ['2', P2]])
    const { app, labelling } = await open('A', P1)
    labelling.saveAndNext()
    expect(labelling.saveError).toBe('Required: Confidence')
    expect(storedRecords('A')).toEqual({})
    expect(app.coordinate).toEqual(P1)
  })

  it('handles a numeric sample id of 0', async () => {
    storeCampaign('A', [[0, P1], [1, P2]])
    const { app, labelling } = await open('A', P1)
    app.setMetaField('confidence', 'High')
    labelling.saveAndNext()
    expect(storedRecords('A')).toEqual({ '0': { confidence: 'High' } })
    expect(app.coordinate).toEqual(P2)
  })
})

describe('the queue', () => {
  it('drops repeats and unknown ids, and opens its first sample', async () => {
    storeCampaign('A', [['1', P1], ['2', P2], ['3', P3]])
    const { app, labelling } = await open('A', P1)
    expect(labelling.parseQueue('3, 2 3;99')).toEqual({ ids: ['3', '2'], unknown: 1 })
    labelling.setNavSettings({ field: '', queueText: '3, 2 3;99', prefetch: 2 })
    expect(labelling.queue).toEqual(['3', '2'])
    expect(app.coordinate).toEqual(P3)
  })

  it('is walked in order and reports when it is finished', async () => {
    storeCampaign('A', [['1', P1], ['2', P2], ['3', P3]])
    const { app, labelling } = await open('A', P1)
    labelling.setNavSettings({ field: '', queueText: '3, 2', prefetch: 2 })
    await nextTick()

    app.setMetaField('confidence', 'High')
    labelling.saveAndNext()
    await nextTick()
    expect(app.coordinate).toEqual(P2)
    expect(labelling.queue).toEqual(['2'])

    app.setMetaField('confidence', 'High')
    labelling.saveAndNext()
    await nextTick()
    expect(app.coordinate).toEqual(P2)
    expect(labelling.queueNote).toBe('Queue finished.')
  })
})
