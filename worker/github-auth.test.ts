import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import proxy from './auth-proxy'

const SITE = 'https://ts.example'
const ENV = { GITHUB_CLIENT_ID: 'Iv23test', GITHUB_CLIENT_SECRET: 'shh', GITHUB_APP_SLUG: 'tsb-test' }

// GitHub stub: records calls, answers code exchanges, refreshes and revocations.
let calls: { url: string; method: string; params: Record<string, string> }[]
let nextToken: number
let tokenLife: number
function stubGithub(url: string, p: Record<string, string>): [number, unknown] {
  const tokens = () => ({
    access_token: `ghu_${nextToken}`, expires_in: tokenLife,
    refresh_token: `ghr_${nextToken++}`, refresh_token_expires_in: 15897600, token_type: 'bearer',
  })
  if (url.endsWith('/login/oauth/access_token')) {
    if (p.client_secret !== 'shh') return [200, { error: 'incorrect_client_credentials' }]
    if (p.grant_type === 'refresh_token') return p.refresh_token.startsWith('ghr_') ? [200, tokens()] : [200, { error: 'bad_refresh_token' }]
    return p.code === 'good' && p.code_verifier ? [200, tokens()] : [200, { error: 'bad_verification_code' }]
  }
  if (url.includes('/applications/')) return [204, null]
  return [404, { error: 'unexpected' }]
}

beforeEach(() => {
  calls = []
  nextToken = 1
  tokenLife = 28800
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    const u = String(url)
    if (!u.startsWith('https://github.com/') && !u.startsWith('https://api.github.com/')) throw new Error(`unexpected fetch ${u}`)
    const raw = String(opts.body ?? '')
    const params = raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw))
    calls.push({ url: u, method: opts.method ?? 'GET', params })
    const [status, body] = stubGithub(u, params)
    return new Response(body == null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  })
})
afterEach(() => vi.unstubAllGlobals())

interface CallOpts { method?: string; origin?: string | null; cookie?: string; env?: object; base?: string }
const call = (path: string, { method = 'GET', origin = method === 'POST' ? SITE : null, cookie, env = ENV, base = SITE }: CallOpts = {}) =>
  proxy.fetch(new Request(`${base}/gh-auth/${path}`, {
    method,
    headers: { ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }) },
  }), env)

const cookies = (res: Response) => res.headers.getSetCookie()
const cookieValue = (res: Response, name: string) =>
  cookies(res).find(c => c.startsWith(`${name}=`))?.split(';')[0].slice(name.length + 1)

/** Start a login and come back from GitHub with `code`; returns the callback's response. */
async function loginRoundTrip(ret = '/?gh=o/r:a.geojson', code = 'good') {
  const start = await call(`login?return=${encodeURIComponent(ret)}`)
  const state = new URL(start.headers.get('Location')!).searchParams.get('state')!
  const stateCookie = cookieValue(start, 'tsb_gh_state')!
  return call(`callback?code=${code}&state=${state}`, { cookie: `tsb_gh_state=${stateCookie}` })
}

describe('GitHub login', () => {
  it('sends the user to GitHub with state, PKCE and the callback on this site', async () => {
    const res = await call('login?return=/somewhere')
    expect(res.status).toBe(302)
    const to = new URL(res.headers.get('Location')!)
    expect(to.origin + to.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(to.searchParams.get('client_id')).toBe('Iv23test')
    expect(to.searchParams.get('redirect_uri')).toBe(`${SITE}/gh-auth/callback`)
    expect(to.searchParams.get('code_challenge_method')).toBe('S256')
    expect(to.searchParams.get('state')).toBeTruthy()
    expect(to.searchParams.has('client_secret')).toBe(false)
    const state = cookies(res).find(c => c.startsWith('tsb_gh_state='))!
    expect(state).toMatch(/HttpOnly/)
    expect(state).toMatch(/SameSite=Lax/) // must survive GitHub's cross-site redirect back
  })

  it('exchanges the code with the secret and keeps every token in an HttpOnly cookie', async () => {
    const res = await loginRoundTrip()
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toBe('/?gh=o/r:a.geojson')
    expect(calls[0].params).toMatchObject({ client_id: 'Iv23test', client_secret: 'shh', code: 'good', redirect_uri: `${SITE}/gh-auth/callback` })

    const session = cookies(res).find(c => c.startsWith('__Secure-tsb_gh_s='))!
    expect(session).toMatch(/HttpOnly/)
    expect(session).toMatch(/SameSite=Strict/)
    expect(session).toMatch(/Path=\/gh-auth\//)
    expect(session).toContain('ghr_1')
    expect(cookies(res).find(c => c.startsWith('tsb_gh=1'))).not.toMatch(/HttpOnly/)
    expect(res.headers.get('Location')).not.toContain('ghu_')
  })

  it('refuses a callback whose state it did not issue', async () => {
    const start = await call('login?return=/')
    const res = await call('callback?code=good&state=forged', { cookie: `tsb_gh_state=${cookieValue(start, 'tsb_gh_state')}` })
    expect(res.headers.get('Location')).toBe('/?gh_auth=state')
    expect(calls).toHaveLength(0)
    expect(await call('callback?code=good&state=x').then(r => r.headers.get('Location'))).toBe('/?gh_auth=state')
  })

  it('reports a declined or failed login back to the page', async () => {
    const start = await call('login?return=/gh-auth/done')
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!
    const cookie = `tsb_gh_state=${cookieValue(start, 'tsb_gh_state')}`
    expect((await call(`callback?error=access_denied&state=${state}`, { cookie })).headers.get('Location'))
      .toBe('/gh-auth/done?gh_auth=denied')
    expect((await loginRoundTrip('/', 'bad')).headers.get('Location')).toBe('/?gh_auth=failed')
  })

  it('only returns to paths on this site', async () => {
    for (const evil of ['https://evil.example/', '//evil.example/', '/\\evil.example', 'javascript:alert(1)']) {
      expect((await loginRoundTrip(evil)).headers.get('Location')).toBe('/')
    }
  })

  it('turns back from an install into a regular login, keeping where to return to', async () => {
    const install = await call('install?return=/campaign')
    expect(install.headers.get('Location')).toBe('https://github.com/apps/tsb-test/installations/new')
    const ret = `tsb_gh_ret=${cookieValue(install, 'tsb_gh_ret')}`

    const back = await call('callback?code=unasked&installation_id=1&setup_action=install', { cookie: ret })
    expect(back.headers.get('Location')).toBe('/gh-auth/login?return=%2Fcampaign')
    expect(calls).toHaveLength(0) // the unrequested code is not exchanged

    const requested = await call('callback?setup_action=request', { cookie: ret })
    expect(requested.headers.get('Location')).toBe('/campaign?gh_auth=requested')
  })

  it('says unavailable when no app is configured', async () => {
    expect((await call('login?return=/', { env: {} })).headers.get('Location')).toBe('/?gh_auth=unavailable')
    expect((await call('install?return=/', { env: {} })).headers.get('Location')).toBe('/?gh_auth=unavailable')
    expect((await call('token', { method: 'POST', env: {} })).status).toBe(404)
  })

  it('serves the popup end page', async () => {
    const res = await call('done')
    expect(res.headers.get('Content-Type')).toMatch(/text\/html/)
    expect(await res.text()).toContain('BroadcastChannel')
  })
})

describe('GitHub session', () => {
  const sessionCookie = async () => {
    const res = await loginRoundTrip()
    return `__Secure-tsb_gh_s=${cookieValue(res, '__Secure-tsb_gh_s')}`
  }

  it('guards the POST routes by origin', async () => {
    const cookie = await sessionCookie()
    expect((await call('token', { method: 'POST', origin: 'https://evil.example', cookie })).status).toBe(403)
    expect((await call('token', { method: 'POST', origin: null, cookie })).status).toBe(403)
    expect((await call('token', { method: 'PUT', cookie })).status).toBe(405)
  })

  it('hands out the cached access token without spending the refresh token', async () => {
    const cookie = await sessionCookie()
    const n = calls.length
    const res = await call('token', { method: 'POST', cookie })
    expect(res.status).toBe(200)
    const body = await res.json() as { access_token: string; expires_in: number; refresh_token?: string }
    expect(body.access_token).toBe('ghu_1')
    expect(body.expires_in).toBeGreaterThan(28000)
    expect(body.refresh_token).toBeUndefined()
    expect(calls).toHaveLength(n)
  })

  it('refreshes a token about to expire, and rotates the cookie', async () => {
    tokenLife = 60
    const cookie = await sessionCookie()
    tokenLife = 28800
    const res = await call('token', { method: 'POST', cookie })
    expect((await res.json() as { access_token: string }).access_token).toBe('ghu_2')
    expect(calls.at(-1)!.params).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'ghr_1', client_secret: 'shh' })
    expect(cookieValue(res, '__Secure-tsb_gh_s')).toContain('ghr_2')
  })

  it('ends the session when GitHub refuses the refresh token, not when GitHub is unreachable', async () => {
    const stale = `__Secure-tsb_gh_s=ghu_x.${Math.floor(Date.now() / 1000)}.nope`
    const refused = await call('token', { method: 'POST', cookie: stale })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: 'no_session' })
    expect(cookies(refused).some(c => c.startsWith('tsb_gh=;'))).toBe(true)

    vi.stubGlobal('fetch', async () => { throw new TypeError('network') })
    const offline = await call('token', { method: 'POST', cookie: `__Secure-tsb_gh_s=ghu_x.${Math.floor(Date.now() / 1000)}.ghr_9` })
    expect(offline.status).toBe(502)
    expect(cookies(offline)).toHaveLength(0)
  })

  it('answers no_session without a cookie', async () => {
    const res = await call('token', { method: 'POST' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'no_session' })
  })

  it('revokes the token at GitHub on logout and clears the cookies', async () => {
    const cookie = await sessionCookie()
    const res = await call('logout', { method: 'POST', cookie })
    expect(res.status).toBe(204)
    const revoke = calls.at(-1)!
    expect(revoke.method).toBe('DELETE')
    expect(revoke.url).toBe('https://api.github.com/applications/Iv23test/token')
    expect(revoke.params).toEqual({ access_token: 'ghu_1' })
    expect(cookies(res).some(c => c.startsWith('__Secure-tsb_gh_s=;'))).toBe(true)
  })

  it('drops Secure and the __Secure- prefix on plain-http dev servers', async () => {
    const start = await call('login?return=/', { base: 'http://localhost:5173' })
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!
    expect(new URL(start.headers.get('Location')!).searchParams.get('redirect_uri')).toBe('http://localhost:5173/gh-auth/callback')
    const res = await call(`callback?code=good&state=${state}`, {
      base: 'http://localhost:5173', cookie: `tsb_gh_state=${cookieValue(start, 'tsb_gh_state')}`,
    })
    expect(cookies(res).some(c => c.startsWith('tsb_gh_s=') && !/Secure/.test(c))).toBe(true)
  })
})
