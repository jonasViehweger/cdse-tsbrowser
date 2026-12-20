import type { BandName, RawBands } from '../types/api'
import type { DataSource } from '../types/datasource'

function normDiff(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null
  const denom = a + b
  if (denom === 0) return null
  return (a - b) / denom
}

/** Weighted sum of bands; null if any band is null, since null would count as 0. */
function weightedSum(b: RawBands, weights: Partial<Record<BandName, number>>): number | null {
  let sum = 0
  for (const [band, weight] of Object.entries(weights) as [BandName, number][]) {
    const value = b[band]
    if (value === null) return null
    sum += weight * value
  }
  return sum
}

/** A source showing one band as it is. */
function singleBand(band: BandName, label: string): DataSource {
  return {
    id: `S2_${band}`,
    name: `S2 ${band} (${label})`,
    collection: 'sentinel-2-l2a',
    bands: [band],
    compute: b => b[band],
    unit: 'reflectance',
  }
}

export const DATA_SOURCES: DataSource[] = [
  {
    id: 'S2_NDVI',
    name: 'S2 NDVI',
    collection: 'sentinel-2-l2a',
    bands: ['B08', 'B04'],
    compute: b => normDiff(b.B08, b.B04),
    unit: 'NDVI',
  },
  {
    id: 'S2_NDMI',
    name: 'S2 NDMI',
    collection: 'sentinel-2-l2a',
    bands: ['B08', 'B11'],
    compute: b => normDiff(b.B08, b.B11),
    unit: 'NDMI',
  },
  {
    id: 'S2_TCW',
    name: 'S2 Tasseled Cap Wetness',
    collection: 'sentinel-2-l2a',
    bands: ['B02', 'B03', 'B04', 'B08', 'B11', 'B12'],
    compute: b =>
      weightedSum(b, { B02: 0.0315, B03: 0.2021, B04: 0.3102, B08: 0.1594, B11: -0.6806, B12: -0.6109 }),
    unit: 'TCW',
  },
  singleBand('B02', 'Blue'),
  singleBand('B03', 'Green'),
  singleBand('B04', 'Red'),
  singleBand('B05', 'Red Edge'),
  singleBand('B06', 'Red Edge'),
  singleBand('B07', 'Red Edge'),
  singleBand('B08', 'NIR'),
  singleBand('B8A', 'Red Edge'),
  singleBand('B11', 'SWIR'),
  singleBand('B12', 'SWIR'),
]

export function getDataSource(id: string): DataSource | undefined {
  return DATA_SOURCES.find(ds => ds.id === id)
}
