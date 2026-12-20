import type { CampaignFeature, CampaignField, SampleRecord } from '../types/campaign'
import { parseLatLon, sameCoordinate } from './coordinate'

/** A point to be added to a campaign, before it has been checked against what is there. */
export interface PointCandidate {
  lon: number
  lat: number
  /** Ids are numbers in some campaigns. */
  id?: string | number
  properties?: Record<string, unknown>
}

export interface ParsedPoints {
  points: PointCandidate[]
  /** Entries that aren't points with valid coordinates. */
  unreadable: number
}

// ── Status ────────────────────────────────────────────────────────────────────

/** Whether a sample counts as labelled: all required fields, or anything at all if there are none. */
export function isComplete(record: SampleRecord | undefined, fields: CampaignField[] = []): boolean {
  if (!record) return false
  const required = fields.filter(f => f.required && f.type !== 'display')
  if (required.length > 0) return required.every(f => record[f.key] != null && record[f.key] !== '')
  // Display fields come with the point, so they don't make it labelled.
  const display = new Set(fields.filter(f => f.type === 'display').map(f => f.key))
  const keys = Object.keys(record)
  return keys.length === 0 || keys.some(k => !display.has(k))
}

// ── Reading points ────────────────────────────────────────────────────────────

function isValidPosition(lon: unknown, lat: unknown): boolean {
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon as number) <= 180 && Math.abs(lat as number) <= 90
}

function validId(id: unknown): string | number | undefined {
  if (typeof id === 'number') return Number.isFinite(id) ? id : undefined
  return typeof id === 'string' && id.trim() ? id : undefined
}

/** Points of a GeoJSON FeatureCollection. Throws if it isn't one. */
export function pointsFromGeoJSON(geojson: unknown): ParsedPoints {
  const { type, features } = (geojson ?? {}) as { type?: unknown; features?: unknown }
  if (type !== 'FeatureCollection' || !Array.isArray(features)) throw new Error('Not a GeoJSON FeatureCollection.')

  const points: PointCandidate[] = []
  for (const feat of features) {
    const [lon, lat] = feat?.geometry?.type === 'Point' ? feat.geometry.coordinates ?? [] : []
    if (!isValidPosition(lon, lat)) continue
    const { sample_id, ...properties } = feat.properties ?? {}
    points.push({ lon, lat, id: validId(sample_id) ?? validId(feat.id), properties })
  }
  return { points, unreadable: features.length - points.length }
}

/** One `lat, lon` or `lat, lon, id` per line. */
export function pointsFromText(text: string): ParsedPoints {
  const lines = text.split(/\r?\n/).filter(l => l.trim())
  const points: PointCandidate[] = []
  for (const line of lines) {
    const [lat, lon, ...id] = line.split(',')
    const parsed = parseLatLon(`${lat},${lon}`)
    if (parsed.ok) points.push({ ...parsed.value, id: id.join(',').trim() || undefined })
  }
  return { points, unreadable: lines.length - points.length }
}

// ── Looking up by coordinate ──────────────────────────────────────────────────

/** Finds the feature at a coordinate (see sameCoordinate) without scanning all of them. */
class CoordinateIndex<T> {
  private cells = new Map<string, { at: [number, number]; value: T }[]>()

  private static cell([lon, lat]: readonly [number, number]): [number, number] {
    return [Math.round(lon * 1e6), Math.round(lat * 1e6)]
  }

  add(at: [number, number], value: T) {
    const key = CoordinateIndex.cell(at).join()
    const cell = this.cells.get(key)
    if (cell) cell.push({ at, value })
    else this.cells.set(key, [{ at, value }])
  }

  get(at: [number, number]): T | undefined {
    const [x, y] = CoordinateIndex.cell(at)
    // Two equal coordinates can round to neighbouring cells.
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const hit = this.cells.get(`${x + dx},${y + dy}`)?.find(e => sameCoordinate(e.at, at))
        if (hit) return hit.value
      }
    }
    return undefined
  }
}

// ── Ids ───────────────────────────────────────────────────────────────────────

/** Continues the ids in use: 41 → 42, plot_009 → plot_010. `ids` must hold every one taken. */
function idGenerator(ids: (string | number)[]): () => string | number {
  const used = new Set(ids.map(String))
  const last = ids[ids.length - 1] ?? 0
  const match = /^(.*?)(\d{1,15})$/.exec(String(last))
  const prefix = match ? match[1] : 'point_'
  const width = match && match[2].startsWith('0') ? match[2].length : 0

  let n = 0
  for (const id of used) {
    const digits = id.startsWith(prefix) ? id.slice(prefix.length) : ''
    if (/^\d{1,15}$/.test(digits)) n = Math.max(n, Number(digits))
  }
  return () => {
    let id: string
    do { id = prefix + String(++n).padStart(width, '0') } while (used.has(id))
    used.add(id)
    return typeof last === 'number' && prefix === '' ? Number(id) : id
  }
}

// ── Adding points ─────────────────────────────────────────────────────────────

export interface NewSamples {
  features: CampaignFeature[]
  /** Points left out because there already is one at that coordinate. */
  duplicates: number
  /** Points that got another id because theirs belongs to a different point. */
  renumbered: number
}

/**
 * Turn points into samples of a campaign that has `existing` ones. Of their
 * properties, only flags and those the form has a field for are kept.
 */
export function newSamples(points: PointCandidate[], existing: CampaignFeature[], fields: CampaignField[] = []): NewSamples {
  const at = new CoordinateIndex<true>()
  const ids: (string | number)[] = []
  const used = new Set<string>()
  for (const f of existing) {
    at.add(f.geometry.coordinates, true)
    ids.push(f.properties.sample_id)
    used.add(String(f.properties.sample_id))
  }

  let renumbered = 0
  const kept: { point: PointCandidate; id?: string | number }[] = []
  for (const point of points) {
    const position: [number, number] = [point.lon, point.lat]
    if (at.get(position)) continue
    at.add(position, true)
    let { id } = point
    if (id != null && used.has(String(id))) {
      renumbered++
      id = undefined
    }
    if (id != null) {
      used.add(String(id))
      ids.push(id)
    }
    kept.push({ point, id })
  }

  const nextId = idGenerator(ids)
  const keys = new Set(['flags', ...fields.map(f => f.key)])
  keys.delete('sample_id')
  const features = kept.map(({ point, id }): CampaignFeature => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
    properties: {
      sample_id: (id ?? nextId()) as string,
      ...Object.fromEntries(Object.entries(point.properties ?? {}).filter(([k, v]) => keys.has(k) && v != null)),
    },
  }))
  return { features, duplicates: points.length - features.length, renumbered }
}

/**
 * Fit points added here onto a newer version of the campaign's file, in which
 * someone else may have added the same points, or used the same ids for others.
 *
 * `renamed` maps the ids of ours that changed, so their labels can follow.
 */
export function rebaseAdded(
  file: CampaignFeature[],
  added: CampaignFeature[],
): { added: CampaignFeature[]; renamed: Map<string, string> } {
  const renamed = new Map<string, string>()
  if (!added.length) return { added, renamed }

  const at = new CoordinateIndex<CampaignFeature>()
  const fileIds = new Set<string>()
  for (const f of file) {
    at.add(f.geometry.coordinates, f)
    fileIds.add(String(f.properties.sample_id))
  }
  const nextId = idGenerator([...added, ...file].map(f => f.properties.sample_id))

  const kept: CampaignFeature[] = []
  for (const feat of added) {
    const id = String(feat.properties.sample_id)
    const same = at.get(feat.geometry.coordinates)
    if (same) {
      const theirs = String(same.properties.sample_id)
      if (theirs !== id) renamed.set(id, theirs)
    } else if (fileIds.has(id)) {
      const sample_id = nextId() as string
      renamed.set(id, String(sample_id))
      kept.push({ ...feat, properties: { ...feat.properties, sample_id } })
    } else {
      kept.push(feat)
    }
  }
  return { added: kept, renamed }
}

export function renameRecords(records: Record<string, SampleRecord>, renamed: Map<string, string>): Record<string, SampleRecord> {
  if (!renamed.size) return records
  const entries = Object.entries(records)
  return Object.fromEntries([
    ...entries.filter(([id]) => !renamed.has(id)),
    ...entries.filter(([id]) => renamed.has(id)).map(([id, r]) => [renamed.get(id)!, r] as const),
  ])
}
