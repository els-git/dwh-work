// I27: one chart panel drawn with ECharts (loaded on demand, a separate chunk of the build). Canvas rendering and
// tooltips as rich text keep the chart within the Content-Security-Policy of the server (no inline style markup).
import { useEffect, useRef } from 'react'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'

import type { ChartData, ChartFilter, ChartPanel } from './aiApi'
import { CHART_COLORS, OTHER, categoryLabel, valueLabel } from './chartFormat'

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const TEXT = '#b8c8d8'
const AXIS = '#1d405d'
const SPLIT = '#17364f'
const PANEL = '#0d263d'

export interface ChartViewProps {
  panel: ChartPanel
  data: ChartData
  size: 'large' | 'small'
  language: string
  names: { other: string, empty: string, value: string }
  selected?: ChartFilter | null
  // I28: values written on the chart (not only in the tooltip).
  showValues?: boolean
  onPick?: (filter: ChartFilter) => void
  // Gives the parent a function that saves the chart as PNG under the given file name.
  onExport?: (save: ((fileName: string) => void) | null) => void
}

function buildOption(props: ChartViewProps): echarts.EChartsCoreOption {
  const { panel, data, language, names, selected, showValues } = props
  const labels = data.categories.map(c => categoryLabel(c, data.date_step, language, names))
  const seriesName = (name: string | null) => (name === OTHER ? names.other : name === null ? (panel.series ? names.empty : names.value) : name)
  const fmt = (v: unknown) => valueLabel(typeof v === 'number' ? v : null, language)
  const share = (percent: number) => `${percent.toLocaleString(language, { maximumFractionDigits: 1 })} %`
  const base = {
    color: CHART_COLORS,
    textStyle: { color: TEXT },
    animationDuration: 300,
    tooltip: { renderMode: 'richText', backgroundColor: '#102d48', borderColor: AXIS, textStyle: { color: '#fff' },
               valueFormatter: fmt },
  }
  if (panel.type === 'PIE' || panel.type === 'DONUT') {
    const values = data.series[0]?.values ?? []
    return {
      ...base,
      tooltip: {
        ...base.tooltip,
        trigger: 'item',
        formatter: (p: { name: string, value: number, percent: number }) => `${p.name}: ${fmt(p.value)} (${share(p.percent)})`,
      },
      legend: { type: 'scroll', orient: 'horizontal', bottom: 0, textStyle: { color: TEXT },
                pageTextStyle: { color: TEXT }, pageIconColor: TEXT },
      series: [{
        type: 'pie',
        radius: panel.type === 'DONUT' ? ['40%', '62%'] : '62%',
        center: ['50%', '45%'],
        label: { color: '#fff', formatter: (p: { value: number, percent: number }) => (
          showValues ? `${fmt(p.value)}\n${share(p.percent)}` : share(p.percent)) },
        minShowLabelAngle: 12,
        itemStyle: { borderColor: PANEL, borderWidth: 2 },
        data: labels.map((name, i) => ({ name, value: values[i] ?? 0 })),
      }],
    }
  }
  const horizontal = panel.type === 'HBAR'
  const kind = panel.type === 'LINE' || panel.type === 'AREA' ? 'line' : 'bar'
  const stack = panel.stacked && panel.type !== 'LINE' ? 'all' : undefined
  const labelAt = horizontal ? 'right' : stack ? 'inside' : 'top'
  const upright = !horizontal && !stack && data.categories.length > 6
  // Values on the chart are short (150 тыс.); the tooltip keeps the full value.
  const short = (v: unknown) => (typeof v === 'number'
    ? v.toLocaleString(language, { notation: 'compact', maximumFractionDigits: 1 })
    : valueLabel(null, language))
  const pickedX = selected?.x
  const pickedS = selected?.has_series ? selected.series : undefined
  const category = { type: 'category', data: labels, axisLine: { lineStyle: { color: AXIS } }, axisLabel: { color: TEXT } }
  const value = { type: 'value', splitLine: { lineStyle: { color: SPLIT } }, axisLabel: { color: TEXT, formatter: fmt } }
  return {
    ...base,
    tooltip: { ...base.tooltip, trigger: 'axis' },
    legend: data.series.length > 1 || panel.series ? { type: 'scroll', top: 0, textStyle: { color: TEXT } } : undefined,
    grid: { left: 12, right: 16, top: panel.series ? 34 : 16, bottom: 8, containLabel: true },
    xAxis: horizontal ? value : category,
    yAxis: horizontal ? { ...category, inverse: true } : value,
    series: data.series.map(s => ({
      name: seriesName(s.name),
      type: kind,
      stack,
      areaStyle: panel.type === 'AREA' ? { opacity: 0.35 } : undefined,
      showSymbol: kind === 'line' ? data.categories.length <= 40 || showValues : undefined,
      label: showValues
        ? { show: true, position: labelAt, color: stack ? '#fff' : TEXT, fontSize: 11,
            // Many vertical bars: the label is turned upright so that neighbours do not overlap.
            ...(upright ? { rotate: 90, align: 'left', verticalAlign: 'middle', distance: 6 } : {}),
            formatter: (p: { value: unknown }) => (p.value === null || p.value === 0 ? '' : short(p.value)) }
        : undefined,
      labelLayout: showValues ? { hideOverlap: true } : undefined,
      data: s.values.map((v, i) => {
        const dim = selected !== null && selected !== undefined
          && !(data.categories[i] === pickedX && (pickedS === undefined || s.name === pickedS))
        return { value: v, itemStyle: dim && kind === 'bar' ? { opacity: 0.35 } : undefined }
      }),
    })),
  }
}

function ChartView(props: ChartViewProps) {
  const host = useRef<HTMLDivElement | null>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const latest = useRef(props)

  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    if (!host.current) {
      return
    }
    const created = echarts.init(host.current, null, { renderer: 'canvas' })
    chart.current = created
    created.on('click', params => {
      const { data, panel, onPick } = latest.current
      const index = typeof params.dataIndex === 'number' ? params.dataIndex : -1
      const x = data.categories[index]
      const s = panel.type === 'PIE' || panel.type === 'DONUT' ? null : data.series[params.seriesIndex ?? 0]?.name ?? null
      if (!onPick || index < 0 || x === OTHER || s === OTHER || x === undefined) {
        return
      }
      onPick({ x, series: s, has_series: Boolean(panel.series) })
    })
    const observer = new ResizeObserver(() => created.resize())
    observer.observe(host.current)
    latest.current.onExport?.((fileName: string) => {
      // A blob link (not the data: URL itself) is saved as a file by every browser.
      const encoded = created.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: PANEL }).split(',')[1] ?? ''
      const raw = atob(encoded)
      const bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i += 1) {
        bytes[i] = raw.charCodeAt(i)
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
      const link = document.createElement('a')
      link.href = url
      link.download = fileName
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
    return () => {
      latest.current.onExport?.(null)
      observer.disconnect()
      created.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    chart.current?.setOption(buildOption(props), true)
  }, [props])

  return <div ref={host} className={`report-chart-canvas ${props.size}`} />
}

export default ChartView
