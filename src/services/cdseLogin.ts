// "Log in with CDSE": the OAuth device flow (RFC 8628 + PKCE) with CDSE's default openEO client,
// as in s2-hdr. Its access tokens work for the Sentinel Hub APIs this app uses.
//
// Needs the login proxy (worker/auth-proxy.ts) on the same origin, because CDSE's Keycloak rejects
// browser calls from unknown origins. Builds without VITE_AUTH_PROXY (plain static hosting) don't
// offer this login and only use client credentials (services/auth.ts).
//
// The page only ever holds the access token (in memory). The refresh token lives in an HttpOnly
// cookie that only the proxy reads; the readable `tsb_li` cookie says there's a session to resume.

const PROXY = (import.meta.env.VITE_AUTH_PROXY ?? '').replace(/\/$/, '')
const CLIENT_ID = 'sh-b1c3a958-52d4-40fe-a333-153595d1c71e' // must match the proxy's
const SCOPE = 'openid'
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'

/** Whether this build was deployed with the login proxy. */
export const cdseLoginAvailable = PROXY !== ''

export const hasCdseSession = () => cdseLoginAvailable && /(?:^|;\s*)tsb_li=1(?:;|$)/.test(document.cookie)

export interface CdseToken {
  access_token: string
  expires_in: number
  id_token?: string
}

export interface DeviceCode {
  userCode: string
  url: string
  expiresAt: number
}

export class CdseLoginError extends Error {
  constructor(message: string, public code: string) {
    super(message)
    this.name = 'CdseLoginError'
  }
}

async function post<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${PROXY}/${path}`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
  })
  const body = await res.json().catch(() => ({})) as { error?: string; error_description?: string }
  if (!res.ok) throw new CdseLoginError(body.error_description ?? body.error ?? `HTTP ${res.status}`, body.error ?? `http_${res.status}`)
  return body as T
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: b64url(new Uint8Array(digest)) }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  const t = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason) }, { once: true })
})

/** Display name from the token's claims. */
export function tokenUser(tok: CdseToken): string {
  try {
    const c = JSON.parse(atob((tok.id_token ?? tok.access_token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return c.name ?? c.preferred_username ?? c.email ?? 'CDSE user'
  } catch {
    return 'CDSE user'
  }
}

/**
 * Interactive login. `show` is called once CDSE issued a code; the user opens its `url` (the code
 * is filled in) and approves. Resolves with the token when they did; rejects on denial, expiry or
 * `signal` abort.
 */
export async function deviceLogin({ show, signal }: { show: (d: DeviceCode) => void; signal?: AbortSignal }): Promise<CdseToken> {
  const { verifier, challenge } = await pkce()
  const dev = await post<{
    device_code: string; user_code: string; verification_uri: string
    verification_uri_complete?: string; expires_in: number; interval?: number
  }>('device', { scope: SCOPE, code_challenge: challenge, code_challenge_method: 'S256' }, signal)
  const deadline = Date.now() + dev.expires_in * 1000
  show({ userCode: dev.user_code, url: dev.verification_uri_complete ?? dev.verification_uri, expiresAt: deadline })

  let interval = (dev.interval ?? 5) * 1000
  while (Date.now() < deadline) {
    await sleep(interval, signal)
    try {
      return await post<CdseToken>('token', { grant_type: DEVICE_GRANT, device_code: dev.device_code, code_verifier: verifier }, signal)
    } catch (e) {
      const code = e instanceof CdseLoginError ? e.code : ''
      if (code === 'authorization_pending') continue
      if (code === 'slow_down') { interval += 5000; continue }
      if (code === 'access_denied') throw new CdseLoginError('Login was declined on the CDSE page.', code)
      if (code === 'expired_token') break
      throw e
    }
  }
  throw new CdseLoginError('The login code expired. Please start again.', 'expired_token')
}

/** New access token from the session cookie. Rejects with code `invalid_grant` when the session is gone. */
export const refreshCdseLogin = () => post<CdseToken>('refresh', {})

/** End the CDSE session and clear the cookies (best effort). */
export const logoutCdse = () => post('logout', {}).catch(() => {})
