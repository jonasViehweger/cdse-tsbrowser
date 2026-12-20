/**
 * GitHub Contents API access for campaign files.
 *
 * A campaign lives as a single GeoJSON file in a repository, and that one file
 * is both the schema and the labelling results. Reads go through the Contents
 * API so the same request yields the blob sha, which is what the write path
 * needs for optimistic concurrency — the sha is the only thing standing between
 * two labellers and a silently overwritten commit.
 *
 * Both endpoints send permissive CORS headers, so no proxy is involved.
 */

import type { GithubSource } from '../types/campaign'

const API_BASE = 'https://api.github.com'
const API_VERSION = '2022-11-28'

/** Contents API refuses to inline a file above this size; the blob API handles it. */
const CONTENTS_INLINE_LIMIT = 1024 * 1024

/**
 * Base64 payload above which a write goes the long way round.
 *
 * The Contents API is a convenience wrapper over a blob-tree-commit-ref
 * sequence, and it stops answering once the encoded body gets large — a
 * multi-megabyte PUT comes back as a bare 404, indistinguishable from a
 * repository that isn't there. The Git Data API has no such ceiling.
 */
const CONTENTS_WRITE_LIMIT = 1024 * 1024

export type GithubErrorKind =
  | 'auth'
  | 'notfound'
  | 'conflict'
  | 'invalid'
  | 'ratelimit'
  | 'network'
  | 'other'

export class GithubError extends Error {
  constructor(
    message: string,
    readonly kind: GithubErrorKind,
    readonly status = 0,
  ) {
    super(message)
    this.name = 'GithubError'
  }
}

// ── Source specs ─────────────────────────────────────────────────────────────
//
// Wire format: owner/repo[@ref]:path
//
// The path is split off at the *first* colon, which works because git refs
// cannot contain a colon while paths (rarely) can contain an '@'.

/** Parse `owner/repo[@ref]:path`. Returns null when the spec is malformed. */
export function parseSourceSpec(spec: string): GithubSource | null {
  const trimmed = spec.trim()
  const colon = trimmed.indexOf(':')
  if (colon < 0) return null

  const repoPart = trimmed.slice(0, colon)
  const path = trimmed.slice(colon + 1).replace(/^\/+/, '')
  if (!path) return null

  const at = repoPart.indexOf('@')
  const ownerRepo = at < 0 ? repoPart : repoPart.slice(0, at)
  const ref = at < 0 ? undefined : repoPart.slice(at + 1) || undefined

  const [owner, repo, ...rest] = ownerRepo.split('/')
  if (!owner || !repo || rest.length > 0) return null

  return { owner, repo, path, ...(ref ? { ref } : {}) }
}

/** Inverse of {@link parseSourceSpec}. The blob sha is local state and is never included. */
export function formatSourceSpec(src: GithubSource): string {
  const ref = src.ref ? `@${src.ref}` : ''
  return `${src.owner}/${src.repo}${ref}:${src.path}`
}

/** Browser URL for a source, for "view on GitHub" links. */
export function sourceWebUrl(src: GithubSource): string {
  return `https://github.com/${src.owner}/${src.repo}/blob/${src.ref ?? 'HEAD'}/${src.path}`
}

// ── Base64 (UTF-8 safe) ──────────────────────────────────────────────────────

function decodeBase64(b64: string): string {
  const binary = atob(b64.replace(/\s/g, ''))
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  // Chunked so a large campaign doesn't blow the argument limit of fromCharCode
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

// ── Requests ─────────────────────────────────────────────────────────────────

function headers(token?: string, accept = 'application/vnd.github+json'): HeadersInit {
  const h: Record<string, string> = {
    Accept: accept,
    'X-GitHub-Api-Version': API_VERSION,
  }
  if (token) h.Authorization = `Bearer ${token}`
  return h
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch {
    throw new GithubError('Could not reach GitHub — check your connection.', 'network')
  }
}

/** Append GitHub's own wording, so the real cause survives our paraphrase. */
function withDetail(message: string, detail: string): string {
  return detail ? `${message} GitHub said: ${detail}` : message
}

/** Turn a failed response into a GithubError with a message worth showing a user. */
async function toError(res: Response, where: string, authed: boolean): Promise<GithubError> {
  let detail = ''
  try {
    const body = await res.json() as { message?: string }
    detail = body.message ?? ''
  } catch { /* non-JSON error body */ }

  if (res.status === 401) {
    return new GithubError('GitHub rejected the login or token — it may have expired, or the token is mistyped.', 'auth', 401)
  }
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset'))
    const mins = reset ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60000)) : null
    return new GithubError(
      authed
        ? `GitHub rate limit reached${mins ? `; retry in ~${mins} min` : ''}.`
        : `GitHub rate limit reached for unauthenticated requests${mins ? `; retry in ~${mins} min` : ''}. Logging in to GitHub raises the limit substantially.`,
      'ratelimit',
      403,
    )
  }
  // Fine-grained tokens get told what they were missing, in a header. It is the
  // only thing that separates "no write access" from "no such repository",
  // because GitHub deliberately answers both with 404.
  const needed = res.headers.get('x-accepted-github-permissions')
  const permissionHint = needed ? ` The token needs: ${needed}.` : ''

  if (res.status === 403) {
    return new GithubError(
      (detail || 'GitHub denied the request — you, or your token, may lack write access to this repository.') + permissionHint,
      'auth',
      403,
    )
  }
  if (res.status === 404) {
    // On a write this is more often a token without Contents write access than
    // a wrong path — GitHub says 404 rather than 403 so as not to confirm that
    // a repository the caller can't write to exists at all.
    return new GithubError(
      withDetail(
        authed
          ? `Not found: ${where}. Check the path and branch, and that you can write to this repository: when logged in with GitHub, the app has to be installed on it; a token needs Contents: read and write.${permissionHint}`
          : `Not found: ${where}. If the repository is private, log in to GitHub first.`,
        detail,
      ),
      'notfound',
      404,
    )
  }
  if (res.status === 409) {
    return new GithubError(
      withDetail('The file changed on GitHub since it was last pulled.', detail),
      'conflict',
      409,
    )
  }
  if (res.status === 422) {
    // Validation, not concurrency: a missing sha, a ref GitHub won't accept, a
    // file too large for this endpoint. GitHub says which; repeating its words
    // beats guessing, because every guess here sends the user somewhere wrong.
    return new GithubError(
      withDetail('GitHub rejected the request.', detail),
      'invalid',
      422,
    )
  }
  return new GithubError(detail || `GitHub request failed (HTTP ${res.status}).`, 'other', res.status)
}

function fileLabel(src: GithubSource): string {
  return `${src.owner}/${src.repo}/${src.path}`
}

export interface FetchedFile {
  text: string
  /** Blob sha — pass back on write to detect a concurrent change. */
  sha: string
}

/**
 * Fetch a campaign file's contents.
 *
 * Files over 1 MB come back from the Contents API with an empty body and
 * `encoding: 'none'`, so those fall through to the blob API, which serves up to
 * 100 MB. A campaign with a few thousand points lands in that second case.
 */
export async function fetchCampaignFile(src: GithubSource, token?: string): Promise<FetchedFile> {
  const query = src.ref ? `?ref=${encodeURIComponent(src.ref)}` : ''
  const url = `${API_BASE}/repos/${src.owner}/${src.repo}/contents/${encodePath(src.path)}${query}`

  const res = await request(url, { headers: headers(token) })
  if (!res.ok) throw await toError(res, fileLabel(src), !!token)

  const body = await res.json() as {
    type?: string
    content?: string
    encoding?: string
    sha: string
    size?: number
  }

  if (body.type && body.type !== 'file') {
    throw new GithubError(`${src.path} is a ${body.type}, not a file.`, 'other', res.status)
  }

  if (body.encoding === 'base64' && body.content) {
    return { text: decodeBase64(body.content), sha: body.sha }
  }

  // Too large to inline (or served without content) — fetch the raw blob.
  if (body.encoding === 'none' || !body.content || (body.size ?? 0) > CONTENTS_INLINE_LIMIT) {
    const blobUrl = `${API_BASE}/repos/${src.owner}/${src.repo}/git/blobs/${body.sha}`
    const blobRes = await request(blobUrl, { headers: headers(token, 'application/vnd.github.raw') })
    if (!blobRes.ok) throw await toError(blobRes, fileLabel(src), !!token)
    return { text: await blobRes.text(), sha: body.sha }
  }

  throw new GithubError(`Unexpected encoding "${body.encoding}" for ${src.path}.`, 'other', res.status)
}

/**
 * Write a campaign file back.
 *
 * `src.sha` must be the sha from the last fetch: GitHub rejects the write when
 * the file has moved on since, which surfaces as a `conflict` error rather than
 * a lost commit. Omit it only when creating the file for the first time.
 *
 * A campaign of a few thousand labelled points outgrows the Contents API write
 * path, so those commits are assembled by hand through the Git Data API — see
 * {@link CONTENTS_WRITE_LIMIT}.
 *
 * Returns the new blob sha.
 */
export async function putCampaignFile(
  src: GithubSource,
  text: string,
  message: string,
  token: string,
): Promise<string> {
  const content = encodeBase64(text)
  if (content.length > CONTENTS_WRITE_LIMIT) {
    return commitViaGitData(src, content, message, token)
  }

  const url = `${API_BASE}/repos/${src.owner}/${src.repo}/contents/${encodePath(src.path)}`

  const res = await request(url, {
    method: 'PUT',
    headers: { ...headers(token) as Record<string, string>, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      content,
      ...(src.sha ? { sha: src.sha } : {}),
      ...(src.ref ? { branch: src.ref } : {}),
    }),
  })

  if (!res.ok) throw await toError(res, fileLabel(src), true)

  const body = await res.json() as { content?: { sha?: string } }
  const sha = body.content?.sha
  if (!sha) throw new GithubError('GitHub accepted the commit but returned no sha.', 'other', res.status)
  return sha
}

// ── Git Data API write path ──────────────────────────────────────────────────

async function getJson<T>(url: string, token: string, where: string): Promise<T> {
  const res = await request(url, { headers: headers(token) })
  if (!res.ok) throw await toError(res, where, true)
  return await res.json() as T
}

async function sendJson<T>(
  url: string,
  token: string,
  body: unknown,
  where: string,
  method = 'POST',
): Promise<T> {
  const res = await request(url, {
    method,
    headers: { ...headers(token) as Record<string, string>, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await toError(res, where, true)
  return await res.json() as T
}

/** Blob sha currently at the path on a ref, or null when the file isn't there yet. */
async function remoteBlobSha(src: GithubSource, ref: string, token: string): Promise<string | null> {
  const url = `${API_BASE}/repos/${src.owner}/${src.repo}/contents/${encodePath(src.path)}?ref=${encodeURIComponent(ref)}`
  const res = await request(url, { headers: headers(token) })
  if (res.status === 404) return null
  if (!res.ok) throw await toError(res, fileLabel(src), true)
  const body = await res.json() as { sha?: string }
  return body.sha ?? null
}

/**
 * Commit one file by building the objects the Contents API would have built:
 * blob, tree on top of the branch head, commit, then move the branch.
 *
 * The concurrency guarantee is kept by hand — the Contents API gets it from the
 * `sha` field, here it is a read of the current blob sha before anything is
 * written. Returns the new blob sha, as the Contents path does.
 */
async function commitViaGitData(
  src: GithubSource,
  content: string,
  message: string,
  token: string,
): Promise<string> {
  const repoUrl = `${API_BASE}/repos/${src.owner}/${src.repo}`
  const branch = src.ref ?? await fetchDefaultBranch(src, token)
  const branchLabel = `branch ${branch} of ${src.owner}/${src.repo}`

  const current = await remoteBlobSha(src, branch, token)
  if (src.sha && current && current !== src.sha) {
    throw new GithubError('The file changed on GitHub since it was last pulled.', 'conflict', 409)
  }

  // Refs keep their slashes; only the segments need escaping.
  const ref = await getJson<{ object: { sha: string } }>(
    `${repoUrl}/git/ref/heads/${encodePath(branch)}`, token, branchLabel,
  )
  const head = ref.object.sha

  const headCommit = await getJson<{ tree: { sha: string } }>(
    `${repoUrl}/git/commits/${head}`, token, branchLabel,
  )

  const blob = await sendJson<{ sha: string }>(
    `${repoUrl}/git/blobs`, token, { content, encoding: 'base64' }, fileLabel(src),
  )

  const tree = await sendJson<{ sha: string }>(
    `${repoUrl}/git/trees`, token,
    {
      base_tree: headCommit.tree.sha,
      tree: [{ path: src.path, mode: '100644', type: 'blob', sha: blob.sha }],
    },
    fileLabel(src),
  )

  const commit = await sendJson<{ sha: string }>(
    `${repoUrl}/git/commits`, token,
    { message, tree: tree.sha, parents: [head] },
    fileLabel(src),
  )

  try {
    await sendJson(
      `${repoUrl}/git/refs/heads/${encodePath(branch)}`, token,
      { sha: commit.sha }, branchLabel, 'PATCH',
    )
  } catch (e) {
    // Not a fast-forward: someone committed to the branch while this one was
    // being assembled, which is the same story as a stale blob sha.
    if (e instanceof GithubError && e.status === 422) {
      throw new GithubError(
        `The ${branch} branch moved on while pushing. Pull first, then push again.`,
        'conflict',
        409,
      )
    }
    throw e
  }

  return blob.sha
}

/** Validate a token and return the account login it belongs to. */
export async function fetchLogin(token: string): Promise<string> {
  const res = await request(`${API_BASE}/user`, { headers: headers(token) })
  if (!res.ok) {
    if (res.status === 401) throw new GithubError('GitHub rejected the token — it may be expired or mistyped.', 'auth', 401)
    throw new GithubError(`Could not verify the token (HTTP ${res.status}).`, 'other', res.status)
  }
  const body = await res.json() as { login?: string }
  if (!body.login) throw new GithubError('GitHub returned no account for this token.', 'other', res.status)
  return body.login
}

/** Percent-encode each path segment, leaving the separators intact. */
function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

// ── Browsing a repository ────────────────────────────────────────────────────
//
// Typing `owner/repo@ref:path` by hand means transcribing three things GitHub
// never shows together. These let the UI ask the repository what it has instead.

export interface RepoRef {
  owner: string
  repo: string
}

/** Everything after `/blob/` or `/tree/` in a GitHub URL: a ref and a path, run together. */
export interface ParsedRepoInput extends RepoRef {
  /**
   * Unsplit `<ref>/<path>` tail, when the input was a file or tree URL.
   * Refs contain slashes, so this can only be split against the real ref list —
   * see {@link resolveRefAndPath}.
   */
  rest?: string
}

/**
 * Accept whatever the user has to hand: `owner/repo`, a repo URL, or the blob /
 * tree / raw URL straight out of the address bar.
 */
export function parseRepoInput(input: string): ParsedRepoInput | null {
  let s = input.trim()
  if (!s) return null

  s = s.replace(/^(https?:\/\/)?(www\.)?(github\.com|raw\.githubusercontent\.com)\//i, '')
  s = s.replace(/^\/+/, '').replace(/\.git$/, '')

  const segs = s.split('/').filter(Boolean)
  if (segs.length < 2) return null

  const [owner, repo, ...tail] = segs
  // github.com/owner/repo/blob/<ref>/<path>, /tree/<ref>/<path>, or the raw host
  // which omits the marker entirely: raw.githubusercontent.com/owner/repo/<ref>/<path>
  const rest = (tail[0] === 'blob' || tail[0] === 'tree' ? tail.slice(1) : tail).join('/')

  return { owner, repo, ...(rest ? { rest } : {}) }
}

/**
 * Split a `<ref>/<path>` tail using the repository's actual refs.
 *
 * `feat/labels/campaigns/a.geojson` is ambiguous on its own — `feat` and
 * `feat/labels` are both plausible branches — so the longest real ref wins.
 * A 40-hex leading segment is a commit sha and needs no lookup.
 */
export function resolveRefAndPath(rest: string, refs: string[]): { ref: string; path: string } | null {
  const trimmed = rest.replace(/^\/+/, '')
  if (!trimmed) return null

  const firstSeg = trimmed.split('/')[0]
  if (/^[0-9a-f]{40}$/i.test(firstSeg)) {
    return { ref: firstSeg, path: trimmed.slice(firstSeg.length + 1) }
  }

  for (const ref of [...refs].sort((a, b) => b.length - a.length)) {
    if (trimmed === ref) return { ref, path: '' }
    if (trimmed.startsWith(`${ref}/`)) return { ref, path: trimmed.slice(ref.length + 1) }
  }
  return null
}

/** The repository's default branch — what a ref-less source resolves to. */
export async function fetchDefaultBranch({ owner, repo }: RepoRef, token?: string): Promise<string> {
  const res = await request(`${API_BASE}/repos/${owner}/${repo}`, { headers: headers(token) })
  if (!res.ok) throw await toError(res, `${owner}/${repo}`, !!token)
  const body = await res.json() as { default_branch?: string }
  return body.default_branch ?? 'main'
}

/** Branch names, newest-activity first as GitHub returns them (max 100). */
export async function listBranches({ owner, repo }: RepoRef, token?: string): Promise<string[]> {
  const res = await request(
    `${API_BASE}/repos/${owner}/${repo}/branches?per_page=100`,
    { headers: headers(token) },
  )
  if (!res.ok) throw await toError(res, `${owner}/${repo}`, !!token)
  const body = await res.json() as { name: string }[]
  return body.map(b => b.name)
}

export interface RepoFiles {
  paths: string[]
  /**
   * GitHub caps a recursive tree response; when it trips, the listing is partial
   * and the UI has to offer manual entry as well.
   */
  truncated: boolean
}

/**
 * Candidate campaign files on a ref.
 *
 * `.geojson` is what a campaign export produces, so when the repo has any, they
 * are the whole list — otherwise a code repository drowns the picker in
 * package.json and tsconfig.json. Plain `.json` is only offered as a fallback,
 * for campaigns saved under that extension.
 */
export async function listCampaignFiles(
  { owner, repo }: RepoRef,
  ref: string,
  token?: string,
): Promise<RepoFiles> {
  // The ref goes in the path unencoded — slashes in branch names are part of it.
  const res = await request(
    `${API_BASE}/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`,
    { headers: headers(token) },
  )
  if (!res.ok) throw await toError(res, `${owner}/${repo}@${ref}`, !!token)

  const body = await res.json() as {
    tree?: { path: string; type: string }[]
    truncated?: boolean
  }

  const blobs = (body.tree ?? []).filter(e => e.type === 'blob').map(e => e.path)
  const geojson = blobs.filter(p => /\.geojson$/i.test(p))
  const paths = (geojson.length ? geojson : blobs.filter(p => /\.json$/i.test(p)))
    .sort((a, b) => a.localeCompare(b))

  return { paths, truncated: !!body.truncated }
}

// ── Repositories the GitHub App can reach ───────────────────────────────────
//
// With the app's user token, what a user can open is their own access narrowed
// to the repositories the app is installed on. These two endpoints list exactly
// that, grouped by installation (one per account or organization).

export interface AccessibleRepo extends RepoRef {
  private: boolean
  /** Whether the user can push there; undefined when GitHub didn't say. */
  canPush?: boolean
}

/** Pages read per listing, at 100 entries each. Beyond that, typing owner/repo still works. */
const MAX_PAGES = 10

async function paged<T>(url: string, token: string, key: string): Promise<T[]> {
  const out: T[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await request(`${url}${url.includes('?') ? '&' : '?'}per_page=100&page=${page}`, { headers: headers(token) })
    if (!res.ok) throw await toError(res, 'your repositories', true)
    const body = await res.json() as Record<string, unknown> & { total_count?: number }
    const items = (body[key] ?? []) as T[]
    out.push(...items)
    if (items.length < 100 || (body.total_count !== undefined && out.length >= body.total_count)) break
  }
  return out
}

/**
 * Every repository the app's user token can reach. Only works with a GitHub App
 * user token: personal access tokens have no installations.
 */
export async function listAccessibleRepos(token: string): Promise<AccessibleRepo[]> {
  const installations = await paged<{ id: number }>(`${API_BASE}/user/installations`, token, 'installations')
  const perInstallation = await Promise.all(installations.map(i =>
    paged<{ name: string; owner: { login: string }; private: boolean; permissions?: { push?: boolean } }>(
      `${API_BASE}/user/installations/${i.id}/repositories`, token, 'repositories',
    ),
  ))
  const seen = new Set<string>()
  const repos: AccessibleRepo[] = []
  for (const r of perInstallation.flat()) {
    const key = `${r.owner.login}/${r.name}`.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    repos.push({ owner: r.owner.login, repo: r.name, private: r.private, canPush: r.permissions?.push })
  }
  return repos.sort((a, b) => a.owner.localeCompare(b.owner) || a.repo.localeCompare(b.repo))
}
