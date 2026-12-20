import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./auth', () => ({ getValidToken: vi.fn() }))

const ALL_LAYERS = ['TRUE-COLOR', 'FALSE-COLOR', 'SWIR_FALSE_COLOR', 'NDVI', 'NDMI']
const KEY = 'cdse-ts-browser-wms-instance-id'

/** Instances on the fake server, by account. Anyone else gets a 403 for them. */
let server: Record<string, { id: string; layers: string[] }>
let account: string
let requests: string[]
let storage: Map<string, string>

const token = () => `x.${btoa(JSON.stringify({ user_context_id: account }))}.x`
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

async function fakeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? 'GET'
  const path = url.split('/configuration/instances')[1]
  requests.push(`${method} ${path}`)
  const own = server[account]
  if (path.startsWith('?')) return json(own ? [{ id: own.id, name: 'CDSE TS Browser' }] : [])
  if (path === '') {
    server[account] = { id: `${account}-new`, layers: [] }
    return json({ id: `${account}-new` })
  }
  if (path !== `/${own?.id}/layers`) return json('forbidden', 403)
  if (method === 'POST') { own.layers.push(JSON.parse(init.body as string).id); return json({}) }
  return json(own.layers.map(id => ({ id, title: id })))
}

/** The module caches in memory, so each "page load" imports it afresh. */
async function loadPage() {
  vi.resetModules()
  const { getValidToken } = await import('./auth')
  vi.mocked(getValidToken).mockImplementation(async () => token())
  return import('./wmsConfigApi')
}

beforeEach(() => {
  server = { alice: { id: 'a1', layers: [...ALL_LAYERS] }, bob: { id: 'b1', layers: [...ALL_LAYERS] } }
  account = 'alice'
  requests = []
  storage = new Map()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v) },
    removeItem: (k: string) => { storage.delete(k) },
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('ensureWmsInstance', () => {
  it('needs no request once the instance is cached', async () => {
    await (await loadPage()).ensureWmsInstance()
    requests = []
    expect(await (await loadPage()).ensureWmsInstance()).toBe('a1')
    expect(requests).toEqual([])
  })

  it('uses the other account\'s instance after logging in to it', async () => {
    const api = await loadPage()
    expect(await api.ensureWmsInstance()).toBe('a1')
    account = 'bob'
    expect(await api.ensureWmsInstance()).toBe('b1')
  })

  it('creates the instance with all layers when there is none', async () => {
    server = {}
    expect(await (await loadPage()).ensureWmsInstance()).toBe('alice-new')
    expect(server.alice.layers).toEqual(ALL_LAYERS)
  })

  it('completes an instance cached by an earlier version', async () => {
    storage.set(KEY, 'a1')
    server.alice.layers = ['TRUE-COLOR']
    expect(await (await loadPage()).ensureWmsInstance()).toBe('a1')
    expect(server.alice.layers).toEqual(ALL_LAYERS)
  })

  it('sets up once for concurrent calls', async () => {
    const api = await loadPage()
    await Promise.all([api.ensureWmsInstance(), api.ensureWmsInstance()])
    expect(requests.filter(r => r.startsWith('GET ?'))).toHaveLength(1)
  })
})

describe('listWmsLayers', () => {
  it('is fetched once per account', async () => {
    const api = await loadPage()
    await api.listWmsLayers()
    requests = []
    expect((await api.listWmsLayers()).map(l => l.id).sort()).toEqual([...ALL_LAYERS].sort())
    expect(requests).toEqual([])
    account = 'bob'
    server.bob.layers = [...ALL_LAYERS, 'EXTRA']
    expect((await api.listWmsLayers()).map(l => l.id)).toContain('EXTRA')
  })

  it('looks the instance up again when the cached one is refused', async () => {
    storage.set(KEY, JSON.stringify({ id: 'deleted', account: 'alice' }))
    expect(await (await loadPage()).listWmsLayers()).toHaveLength(ALL_LAYERS.length)
    expect(JSON.parse(storage.get(KEY)!)).toEqual({ id: 'a1', account: 'alice' })
  })
})
