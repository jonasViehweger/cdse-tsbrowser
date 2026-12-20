/**
 * Campaign files from any web address, for people without GitHub access: a
 * public repository's raw file, a gist, Zenodo, a bucket. Read-only — labels
 * stay in this browser until they are downloaded or pushed somewhere.
 *
 * The browser only lets the page read the answer if the server allows it
 * (CORS). Most file hosts do; plain web servers and "share" pages of cloud
 * drives often don't, and the browser doesn't say which it was.
 */

import type { CampaignGeoJSON } from '../types/campaign'

export class CampaignUrlError extends Error {
  constructor(message: string, readonly kind: 'invalid' | 'network' | 'http' | 'format') {
    super(message)
    this.name = 'CampaignUrlError'
  }
}

/**
 * The address to fetch for what the user pasted, or null if it isn't a web
 * address. A file page on github.com becomes its raw file, which is what
 * someone copying from the browser's address bar means.
 */
export function normaliseCampaignUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.hostname === 'github.com') {
    // /owner/repo/blob/<ref and path>; the raw host takes the same "ref/path" string.
    const m = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/)
    if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`
  }
  return url.toString()
}

/** Fetch and parse the JSON at `url` (as given by {@link normaliseCampaignUrl}). */
export async function fetchJsonFromUrl(url: string): Promise<unknown> {
  let res: Response
  try {
    // Revalidate, so a link always shows the file as it is now.
    res = await fetch(url, { cache: 'no-cache' })
  } catch {
    throw new CampaignUrlError(
      `Could not load ${url}. Either it is unreachable, or its server doesn't let other websites read it (CORS) — ` +
      'a raw file link (e.g. "Raw" on GitHub) or a file host usually works.',
      'network',
    )
  }
  if (!res.ok) {
    throw new CampaignUrlError(
      res.status === 404 ? `Nothing found at ${url}.` : `Loading ${url} failed (HTTP ${res.status}).`,
      'http',
    )
  }
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new CampaignUrlError(`${url} is not a JSON file.`, 'format')
  }
}

/** Whether parsed JSON is a campaign file, rather than plain GeoJSON or anything else. */
export function isCampaignFile(json: unknown): json is CampaignGeoJSON {
  const g = json as CampaignGeoJSON | null
  return g?.type === 'FeatureCollection' && Array.isArray(g.features) &&
    typeof g.campaign?.name === 'string' && g.campaign.name !== ''
}

/** Fetch a campaign file; anything else is an error. */
export async function fetchCampaignFromUrl(url: string): Promise<CampaignGeoJSON> {
  const json = await fetchJsonFromUrl(url)
  if (!isCampaignFile(json)) {
    throw new CampaignUrlError(`${url} is not a campaign file: it has no top-level "campaign" with a name.`, 'format')
  }
  return json
}
