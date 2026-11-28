import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import proxy, { DEFAULT_CLIENT_ID as CLIENT } from './auth-proxy'

const SITE = 'https://ts.example'
const KC = 'https://identity.dataspace.copernicus.eu/'
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' }
const form = (o: Record<string, string>) => new URLSearchParams(o).toString()
const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`

// Keycloak stub: records calls, answers device/token/refresh/logout.
let kcCalls: { path: string; params: Record<string, string> }[]
let nextRt: number
function stubKeycloak(path: string, p: Record<string, string>): [number, unknown] {
  const tokens = () => ({ access_token: jwt({ name: 'Test' }), expires_in: 300, refresh_token: `RT${nextRt++}`, refresh_expires_in: 0 })
  if (path.endsWith('/auth/device')) return [200, { device_code: 'DC', user_code: 'ABCD-EFGH', expires_in: 600, interval: 1 }]
  if (path.endsWith('/token') && p.grant_type.endsWith('device_code')) return p.device_code === 'DC' ? [200, tokens()] : [400, { error: 'invalid_grant' }]
  if (path.endsWith('/token') && p.grant_type === 'refresh_token') return p.refresh_token.startsWith('RT') ? [200, tokens()] : [400, { error: 'invalid_grant' }]
  if (path.endsWith('/logout')) return [204, null]
  return [404, { error: 'unexpected' }]
}

beforeEach(() => {
  kcCalls = []
  nextRt = 1
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    if (!String(url).startsWith(KC)) throw new Error(`unexpected fetch ${url}`)
    const params = Object.fromEntries(new URLSearchParams(String(opts.body)))
    const path = new URL(url).pathname
    kcCalls.push({ path: path.split('/').slice(-2).join('/'), params })
    const [status, body] = stubKeycloak(path, params)
    return new Response(body == null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  })
})
afterEach(() => vi.unstubAllGlobals())

interface CallOpts { origin?: string | null; method?: string; body?: string; headers?: Record<string, string>; cookie?: string; base?: string; env?: object }
const call = (path: string, { origin = SITE, method = 'POST', body = form({ client_id: CLIENT }), headers = FORM, cookie, base = SITE, env = {} }: CallOpts = {}) =>
  proxy.fetch(new Request(`${base}/cdse-auth/${path}`, {
    method,
    body: method === 'POST' ? body : undefined,
    headers: { ...headers, ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }) },
  }), env)

describe('auth proxy guards', () => {
  it('rejects foreign or missing origins', async () => {
    expect((await call('device', { origin: 'https://evil.example' })).status).toBe(403)
    expect((await call('device', { origin: null })).status).toBe(403)
  })

  it('accepts its own origin without configuration, and listed extra origins', async () => {
    expect((await call('device')).status).toBe(200)
    expect((await call('device', { origin: 'https://other.example', env: { ALLOWED_ORIGINS: 'https://other.example' } })).status).toBe(200)
  })

  it('rejects other methods, content types, client ids and routes', async () => {
    expect((await call('device', { method: 'GET' })).status).toBe(405)
    expect((await call('device', { body: JSON.stringify({ client_id: CLIENT }), headers: { 'Content-Type': 'application/json' } })).status).toBe(415)
    expect((await call('device', { body: form({ client_id: 'someone-else' }) })).status).toBe(400)
    expect((await call('userinfo')).status).toBe(404)
    expect(kcCalls).toHaveLength(0)
  })

  it('passes everything outside /cdse-auth/ to the static assets', async () => {
    const ASSETS = { fetch: async () => new Response('asset') }
    const r = await proxy.fetch(new Request(`${SITE}/index.html`), { ASSETS })
    expect(await r.text()).toBe('asset')
  })
})

describe('auth proxy session', () => {
  it('keeps the refresh token in an HttpOnly cookie, never in the body', async () => {
    const r = await call('token', { body: form({ client_id: CLIENT, device_code: 'DC', code_verifier: 'v', grant_type: 'refresh_token', refresh_token: 'RTx' }) })
    const j = await r.json()
    expect(r.status).toBe(200)
    expect(kcCalls.at(-1)!.params.grant_type).toBe('urn:ietf:params:oauth:grant-type:device_code')
    expect(j.access_token).toBeTruthy()
    expect(j).not.toHaveProperty('refresh_token')
    expect(j).not.toHaveProperty('refresh_expires_in')
    const [rt, li] = r.headers.getSetCookie()
    expect(rt).toBe('__Secure-tsb_rt=RT1; Max-Age=2592000; Path=/cdse-auth/; SameSite=Strict; Secure; HttpOnly')
    expect(li).toBe('tsb_li=1; Max-Age=2592000; Path=/; SameSite=Strict; Secure')
  })

  it('drops Secure and the __Secure- prefix on plain-http dev servers', async () => {
    const base = 'http://localhost:5173'
    const r = await call('token', { base, origin: base, body: form({ client_id: CLIENT, device_code: 'DC', code_verifier: 'v' }) })
    expect(r.headers.getSetCookie()[0]).toBe('tsb_rt=RT1; Max-Age=2592000; Path=/cdse-auth/; SameSite=Strict; HttpOnly')
  })

  it('refreshes from the cookie and rotates it', async () => {
    expect((await call('refresh')).status).toBe(400)
    const r = await call('refresh', { cookie: '__Secure-tsb_rt=RT7' })
    expect(r.status).toBe(200)
    expect(kcCalls.at(-1)!.params).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'RT7' })
    expect(r.headers.getSetCookie()[0]).toMatch(/^__Secure-tsb_rt=RT1;/)
  })

  it('clears the cookies when the session is gone', async () => {
    const r = await call('refresh', { cookie: '__Secure-tsb_rt=revoked' })
    expect(r.status).toBe(400)
    expect(r.headers.getSetCookie()).toEqual([
      '__Secure-tsb_rt=; Max-Age=0; Path=/cdse-auth/; SameSite=Strict; Secure; HttpOnly',
      'tsb_li=; Max-Age=0; Path=/; SameSite=Strict; Secure',
    ])
  })

  it('logs out at CDSE and clears the cookies', async () => {
    const r = await call('logout', { cookie: '__Secure-tsb_rt=RT3' })
    expect(r.status).toBe(204)
    expect(kcCalls.at(-1)).toMatchObject({ path: 'openid-connect/logout', params: { refresh_token: 'RT3' } })
    expect(r.headers.getSetCookie()[0]).toMatch(/Max-Age=0/)
  })
})
