export const BAND_NAMES = ['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12', 'SCL'] as const

export type BandName = typeof BAND_NAMES[number]

export type RawBands = Record<BandName, number | null>

/** date → bands. Bands that were not requested are null. */
export type BandTimeSeries = Record<string, RawBands>

export interface TimeSeriesPoint {
  date: string // ISO date string, e.g. "2020-07-13"
  value: number | null
}
