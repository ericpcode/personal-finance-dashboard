/**
 * Net worth history ranges. "All" is the most the API allows (731 days between
 * from and to); the API leaves out days before the first snapshot, so that
 * shows the whole history for now.
 */
export const RANGES = [
  { key: '30d', label: '30 days', days: 30 },
  { key: '90d', label: '90 days', days: 90 },
  { key: '1y', label: '1 year', days: 365 },
  {
    key: 'all',
    label: 'All (up to 2 years)',
    description: 'All history, up to 731 days, the most the API returns',
    days: 731,
  },
] as const

export type RangeKey = (typeof RANGES)[number]['key']
export const DEFAULT_RANGE: RangeKey = '90d'
