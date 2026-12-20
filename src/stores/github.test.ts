import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia, disposePinia, type Pinia } from 'pinia'
import type { CampaignFeature, CampaignGeoJSON, CampaignParams, GithubSource } from '../types/campaign'
import { fetchCampaignFile, putCampaignFile, fetchLogin, GithubError } from '../services/githubApi'
import { fetchGithubToken, hasGithubSession, logoutGithub, GithubLoginError } from '../services/githubLogin'
import { idb, clearIdb } from '../test/fakeCampaignIdb'
import { useAppStore } from './app'
import { useCampaignStore } from './campaign'
import { useGithubStore } from './github'
import { useLabellingStore } from './labelling'

vi.mock('../utils/campaignIdb', () => import('../test/fakeCampaignIdb'))
vi.mock('../composables/useTimeSeries', () => ({ usePrefetchTimeSeries: vi.fn() }))
vi.mock('../services/githubApi', async importOriginal => ({
  ...await importOriginal<typeof import('../services/githubApi')>(),
  fetchCampaignFile: vi.fn(),
  putCampaignFile: vi.fn(),
  fetchLogin: vi.fn(),
}))
vi.mock('../services/githubLogin', async importOriginal => ({
  ...await importOriginal<typeof import('../services/githubLogin')>(),
  fetchGithubToken: vi.fn(),
  hasGithubSession: vi.fn(() => false),
  logoutGithub: vi.fn(async () => {}),
}))

const SRC: GithubSource = { owner: 'o', repo: 'r', path: 'a.geojson' }
const OFFLINE = new GithubError('Could not reach GitHub — check your connection.', 'network')
const DATES = { startDate: '2020-01-01', endDate: '2021-01-01' }
const field = (key: string) => ({ key, label: key, type: 'text' as const })

/** A campaign file with one sample per entry of `labels`, at (n, n). */
function file(labels: Record<string, Record<string, unknown>>, campaign: Partial<CampaignParams> = {}): CampaignGeoJSON {
  return {
    type: 'FeatureCollection',
    campaign: { name: 'A', flagLabels: {}, fields: [field('kind')], ...DATES, ...campaign },
    features: Object.entries(labels).map(([id, properties]): CampaignFeature => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(id), Number(id)] },
      properties: { sample_id: id, ...properties },
    })),
  }
}

let sha = 0
const onGithub = (geojson: CampaignGeoJSON, at = `sha${++sha}`) =>
  vi.mocked(fetchCampaignFile).mockImplementation(async () => ({ text: JSON.stringify(geojson), sha: at }))
const githubFails = (e: Error = OFFLINE) => vi.mocked(fetchCampaignFile).mockImplementation(async () => { throw e })

let pinia: Pinia

/** Fresh stores, as after a reload; what was stored stays. */
function newPage() {
  if (pinia) disposePinia(pinia)
  pinia = createPinia()
  setActivePinia(pinia)
  return { app: useAppStore(), campaign: useCampaignStore(), github: useGithubStore() }
}

/** Let IndexedDB writes nobody waits for settle. */
const settle = () => new Promise(resolve => setTimeout(resolve))

beforeEach(() => {
  clearIdb()
  vi.mocked(putCampaignFile).mockReset().mockResolvedValue('pushed')
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
})
afterEach(() => vi.unstubAllGlobals())

/** Open the campaign from GitHub once, then reload the page. */
async function syncedBefore(geojson: CampaignGeoJSON) {
  onGithub(geojson)
  await newPage().github.openLink(SRC)
  await settle()
  return newPage()
}

describe('opening a GitHub link', () => {
  it('loads the file and has nothing to warn about', async () => {
    onGithub(file({ 1: {} }))
    const { campaign, github } = newPage()
    await github.openLink(SRC)
    expect(campaign.features).toHaveLength(1)
    expect(github.loadFailure).toBeNull()
    expect(github.isDirty).toBe(false)
  })

  it('falls back to the local copy, saying so and how old it is', async () => {
    const before = Date.now()
    const { campaign, github } = await syncedBefore(file({ 1: { kind: 'x' } }))
    githubFails()
    await github.openLink(SRC)
    await settle()
    expect(campaign.getSampleRecord('1')).toEqual({ kind: 'x' })
    expect(github.loadFailure).toMatchObject({ campaign: 'A', hasCopy: true, kind: 'network', message: OFFLINE.message })
    expect(github.loadFailure!.syncedAt).toBeGreaterThanOrEqual(before)
    expect(github.hasSource).toBe(true)
  })

  it('reports an unknown age for copies stored by earlier versions', async () => {
    const { github } = await syncedBefore(file({ 1: {} }))
    idb.sources.set('A', JSON.stringify(SRC))
    githubFails()
    await github.openLink(SRC)
    expect(github.loadFailure).toMatchObject({ hasCopy: true, syncedAt: null })
  })

  it('opens nothing without a copy, but keeps pointing to the file', async () => {
    githubFails()
    const { campaign, github } = newPage()
    await github.openLink(SRC)
    expect(campaign.isActive).toBe(false)
    expect(github.loadFailure).toMatchObject({ campaign: null, hasCopy: false })
    expect(github.source).toEqual(SRC)
  })

  it('shows the definition an older link carries read-only', async () => {
    githubFails()
    const { campaign, github } = newPage()
    await github.openLink(SRC, { name: 'A', fields: [field('kind')] })
    await settle()
    expect(campaign.readOnly).toBe(true)
    expect(github.loadFailure).toMatchObject({ campaign: 'A', hasCopy: false })
    expect(github.source).toEqual(SRC)
    expect(github.canPush).toBe(false)
  })
})

describe('retrying', () => {
  it('keeps the warning while it fails and clears it once it works', async () => {
    const { app, campaign, github } = await syncedBefore(file({ 1: {} }))
    githubFails()
    await github.openLink(SRC)
    app.setCoordinate(1, 1)
    useLabellingStore()
    app.setMetaField('kind', 'unsaved')

    githubFails(new GithubError('limit', 'ratelimit'))
    await github.retry()
    expect(github.loadFailure).toMatchObject({ kind: 'ratelimit', hasCopy: true })
    expect(github.loadFailure!.syncedAt).not.toBeNull()

    onGithub(file({ 1: {}, 2: {} }))
    await github.retry()
    expect(github.loadFailure).toBeNull()
    expect(campaign.features).toHaveLength(2)
    expect(app.sampleMeta).toEqual({ kind: 'unsaved' })
  })

  it.each([
    ['without a definition in the link', undefined],
    ['with one', { name: 'A', fields: [field('kind')] }],
  ])("keeps the link's labels and dates when there was no copy, %s", async (_case, linkSchema) => {
    githubFails()
    const { app, campaign, github } = newPage()
    await github.openLink(SRC, linkSchema)
    app.setCoordinate(1, 1)
    app.setUrlSampleId('1')
    app.setMetaField('kind', 'from link')
    app.setDateRange('2019-01-01', '2019-06-01')
    useLabellingStore()
    await nextTick()

    onGithub(file({ 1: { kind: 'in file' } }))
    await github.retry()
    await settle()
    expect(campaign.currentSampleId).toBe('1')
    expect(campaign.readOnly).toBe(false)
    expect(app.sampleMeta).toEqual({ kind: 'from link' })
    expect(app.startDate).toBe('2019-01-01')

    // From here on it behaves normally again.
    app.setCoordinate(5, 5)
    await nextTick()
    app.setCoordinate(1, 1)
    await nextTick()
    expect(app.sampleMeta).toEqual({ kind: 'in file' })
  })
})

describe('opening a stored campaign', () => {
  it('brings it up to date', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    onGithub(file({ 1: {}, 2: {} }))
    await campaign.loadFromIdb('A')
    await github.checkForUpdates()
    expect(campaign.features).toHaveLength(2)
    expect(github.loadFailure).toBeNull()
  })

  it('warns when that fails, until the campaign is left', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    githubFails()
    await campaign.loadFromIdb('A')
    await github.checkForUpdates()
    expect(github.loadFailure).toMatchObject({ campaign: 'A', hasCopy: true })
    campaign.clear()
    expect(github.loadFailure).toBeNull()
  })

  it('does not contact GitHub for a campaign that is not there', async () => {
    const { campaign, github } = newPage()
    await campaign.create({ name: 'Local' }, [])
    vi.mocked(fetchCampaignFile).mockClear()
    await github.checkForUpdates()
    expect(fetchCampaignFile).not.toHaveBeenCalled()
    expect(github.loadFailure).toBeNull()
  })

  it('ignores the answer once another campaign is open', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    let answer!: (v: { text: string; sha: string }) => void
    vi.mocked(fetchCampaignFile).mockImplementation(() => new Promise(resolve => { answer = resolve }))
    await campaign.loadFromIdb('A')
    const check = github.checkForUpdates()
    await vi.waitFor(() => expect(github.status).toBe('pulling'))
    await campaign.create({ name: 'B' }, [])
    await settle()
    expect(github.status).toBe('idle')
    answer({ text: JSON.stringify(file({ 1: {}, 2: {} })), sha: 'late' })
    await check
    expect(campaign.schema?.name).toBe('B')
    expect(github.source).toBeNull()
  })
})

describe('merging', () => {
  it("takes others' corrections and keeps only labels edited here", async () => {
    const { campaign, github } = await syncedBefore(file({ 1: { kind: 'old' }, 2: { kind: 'old' }, 3: {} }))
    await campaign.loadFromIdb('A')
    campaign.saveSampleRecord('2', { kind: 'mine' })
    await settle()
    onGithub(file({ 1: { kind: 'corrected' }, 2: { kind: 'theirs' }, 3: { kind: 'new' } }))
    const expected = { 1: { kind: 'corrected' }, 2: { kind: 'mine' }, 3: { kind: 'new' } }

    await github.checkForUpdates()
    expect(campaign.sampleRecords).toEqual(expected)
    expect(github.isDirty).toBe(true)

    // Again from storage: the edit still counts as one.
    await settle()
    const page = newPage()
    await page.github.openLink(SRC)
    expect(page.campaign.sampleRecords).toEqual(expected)
    expect(page.github.isDirty).toBe(true)
  })

  it('treats pushed labels as synced, so later corrections to them arrive', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    await campaign.loadFromIdb('A')
    await github.checkForUpdates()
    github.token = 't'
    campaign.saveSampleRecord('1', { kind: 'mine' })
    await github.push()
    expect(github.isDirty).toBe(false)
    onGithub(file({ 1: { kind: 'corrected' } }))
    await github.refresh()
    expect(campaign.getSampleRecord('1')).toEqual({ kind: 'corrected' })
    expect(github.isDirty).toBe(false)
  })
})

describe("the campaign's definition", () => {
  const extended = { name: 'A', flagLabels: {}, fields: [field('kind'), field('added here')], ...DATES }

  it('follows GitHub when it was not edited here', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    onGithub(file({ 1: {} }, { fields: [field('changed there')] }))
    await github.openLink(SRC)
    expect(campaign.currentFields.map(f => f.key)).toEqual(['changed there'])
    expect(github.hasDefinitionChanges).toBe(false)
  })

  it('keeps edits that are not pushed, across reloads, and says so', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    await github.openLink(SRC)
    await campaign.updateSchema(extended)
    await settle()
    onGithub(file({ 1: {} }, { fields: [field('changed there')] }))
    for (let i = 0; i < 2; i++) {
      const page = newPage()
      await page.github.openLink(SRC)
      expect(page.campaign.currentFields.map(f => f.key)).toEqual(['kind', 'added here'])
      expect(page.github.hasDefinitionChanges).toBe(true)
      expect(page.github.isDirty).toBe(true)
      await settle()
    }
    const page = newPage()
    await page.github.openLink(SRC)
    await page.github.refresh({ prefer: 'remote' })
    expect(page.campaign.currentFields.map(f => f.key)).toEqual(['changed there'])
    expect(page.github.hasDefinitionChanges).toBe(false)
  })

  it('recognises edits next to a source stored by an earlier version', async () => {
    const { campaign, github } = await syncedBefore(file({ 1: {} }))
    idb.sources.set('A', JSON.stringify({ ...SRC, sha: 'same' }))
    idb.schemas.set('A', JSON.stringify(extended))
    onGithub(file({ 1: {} }), 'same')
    await github.openLink(SRC)
    expect(campaign.currentFields).toHaveLength(2)
  })

  it('is in sync after pushing, without the dates being viewed', async () => {
    const { app, campaign, github } = await syncedBefore(file({ 1: {} }))
    await github.openLink(SRC)
    github.token = 't'
    await campaign.updateSchema(extended)
    app.setDateRange('2015-01-01', '2015-02-01')
    await github.push()
    expect(github.hasDefinitionChanges).toBe(false)
    const pushed = JSON.parse(vi.mocked(putCampaignFile).mock.calls[0][1]) as CampaignGeoJSON
    expect(pushed.campaign).toEqual(extended)
  })
})

describe('links without a GitHub source', () => {
  const stored = file({ 1: { kind: 'x' } })
  const link = { name: 'A', flagLabels: {}, fields: [field('kind')] }

  it('open the stored campaign when the definition is the same', async () => {
    await newPage().campaign.loadGeoJSON(stored)
    await settle()
    const { campaign } = newPage()
    await campaign.openFromLink(link)
    expect(campaign.readOnly).toBe(false)
    expect(campaign.features).toHaveLength(1)
  })

  it('are read-only, without stored samples, when it differs', async () => {
    await newPage().campaign.loadGeoJSON(stored)
    await settle()
    const { campaign } = newPage()
    await campaign.openFromLink({ ...link, fields: [field('other')] })
    expect(campaign.readOnly).toBe(true)
    expect(campaign.features).toEqual([])
    expect(campaign.currentFields.map(f => f.key)).toEqual(['other'])
  })
})

describe('points added here', () => {
  const point = (id: string, at: number): CampaignFeature => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [at, at] }, properties: { sample_id: id },
  })
  const ids = (features: CampaignFeature[]) => features.map(f => f.properties.sample_id)

  async function withAddedPoint() {
    const stores = await syncedBefore(file({ 1: {} }))
    await stores.github.openLink(SRC)
    await stores.campaign.addFeatures([point('2', 50)])
    stores.campaign.saveSampleRecord('2', { kind: 'mine' })
    await settle()
    return stores
  }

  it('survive opening the campaign again, with their labels', async () => {
    await withAddedPoint()
    const { campaign, github } = newPage()
    await github.openLink(SRC)
    expect(ids(campaign.features)).toEqual(['1', '2'])
    expect(campaign.getSampleRecord('2')).toEqual({ kind: 'mine' })
    expect(github.isDirty).toBe(true)
  })

  it('survive a pull while the campaign is open', async () => {
    const { campaign, github } = await withAddedPoint()
    onGithub(file({ 1: {}, 3: {} }))
    await github.refresh()
    expect(ids(campaign.features)).toEqual(['1', '3', '2'])
  })

  it('move out of the way of a point someone else gave the same id', async () => {
    const { campaign, github } = await withAddedPoint()
    onGithub(file({ 1: {}, 2: { kind: 'theirs' } }))
    await github.refresh()
    expect(ids(campaign.features)).toEqual(['1', '2', '3'])
    expect(campaign.getSampleRecord('2')).toEqual({ kind: 'theirs' })
    expect(campaign.getSampleRecord('3')).toEqual({ kind: 'mine' })
  })

  it('are part of the file after a push', async () => {
    const { campaign, github } = await withAddedPoint()
    await github.connect('t', false).catch(() => {})
    github.token = 't'
    await github.push()
    const pushed = JSON.parse(vi.mocked(putCampaignFile).mock.calls[0][1]) as CampaignGeoJSON
    expect(ids(pushed.features)).toEqual(['1', '2'])
    expect(campaign.added).toEqual([])
    expect(github.isDirty).toBe(false)
    expect(JSON.parse(idb.added.get('A')!)).toEqual([])
    expect(ids(JSON.parse(idb.features.get('A')!))).toEqual(['1', '2'])
  })

  it('go when local changes are discarded', async () => {
    const { campaign, github } = await withAddedPoint()
    await github.refresh({ prefer: 'remote' })
    expect(ids(campaign.features)).toEqual(['1'])
    expect(github.isDirty).toBe(false)
  })
})

describe('publishing', () => {
  it('links the campaign to the new file', async () => {
    githubFails(new GithubError('Not found', 'notfound', 404))
    const { campaign, github } = newPage()
    await campaign.create({ name: 'New', ...DATES }, [])
    github.token = 't'
    await github.publish(SRC)
    expect(github.hasSource).toBe(true)
    expect(github.isDirty).toBe(false)
  })

  it('never overwrites an existing file', async () => {
    onGithub(file({ 1: {} }))
    const { campaign, github } = newPage()
    await campaign.create({ name: 'New', ...DATES }, [])
    github.token = 't'
    await expect(github.publish(SRC)).rejects.toThrow(/already exists/)
    expect(putCampaignFile).not.toHaveBeenCalled()
    expect(github.hasSource).toBe(false)
  })
})

describe('names', () => {
  it('cannot be taken over from another campaign, whose labels stay', async () => {
    await syncedBefore(file({ 1: { kind: 'x' } }))
    const { campaign } = newPage()
    await expect(campaign.create({ name: 'A' }, [])).rejects.toThrow(/already/)
    await campaign.create({ name: 'B' }, [])
    await expect(campaign.rename('A')).rejects.toThrow(/already/)
    expect(JSON.parse(idb.records.get('A')!)).toEqual({ 1: { kind: 'x' } })
  })

  it('leave nothing behind if creating fails', async () => {
    const { app, campaign } = newPage()
    app.setDateRange = () => { throw new Error('broken') }
    await expect(campaign.create({ name: 'B', ...DATES }, file({ 1: {} }).features)).rejects.toThrow('broken')
    for (const store of Object.values(idb)) expect(store.has('B')).toBe(false)
  })

  it('can be changed, keeping points and labels', async () => {
    const { campaign } = newPage()
    await campaign.create({ name: 'B' }, file({ 1: {} }).features)
    campaign.saveSampleRecord('1', { kind: 'x' })
    await campaign.rename('C')
    expect(idb.schemas.has('B')).toBe(false)
    await campaign.loadFromIdb('C')
    expect(campaign.schema?.name).toBe('C')
    expect(campaign.features).toHaveLength(1)
    expect(campaign.getSampleRecord('1')).toEqual({ kind: 'x' })
  })
})

describe('logging in with the GitHub App', () => {
  beforeEach(() => {
    vi.mocked(fetchLogin).mockReset().mockResolvedValue('me')
    vi.mocked(fetchGithubToken).mockReset()
    vi.mocked(hasGithubSession).mockReset().mockReturnValue(true)
    vi.mocked(logoutGithub).mockClear()
  })

  it('resumes the session at startup and uses its token for GitHub', async () => {
    vi.mocked(fetchGithubToken).mockResolvedValue({ access_token: 'ghu_1', expires_in: 28800 })
    onGithub(file({ 1: {} }))
    const { github } = newPage()
    await github.init()
    expect(github.isApp).toBe(true)
    await github.openLink(SRC)
    expect(vi.mocked(fetchCampaignFile).mock.lastCall![1]).toBe('ghu_1')
    await settle()
    expect(github.login).toBe('me')
  })

  it('renews the token shortly before it expires', async () => {
    vi.mocked(fetchGithubToken)
      .mockResolvedValueOnce({ access_token: 'ghu_1', expires_in: 30 })
      .mockResolvedValueOnce({ access_token: 'ghu_2', expires_in: 28800 })
    const { github } = newPage()
    await github.init()
    await expect(github.accessToken()).resolves.toBe('ghu_2')
    await expect(github.accessToken()).resolves.toBe('ghu_2')
    expect(fetchGithubToken).toHaveBeenCalledTimes(2)
  })

  it('logs out when the session is gone, and says so', async () => {
    vi.mocked(fetchGithubToken)
      .mockResolvedValueOnce({ access_token: 'ghu_1', expires_in: 30 })
      .mockRejectedValueOnce(new GithubLoginError('expired', 'no_session'))
    const { github } = newPage()
    await github.init()
    await expect(github.accessToken()).resolves.toBeUndefined()
    expect(github.isApp).toBe(false)
    expect(github.loginError).toMatch(/expired/)
  })

  it('falls back to anonymous when the session cookie is stale', async () => {
    vi.mocked(fetchGithubToken).mockRejectedValue(new GithubLoginError('expired', 'no_session'))
    const { github } = newPage()
    await github.init()
    expect(github.token).toBe('')
    expect(github.authKind).toBeNull()
  })

  it('ends the app session when switching to a personal access token', async () => {
    vi.mocked(fetchGithubToken).mockResolvedValue({ access_token: 'ghu_1', expires_in: 28800 })
    const { github } = newPage()
    await github.init()
    await github.connect('github_pat_x', false)
    expect(logoutGithub).toHaveBeenCalled()
    expect(github.authKind).toBe('pat')
    await expect(github.accessToken()).resolves.toBe('github_pat_x')
  })
})
