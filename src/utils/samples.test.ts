import { describe, it, expect } from 'vitest'
import type { CampaignFeature } from '../types/campaign'
import { isComplete, newSamples, pointsFromGeoJSON, pointsFromText, rebaseAdded, renameRecords } from './samples'

const sample = (id: string | number, lon: number, lat = lon, props = {}): CampaignFeature => ({
  type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { sample_id: id as string, ...props },
})
const ids = (features: CampaignFeature[]) => features.map(f => f.properties.sample_id)

describe('isComplete', () => {
  const required = { key: 'a', label: 'A', type: 'text' as const, required: true }
  it('needs all required fields', () => {
    expect(isComplete({ flags: { '2020-01-01': '1' } }, [required])).toBe(false)
    expect(isComplete({ a: 'x' }, [required])).toBe(true)
  })
  it('takes any label if none are required, but not what came with the point', () => {
    const plot = { key: 'plot', label: 'Plot', type: 'display' as const }
    expect(isComplete(undefined, [plot])).toBe(false)
    expect(isComplete({ plot: 7 }, [plot])).toBe(false)
    expect(isComplete({ plot: 7, flags: {} }, [plot])).toBe(true)
  })
})

describe('reading points', () => {
  it('takes ids and properties from GeoJSON and counts what is no valid point', () => {
    const { points, unreadable } = pointsFromGeoJSON({ type: 'FeatureCollection', features: [
      sample(0, 1, 2, { plot: 'x' }),
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: {} },
      { type: 'Feature', geometry: { type: 'Point', coordinates: [500000, 5400000] }, properties: null },
      { type: 'Feature', geometry: null, properties: null },
    ] })
    expect(points).toEqual([{ lon: 1, lat: 2, id: 0, properties: { plot: 'x' } }])
    expect(unreadable).toBe(3)
  })
  it('rejects other JSON', () => {
    expect(() => pointsFromGeoJSON([])).toThrow()
    expect(() => pointsFromGeoJSON(null)).toThrow()
  })
  it('reads lat, lon and an optional id per line', () => {
    expect(pointsFromText('47.5, 15\n\n48,16, plot 1\nnonsense\n')).toEqual({
      points: [{ lat: 47.5, lon: 15, id: undefined }, { lat: 48, lon: 16, id: 'plot 1' }], unreadable: 1,
    })
  })
})

describe('newSamples', () => {
  const at = (lon: number, id?: string | number) => ({ lon, lat: 0, id })
  it('continues the ids in use', () => {
    expect(ids(newSamples([at(1), at(2)], []).features)).toEqual([1, 2])
    expect(ids(newSamples([at(5)], [sample(0, 1), sample(9, 2), sample(3, 3)]).features)).toEqual([10])
    expect(ids(newSamples([at(5)], [sample('3', 1)]).features)).toEqual(['4'])
    expect(ids(newSamples([at(5)], [sample('plot_009', 1)]).features)).toEqual(['plot_010'])
    expect(ids(newSamples([at(5)], [sample('north', 1)]).features)).toEqual(['point_1'])
  })
  it('skips points already there, also repeated ones', () => {
    const result = newSamples([at(1), at(2), at(2)], [sample(1, 1, 0)])
    expect(ids(result.features)).toEqual([2])
    expect(result.duplicates).toBe(2)
  })
  it('gives a new id where the given one belongs to another point', () => {
    const result = newSamples([at(2, 1), at(3, 2)], [sample(1, 1, 0)])
    expect(ids(result.features)).toEqual([3, 2])
    expect(result.renumbered).toBe(1)
  })
  it('keeps only properties the form knows', () => {
    const [f] = newSamples([{ lon: 1, lat: 1, properties: { plot: 'x', other: 1 } }], [], [{ key: 'plot', label: '', type: 'display' }]).features
    expect(f.properties).toEqual({ sample_id: 1, plot: 'x' })
  })
})

describe('rebaseAdded', () => {
  it('drops points the file has by now and renumbers ids it uses for others', () => {
    const file = [sample(1, 1), sample(2, 20), sample(3, 30)]
    const { added, renamed } = rebaseAdded(file, [sample(2, 2), sample(9, 30), sample(8, 8)])
    expect(added.map(f => [f.properties.sample_id, f.geometry.coordinates[0]])).toEqual([[10, 2], [8, 8]])
    expect(renameRecords({ 1: { a: 1 }, 2: { a: 2 }, 9: { a: 9 } }, renamed)).toEqual({ 1: { a: 1 }, 10: { a: 2 }, 3: { a: 9 } })
  })
})
