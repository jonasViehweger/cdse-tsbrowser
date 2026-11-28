// CDSE login proxy (Cloudflare Worker, same origin as the site). Ported from s2-hdr's proxy.
//
// Only used when the app is built with VITE_AUTH_PROXY (see src/services/cdseLogin.ts). A purely
// static deployment doesn't need this file at all and falls back to client-credentials login.
//
// CDSE's Keycloak rejects browser requests from origins it doesn't know (403 "Invalid origin")
// on the device, token and logout endpoints, so the page talks to these routes instead and the
// Worker calls Keycloak server-side. It holds no secret and stores nothing itself.
//
// The refresh token never reaches page scripts: the Worker keeps it in an HttpOnly, Secure,
// SameSite=Strict cookie scoped to /cdse-auth/, and the page only ever holds access tokens.
// A second, readable cookie (`tsb_li=1`, no token in it) tells the page there is a session to
// resume.
//
// Routes (POST, form body, same origin or ALLOWED_ORIGINS, only CDSE's default openEO client id):
//   /cdse-auth/device   start a device login              -> Keycloak's device response
//   /cdse-auth/token    poll with device_code + verifier  -> access token; sets the cookies
//   /cdse-auth/refresh  new access token from the cookie  -> access token; rotates the cookie
//   /cdse-auth/logout   end the CDSE session, clear the cookies
// Everything outside /cdse-auth/ is the static site (run_worker_first in wrangler.jsonc).

const KEYCLOAK = 'https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect'
const DEVICE_URL = `${KEYCLOAK}/auth/device`
const TOKEN_URL = `${KEYCLOAK}/token`
const LOGOUT_URL = `${KEYCLOAK}/logout`
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
// CDSE's default openEO client (GET /credentials/oidc on openeo.dataspace.copernicus.eu). Its tokens
// are accepted by the Sentinel Hub APIs too (Statistical, Configuration).
export const DEFAULT_CLIENT_ID = 'sh-b1c3a958-52d4-40fe-a333-153595d1c71e'
export const PREFIX = '/cdse-auth/'
const MAX_BODY = 16 * 1024
// Offline refresh tokens report refresh_expires_in = 0 (no expiry): keep the cookie this long.
const DEFAULT_SESSION_S = 30 * 24 * 3600

export interface Env {
  ASSETS?: { fetch(request: Request): Promise<Response> }
  /** Comma-separated extra origins allowed to call the proxy; the site's own origin always is. */
  ALLOWED_ORIGINS?: string
  CLIENT_ID?: string
}

type KcBody = Record<string, unknown> & { error?: string }

const json = (status: number, body: unknown, cookies: string[] = []): Response => {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  for (const c of cookies) headers.append('Set-Cookie', c)
  return new Response(body == null ? null : JSON.stringify(body), { status, headers })
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return null
}

/** Cookie names and attributes; `__Secure-` and `Secure` need https (not plain-http dev). */
function cookieJar(url: URL) {
  const secure = url.protocol === 'https:'
  const rt = secure ? '__Secure-tsb_rt' : 'tsb_rt'
  const attrs = (path: string, httpOnly: boolean) =>
    `Path=${path}; SameSite=Strict${secure ? '; Secure' : ''}${httpOnly ? '; HttpOnly' : ''}`
  return {
    rt,
    set(refreshToken: string, maxAge: number) {
      return [
        `${rt}=${refreshToken}; Max-Age=${maxAge}; ${attrs(PREFIX, true)}`,
        `tsb_li=1; Max-Age=${maxAge}; ${attrs('/', false)}`,
      ]
    },
    clear() {
      return [`${rt}=; Max-Age=0; ${attrs(PREFIX, true)}`, `tsb_li=; Max-Age=0; ${attrs('/', false)}`]
    },
  }
}

async function keycloak(url: string, params: Record<string, string>): Promise<{ status: number; body: KcBody }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params),
  })
  const body = (await res.json().catch(() => ({}))) as KcBody
  return { status: res.status, body }
}

/** Token response for the page: the refresh token goes into the cookie instead. */
function tokenReply({ status, body }: { status: number; body: KcBody }, jar: ReturnType<typeof cookieJar>): Response {
  if (status !== 200) return json(status, body, body.error === 'invalid_grant' ? jar.clear() : [])
  const { refresh_token: rt, refresh_expires_in: rtExpires, ...rest } = body
  if (typeof rt !== 'string' || !rt) return json(502, { error: 'no_refresh_token' })
  const maxAge = typeof rtExpires === 'number' && rtExpires > 0 ? rtExpires : DEFAULT_SESSION_S
  return json(200, rest, jar.set(rt, maxAge))
}

export default {
  async fetch(request: Request, env: Env = {}): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith(PREFIX)) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 })
    }
    // Browsers send Origin on every POST; requiring a known one blocks other sites (CSRF) and
    // casual reuse of the proxy. (A non-browser caller can fake it, but gains nothing it
    // couldn't get from CDSE directly.)
    const origin = request.headers.get('Origin')
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    if (!origin || (origin !== url.origin && !allowed.includes(origin))) return json(403, { error: 'origin_not_allowed' })
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    if (!(request.headers.get('Content-Type') ?? '').startsWith('application/x-www-form-urlencoded')) {
      return json(415, { error: 'form_body_required' })
    }
    const text = await request.text()
    if (text.length > MAX_BODY) return json(413, { error: 'body_too_large' })
    const form = new URLSearchParams(text)
    const clientId = env.CLIENT_ID || DEFAULT_CLIENT_ID
    if (form.get('client_id') !== clientId) return json(400, { error: 'unknown_client' })

    const jar = cookieJar(url)
    const route = url.pathname.slice(PREFIX.length)

    if (route === 'device') {
      const r = await keycloak(DEVICE_URL, {
        client_id: clientId,
        scope: form.get('scope') ?? 'openid',
        code_challenge: form.get('code_challenge') ?? '',
        code_challenge_method: 'S256',
      })
      return json(r.status, r.body)
    }
    if (route === 'token') {
      return tokenReply(await keycloak(TOKEN_URL, {
        grant_type: DEVICE_GRANT,
        client_id: clientId,
        device_code: form.get('device_code') ?? '',
        code_verifier: form.get('code_verifier') ?? '',
      }), jar)
    }
    if (route === 'refresh') {
      const rt = readCookie(request, jar.rt)
      // 400 like Keycloak's own invalid_grant (and a 401 to a request with a body trips up undici
      // in the dev server's request forwarding)
      if (!rt) return json(400, { error: 'invalid_grant', error_description: 'no session' })
      return tokenReply(await keycloak(TOKEN_URL, { grant_type: 'refresh_token', client_id: clientId, refresh_token: rt }), jar)
    }
    if (route === 'logout') {
      const rt = readCookie(request, jar.rt)
      if (rt) await keycloak(LOGOUT_URL, { client_id: clientId, refresh_token: rt }).catch(() => {})
      return json(204, null, jar.clear())
    }
    return json(404, { error: 'not_found' })
  },
}
