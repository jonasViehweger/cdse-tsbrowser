// "Log in with GitHub": the GitHub App's user login, run by the Worker routes in
// worker/github-auth.ts. Builds without VITE_GITHUB_AUTH (plain static hosting) don't offer it and
// only take personal access tokens.
//
// The page only ever holds the access token (in memory). The refresh token lives in an HttpOnly
// cookie that only the Worker reads; the readable `tsb_gh` cookie says there's a session to resume.

const PROXY = (import.meta.env.VITE_GITHUB_AUTH ?? '').replace(/\/$/, '')
const CHANNEL = 'tsb-gh-auth'

/** Whether this build was deployed with the GitHub login routes. */
export const githubLoginAvailable = PROXY !== ''

export const hasGithubSession = () => githubLoginAvailable && /(?:^|;\s*)tsb_gh=1(?:;|$)/.test(document.cookie)

export interface GithubToken {
  access_token: string
  /** Seconds; null when the app's tokens don't expire. */
  expires_in: number | null
}

export class GithubLoginError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
    this.name = 'GithubLoginError'
  }
}

const RESULTS: Record<string, string> = {
  denied: 'GitHub login was cancelled.',
  failed: 'GitHub login failed. Please try again.',
  state: 'The GitHub login expired or was started in another window. Please try again.',
  unavailable: 'Logging in with GitHub is not set up on this server. You can still connect a personal access token.',
  requested: 'An owner of the organization has to approve the app before it can access its repositories. GitHub has sent them your request.',
  no_session: 'Your GitHub login has expired. Please log in again.',
}

/** What to tell the user about a `gh_auth` result code from the Worker. */
export const loginResultMessage = (code: string) => RESULTS[code] ?? `GitHub login failed (${code}).`

async function post<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${PROXY}/${path}`, { method: 'POST' })
  } catch {
    throw new GithubLoginError('Could not reach the login server — check your connection.', 'network')
  }
  const body = await res.json().catch(() => ({})) as { error?: string }
  if (!res.ok) {
    const code = body.error ?? `http_${res.status}`
    throw new GithubLoginError(loginResultMessage(code), code)
  }
  return body as T
}

/**
 * The session's access token; the Worker refreshes it when it is about to expire. Refresh tokens
 * are single-use, so tabs take turns: the second one then gets the token the first one fetched.
 */
export async function fetchGithubToken(): Promise<GithubToken> {
  const run = () => post<GithubToken>('token')
  if (typeof navigator === 'undefined' || !navigator.locks) return run()
  return await navigator.locks.request('tsb-gh-token', run) as GithubToken
}

/** Revoke the access token and clear the cookies (best effort). */
export const logoutGithub = () => post('logout').catch(() => {})

/**
 * Log in, or install the app on more repositories, in a popup, so the page itself (open dialogs,
 * the labelling form) stays as it is. Resolves once GitHub is done, with a session cookie in place;
 * rejects with a GithubLoginError when it wasn't completed, or when `signal` aborts.
 *
 * Where popups are blocked, the whole page goes to GitHub instead and comes back here; the promise
 * then never settles.
 */
export function githubPopup(kind: 'login' | 'install', signal?: AbortSignal): Promise<void> {
  const target = (ret: string) => `${PROXY}/${kind}?return=${encodeURIComponent(ret)}`
  // Before opening, so a fast popup can't report back to nobody.
  const channel = new BroadcastChannel(CHANNEL)
  const popup = window.open(target(`${PROXY}/done`), CHANNEL, 'popup,width=640,height=760')
  if (!popup) {
    channel.close()
    window.location.assign(target(window.location.pathname + window.location.search))
    return new Promise(() => {})
  }
  return new Promise((resolve, reject) => {
    const finish = () => {
      channel.close()
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      finish()
      try { popup.close() } catch { /* already gone, or no longer ours */ }
      reject(new GithubLoginError('GitHub login was cancelled.', 'cancelled'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    channel.onmessage = (e: MessageEvent<{ result?: string | null }>) => {
      finish()
      const result = e.data?.result
      if (result) reject(new GithubLoginError(loginResultMessage(result), result))
      else resolve()
    }
  })
}
