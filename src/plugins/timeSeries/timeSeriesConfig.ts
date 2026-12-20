import { DATA_SOURCES } from '../../config/datasources'

/**
 * How the y-axis range is chosen:
 * - `robust` — derived from the data with outliers fenced off (see computeRobustRange)
 * - `auto`   — uPlot's own min/max autoscale
 * - `manual` — fixed to yMin/yMax
 */
export type YMode = 'robust' | 'auto' | 'manual'

export const Y_MODES: { value: YMode; label: string }[] = [
  { value: 'robust', label: 'Robust (ignore outliers)' },
  { value: 'auto', label: 'Auto (fit all data)' },
  { value: 'manual', label: 'Manual' },
]

/** Sentinel-2 L2A scene classification (SCL) classes, in band-value order. */
export const SCL_CLASSES: { value: number; label: string }[] = [
  { value: 0, label: 'No data' },
  { value: 1, label: 'Saturated / defective' },
  { value: 2, label: 'Dark area pixels' },
  { value: 3, label: 'Cloud shadows' },
  { value: 4, label: 'Vegetation' },
  { value: 5, label: 'Not vegetated' },
  { value: 6, label: 'Water' },
  { value: 7, label: 'Unclassified' },
  { value: 8, label: 'Cloud (medium probability)' },
  { value: 9, label: 'Cloud (high probability)' },
  { value: 10, label: 'Thin cirrus' },
  { value: 11, label: 'Snow / ice' },
]

/** Classes kept by default when cloud masking is on. */
export const DEFAULT_VALID_SCL = [2, 4, 5, 6]

export interface TimeSeriesConfig {
  dataSourceId: string
  maskClouds: boolean
  /** SCL classes treated as valid observations when maskClouds is on. */
  validSclClasses: number[]
  yMode: YMode
  yMin: number | null
  yMax: number | null
}

export const DEFAULT_TIME_SERIES_CONFIG: TimeSeriesConfig = {
  dataSourceId: DATA_SOURCES[0].id,
  maskClouds: true,
  validSclClasses: DEFAULT_VALID_SCL,
  yMode: 'robust',
  yMin: null,
  yMax: null,
}
