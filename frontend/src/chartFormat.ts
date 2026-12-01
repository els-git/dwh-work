// I27: labels of chart categories and values (pure functions, no chart library).
import type { ChartDateStep, ChartField, ChartPanel, ChartType } from './aiApi'

export const OTHER = '__other__'

export const CHART_COLORS = ['#f28c28', '#4d9de0', '#54c995', '#b28dff', '#ffb454', '#6fd3d3', '#ff6b6b', '#c7d36f']

/** A category of the axis: a date bucket by its step, "other", "empty", or the value itself. */
export function categoryLabel(value: string | null, step: ChartDateStep | null | undefined, language: string,
                              names: { other: string, empty: string }): string {
  if (value === OTHER) {
    return names.other
  }
  if (value === null || value === '') {
    return names.empty
  }
  if (step && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number)
    const date = new Date(Date.UTC(y, m - 1, d))
    switch (step) {
      case 'YEAR':
        return String(y)
      case 'QUARTER':
        return `Q${Math.floor((m - 1) / 3) + 1} ${y}`
      case 'MONTH':
        return date.toLocaleDateString(language, { month: 'short', year: 'numeric', timeZone: 'UTC' })
      default:
        return date.toLocaleDateString(language, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
    }
  }
  return value
}

export function valueLabel(value: number | null | undefined, language: string): string {
  if (value === null || value === undefined) {
    return '—'
  }
  return value.toLocaleString(language, { maximumFractionDigits: 2 })
}

export const SERIES_TYPES: ChartType[] = ['BAR', 'HBAR', 'LINE', 'AREA']
export const STACK_TYPES: ChartType[] = ['BAR', 'HBAR', 'AREA']

/** Keep a panel consistent after a change (fields that the type or the field kind do not allow are dropped). */
export function normalizePanel(panel: ChartPanel, fields: ChartField[], index: number, firstType: ChartType | null): ChartPanel {
  const kind = (name?: string) => fields.find(f => f.name === name)?.kind
  const next: ChartPanel = { ...panel }
  if (next.type === 'KPI') {
    delete next.x
    delete next.date_step
    delete next.series
  } else if (!next.x || !kind(next.x)) {
    next.x = fields.find(f => f.kind !== 'number')?.name ?? fields[0]?.name
  }
  if (next.date_step && !['date', 'timestamp'].includes(kind(next.x) ?? '')) {
    delete next.date_step
  }
  if (!SERIES_TYPES.includes(next.type) || next.series === next.x) {
    delete next.series
  }
  if (!STACK_TYPES.includes(next.type) || !next.series) {
    delete next.stacked
  }
  if (next.agg === 'COUNT') {
    delete next.measure
  } else if (!next.measure || kind(next.measure) !== 'number') {
    next.measure = fields.find(f => f.kind === 'number')?.name
  }
  if (index === 0 || firstType === 'KPI') {
    delete next.link
  }
  if (!next.title) {
    delete next.title
  }
  return next
}
