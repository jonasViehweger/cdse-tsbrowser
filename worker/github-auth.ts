// GitHub App login: user access tokens through the web flow with PKCE, served by the same Worker as
// the CDSE proxy (auth-proxy.ts routes /gh-auth/* here).
//
// GitHub's token endpoint needs the app's client secret and sends no CORS headers, so the code
// exchange and every refresh happen here. The refresh token never reaches page scripts:
//   __Secure-tsb_gh_s  HttpOnly, SameSite=Strict, Path=/gh-auth/: access token, its expiry and the
//                      refresh token. The access token is kept too, so page loads and other tabs
//                      reuse it instead of each spending the single-use refresh token.
//   tsb_gh=1           readable, Path=/: tells the page there is a session to resume.
// During a login, `tsb_gh_state` (SameSite=Lax, so it comes back with GitHub's redirect) holds the
// OAuth state, the PKCE verifier and where to return to.
//
// Routes:
//   GET  /gh-auth/login?return=/path    to GitHub's authorize page
//   GET  /gh-auth/install?return=/path  to the app's install page, to grant it repositories
//   GET  /gh-auth/callback              GitHub comes back here after a login, install or update
//   GET  /gh-auth/done                  end of a login popup: tells the app, then closes
//   POST /gh-auth/token                 current access token, refreshed when it is about to expire
//   POST /gh-auth/logout                revoke the access token and clear the cookies
//
// Failures come back to the return path as `?gh_auth=<code>`: denied, failed, state, unavailable,
// or requested (an org member asked an owner to install the app).
//
// Env: GITHUB_CLIENT_ID and GITHUB_APP_SLUG (vars), GITHUB_CLIENT_SECRET (secret). Without them the
// routes answer "unavailable" and the page offers only personal access tokens.

import { json, readCookie, originAllowed } from './http'

export const GH_PREFIX = '/gh-auth/'

export interface GithubEnv {
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  GITHUB_APP_SLUG?: string
  ALLOWED_ORIGINS?: string
}

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'
const TOKEN_URL = 'https://github.com/login/oauth/access_token'
const API = 'https://api.github.com'
/** Hand out a fresh token once the cached one has less than this left (seconds). */
const REFRESH_MARGIN_S = 10 * 60
/** Session cookie lifetime when GitHub doesn't say (tokens that never expire). */
const DEFAULT_SESSION_S = 180 * 24 * 3600
/** A login has this long (seconds) to come back from GitHub. */
const LOGIN_WINDOW_S = 15 * 60
/** Longer return paths fall back to "/", so the state cookie stays well under 4 KB. */
const MAX_RETURN = 1500

interface Session {
  access: string
  /** Unix seconds; 0 = doesn't expire. */
  expiresAt: number
  /** Empty when the app has token expiry turned off. */
  refresh: string
  /** Cookie lifetime, seconds. */
  maxAge: number
}

type GhBody = Record<string, unknown> & { error?: string }

// ── Encoding ─────────────────────────────────────────────────────────────────

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const encodeText = (s: string) => b64url(new TextEncoder().encode(s))

function decodeText(s: string): string | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
  } catch {
    return null
  }
}

const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)))

async function challengeFor(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

/** Only paths on this site; anything else (or nothing) is "/". */
function safeReturn(raw: string | null, site: URL): string {
  if (!raw || raw.length > MAX_RETURN || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/'
  try {
    const u = new URL(raw, site.origin)
    return u.origin === site.origin ? u.pathname + u.search + u.hash : '/'
  } catch {
    return '/'
  }
}

function withResult(path: string, site: URL, result: string): string {
  const u = new URL(path, site.origin)
  u.searchParams.set('gh_auth', result)
  return u.pathname + u.search + u.hash
}

// ── Cookies ──────────────────────────────────────────────────────────────────

/** Cookie names and attributes; `__Secure-` and `Secure` need https (not plain-http dev). */
function cookieJar(url: URL) {
  const secure = url.protocol === 'https:'
  const session = secure ? '__Secure-tsb_gh_s' : 'tsb_gh_s'
  const attrs = (path: string, httpOnly: boolean, sameSite = 'Strict') =>
    `Path=${path}; SameSite=${sameSite}${secure ? '; Secure' : ''}${httpOnly ? '; HttpOnly' : ''}`
  return {
    session,
    state: 'tsb_gh_state',
    ret: 'tsb_gh_ret',
    setSession(s: Session) {
      return [
        `${session}=${[s.access, s.expiresAt, s.refresh].join('.')}; Max-Age=${s.maxAge}; ${attrs(GH_PREFIX, true)}`,
        `tsb_gh=1; Max-Age=${s.maxAge}; ${attrs('/', false)}`,
      ]
    },
    clearSession() {
      return [`${session}=; Max-Age=0; ${attrs(GH_PREFIX, true)}`, `tsb_gh=; Max-Age=0; ${attrs('/', false)}`]
    },
    // Lax: these have to come along when GitHub redirects back, a cross-site navigation.
    setState(value: string) { return `tsb_gh_state=${value}; Max-Age=${LOGIN_WINDOW_S}; ${attrs(GH_PREFIX, true, 'Lax')}` },
    clearState() { return `tsb_gh_state=; Max-Age=0; ${attrs(GH_PREFIX, true, 'Lax')}` },
    setReturn(value: string) { return `tsb_gh_ret=${value}; Max-Age=3600; ${attrs(GH_PREFIX, true, 'Lax')}` },
    clearReturn() { return `tsb_gh_ret=; Max-Age=0; ${attrs(GH_PREFIX, true, 'Lax')}` },
  }
}

function parseSession(raw: string | null): Session | null {
  const [access, expiresAt, refresh = ''] = (raw ?? '').split('.')
  if (!access || !/^\d+$/.test(expiresAt ?? '')) return null
  return { access, expiresAt: Number(expiresAt), refresh, maxAge: 0 }
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' })
  for (const c of cookies) headers.append('Set-Cookie', c)
  return new Response(null, { status: 302, headers })
}

// ── GitHub ───────────────────────────────────────────────────────────────────

const nowS = () => Math.floor(Date.now() / 1000)

/** Code exchange or refresh. GitHub answers both with 200, even for errors. */
async function githubToken(env: GithubEnv, params: Record<string, string>): Promise<{ session: Session } | { error: string }> {
  let body: GhBody
  try {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID!, client_secret: env.GITHUB_CLIENT_SECRET!, ...params }),
    })
    body = (await res.json().catch(() => ({}))) as GhBody
    if (!res.ok && !body.error) return { error: `http_${res.status}` }
  } catch {
    return { error: 'github_unreachable' }
  }
  if (body.error || typeof body.access_token !== 'string' || !body.access_token) return { error: body.error ?? 'no_access_token' }

  const expiresIn = Number(body.expires_in) || 0
  const refresh = typeof body.refresh_token === 'string' ? body.refresh_token : ''
  const refreshIn = Number(body.refresh_token_expires_in) || 0
  return {
    session: {
      access: body.access_token,
      expiresAt: expiresIn ? nowS() + expiresIn : 0,
      refresh,
      maxAge: refresh ? refreshIn || DEFAULT_SESSION_S : expiresIn || DEFAULT_SESSION_S,
    },
  }
}

async function revoke(env: GithubEnv, accessToken: string): Promise<void> {
  await fetch(`${API}/applications/${env.GITHUB_CLIENT_ID}/token`, {
    method: 'DELETE',
    headers: {
      Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'cdse-tsbrowser',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ access_token: accessToken }),
  }).catch(() => {})
}

const tokenReply = (s: Session) =>
  ({ access_token: s.access, expires_in: s.expiresAt ? Math.max(0, s.expiresAt - nowS()) : null })

const DONE_PAGE = `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>GitHub login</title>
<meta name="viewport" content="width=device-width">
<body style="font: 15px system-ui, sans-serif; padding: 2rem">
<p id="m">Done. You can close this window.</p>
<script>
  const result = new URLSearchParams(location.search).get('gh_auth')
  if (result) document.getElementById('m').textContent = 'GitHub login did not complete (' + result + '). You can close this window.'
  try { new BroadcastChannel('tsb-gh-auth').postMessage({ result }) } catch (e) {}
  window.close()
</script>
`

// ── Routes ───────────────────────────────────────────────────────────────────

export async function handleGithubAuth(request: Request, env: GithubEnv): Promise<Response> {
  const url = new URL(request.url)
  const route = url.pathname.slice(GH_PREFIX.length)
  const jar = cookieJar(url)
  const configured = !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET)
  const redirectUri = `${url.origin}${GH_PREFIX}callback`

  if (request.method === 'GET') {
    const ret = safeReturn(url.searchParams.get('return'), url)

    if (route === 'done') {
      return new Response(DONE_PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
    }

    if (route === 'login') {
      if (!configured) return redirect(withResult(ret, url, 'unavailable'))
      const state = random()
      const verifier = random()
      const authorize = new URL(AUTHORIZE_URL)
      authorize.search = new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID!,
        redirect_uri: redirectUri,
        state,
        code_challenge: await challengeFor(verifier),
        code_challenge_method: 'S256',
      }).toString()
      return redirect(authorize.toString(), [jar.setState(`${state}.${verifier}.${encodeText(ret)}`)])
    }

    if (route === 'install') {
      if (!configured || !env.GITHUB_APP_SLUG) return redirect(withResult(ret, url, 'unavailable'))
      return redirect(
        `https://github.com/apps/${encodeURIComponent(env.GITHUB_APP_SLUG)}/installations/new`,
        [jar.setReturn(encodeText(ret))],
      )
    }

    if (route === 'callback') {
      const q = url.searchParams

      // Back from installing the app, or changing which repositories it has. With "Request user
      // authorization during installation" this carries a code, but not one this Worker asked
      // for (no state, no PKCE), so it starts a regular login instead. The user has just
      // authorized the app, so GitHub comes straight back from that.
      const setup = q.get('setup_action')
      if (setup) {
        const back = safeReturn(decodeText(readCookie(request, jar.ret) ?? ''), url)
        if (setup === 'request') return redirect(withResult(back, url, 'requested'), [jar.clearReturn()])
        return redirect(`${GH_PREFIX}login?return=${encodeURIComponent(back)}`, [jar.clearReturn()])
      }

      const [state, verifier, retEncoded] = (readCookie(request, jar.state) ?? '').split('.')
      const back = safeReturn(decodeText(retEncoded ?? ''), url)
      const done = [jar.clearState()]
      if (!state || !verifier || q.get('state') !== state) return redirect(withResult(back, url, 'state'), done)
      if (q.get('error')) return redirect(withResult(back, url, q.get('error') === 'access_denied' ? 'denied' : 'failed'), done)
      const code = q.get('code')
      if (!code || !configured) return redirect(withResult(back, url, 'failed'), done)

      const r = await githubToken(env, { code, redirect_uri: redirectUri, code_verifier: verifier })
      if ('error' in r) return redirect(withResult(back, url, 'failed'), done)
      return redirect(back, [...done, ...jar.setSession(r.session)])
    }

    return json(404, { error: 'not_found' })
  }

  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
  if (!originAllowed(request, env.ALLOWED_ORIGINS)) return json(403, { error: 'origin_not_allowed' })

  if (route === 'token') {
    if (!configured) return json(404, { error: 'not_configured' })
    const s = parseSession(readCookie(request, jar.session))
    // 400 rather than 401, as in the CDSE proxy: a 401 trips up undici in the dev server.
    if (!s) return json(400, { error: 'no_session' }, jar.clearSession())
    if (!s.expiresAt || s.expiresAt - nowS() > REFRESH_MARGIN_S) return json(200, tokenReply(s))
    if (!s.refresh) return json(400, { error: 'no_session' }, jar.clearSession())

    const r = await githubToken(env, { grant_type: 'refresh_token', refresh_token: s.refresh })
    if ('error' in r) {
      // Only a refresh token GitHub refuses ends the session; an outage shouldn't.
      return r.error === 'bad_refresh_token'
        ? json(400, { error: 'no_session' }, jar.clearSession())
        : json(502, { error: r.error })
    }
    return json(200, tokenReply(r.session), jar.setSession(r.session))
  }

  if (route === 'logout') {
    const s = parseSession(readCookie(request, jar.session))
    if (s && configured) await revoke(env, s.access)
    return json(204, null, jar.clearSession())
  }

  return json(404, { error: 'not_found' })
}
