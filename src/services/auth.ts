import { useAuthStore } from '../stores/auth'
import { deviceLogin, refreshCdseLogin, logoutCdse, hasCdseSession, cdseLoginAvailable, tokenUser, CdseLoginError, type CdseToken, type DeviceCode } from './cdseLogin'

// Two ways to get a token:
//  - client credentials (an OAuth client the user created in their CDSE dashboard): works on any
//    static host, the page calls Keycloak directly.
//  - "Log in with CDSE" (device flow, services/cdseLogin.ts): only in builds with the login proxy.
// At most one is active at a time; getValidToken() hands out tokens from whichever it is.

const TOKEN_ENDPOINT = `${import.meta.env.VITE_AUTH_BASE}/auth/realms/CDSE/protocol/openid-connect/token`

export async function fetchToken(clientId: string, clientSecret: string): Promise<void> {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
  })

  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  if (!response.ok) {
    let message: string
    try {
      const err = await response.json() as { error_description?: string; error?: string }
      message = err.error_description ?? err.error ?? `HTTP ${response.status}`
    } catch {
      message = await response.text().catch(() => `HTTP ${response.status}`)
    }
    throw new Error(message)
  }

  const json = await response.json() as { access_token: string; expires_in: number }
  const authStore = useAuthStore()
  authStore.storeToken(json.access_token, json.expires_in)
}

/** Use client credentials, ending a CDSE login if there was one. */
export async function connectWithCredentials(clientId: string, clientSecret: string, remember: boolean): Promise<void> {
  const authStore = useAuthStore()
  if (authStore.cdseUser !== null) {
    authStore.setCdseUser(null)
    authStore.clearToken()
    await logoutCdse()
  }
  authStore.setCredentials(clientId, clientSecret)
  await fetchToken(clientId, clientSecret)
  if (remember) authStore.savePersisted()
  else authStore.clearPersisted()
}

function acceptCdseToken(tok: CdseToken) {
  const authStore = useAuthStore()
  authStore.storeToken(tok.access_token, tok.expires_in)
  authStore.setCdseUser(tokenUser(tok))
}

/** Interactive "Log in with CDSE". Replaces client credentials, including remembered ones. */
export async function loginWithCdse(opts: { show: (d: DeviceCode) => void; signal?: AbortSignal }): Promise<void> {
  const tok = await deviceLogin(opts)
  const authStore = useAuthStore()
  authStore.setCredentials('', '')
  authStore.clearPersisted()
  acceptCdseToken(tok)
}

/** Restore a CDSE login from its session cookie. Resolves to whether that worked. */
export async function resumeCdseSession(): Promise<boolean> {
  if (!hasCdseSession()) return false
  try {
    acceptCdseToken(await refreshCdseLogin())
    return true
  } catch {
    return false // expired or revoked (the proxy cleared the cookies), or offline
  }
}

/** Forget whichever login is active. */
export async function disconnect(): Promise<void> {
  const authStore = useAuthStore()
  const wasCdse = authStore.cdseUser !== null
  authStore.clearToken()
  authStore.setCdseUser(null)
  authStore.setCredentials('', '')
  authStore.clearPersisted()
  if (wasCdse) await logoutCdse()
}

async function renew(): Promise<void> {
  const authStore = useAuthStore()
  if (authStore.cdseUser !== null) {
    try {
      acceptCdseToken(await refreshCdseLogin())
    } catch (e) {
      if (e instanceof CdseLoginError && e.code === 'invalid_grant') {
        authStore.setCdseUser(null)
        authStore.clearToken()
        throw new Error('Your CDSE login has expired. Please click "Log in" in the top right and log in again.')
      }
      throw e
    }
    return
  }

  if (!authStore.clientId || !authStore.clientSecret) {
    throw new Error(cdseLoginAvailable
      ? 'Not logged in. Please click "Log in" in the top right.'
      : 'No credentials configured. Please click "Log in" in the top right and enter your CDSE credentials.')
  }
  await fetchToken(authStore.clientId, authStore.clientSecret)
}

// Many requests can find the token expired at once; they share one renewal. For a CDSE login that
// matters: each refresh rotates the session cookie, so parallel refreshes would race each other.
let renewing: Promise<void> | null = null

export async function getValidToken(): Promise<string> {
  const authStore = useAuthStore()

  if (
    authStore.accessToken &&
    authStore.tokenExpiresAt !== null &&
    Date.now() < authStore.tokenExpiresAt
  ) {
    return authStore.accessToken
  }

  renewing ??= renew().finally(() => { renewing = null })
  await renewing

  if (!authStore.accessToken) {
    throw new Error('Token fetch succeeded but no token was stored.')
  }

  return authStore.accessToken
}
