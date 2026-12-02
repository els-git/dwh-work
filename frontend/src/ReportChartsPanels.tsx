// I27/I28: the chart panels of an opened saved report or mart (one under another or side by side). The second panel
// may be linked to a click on the first one. Data comes from the server for every panel (loadData); answers of an
// older click are dropped (sequence per panel).
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { ChartAnswer, ChartFilter, ChartLayout, ChartPanel } from './aiApi'
import { categoryLabel, valueLabel } from './chartFormat'
import './ReportCharts.css'

const ChartView = lazy(() => import('./ChartView'))

interface Props {
  settings: { layout: ChartLayout | null, panels: ChartPanel[] | null }
  // Data of panel 1 or 2 (with the clicked point of panel 1 for a linked panel 2); a stable function.
  loadData: (panelNo: number, filter: ChartFilter | null) => Promise<ChartAnswer>
  // Start of the PNG file name: <fileBase>_chart_<n>.png (ASCII).
  fileBase: string
}

interface PanelState {
  answer: ChartAnswer | null
  error: string | null
}

export function ChartBody({ panel, answer, size, selected, onPick, onExport }: {
  panel: ChartPanel
  answer: ChartAnswer | null
  size: 'large' | 'small'
  selected?: ChartFilter | null
  onPick?: (filter: ChartFilter) => void
  onExport?: (save: ((fileName: string) => void) | null) => void
}) {
  const { t, i18n } = useTranslation()
  if (answer === null) {
    return <p className="loads-muted report-chart-state">{t('charts.loading')}</p>
  }
  if (answer.status !== 'OK' || !answer.data) {
    return <p className="report-chart-state report-chart-error">{answer.status === 'DENIED' ? t('savedReports.unavailable') : answer.message ?? answer.code}</p>
  }
  const data = answer.data
  if (data.type === 'KPI') {
    return <div className={`report-chart-kpi ${size}`}>{valueLabel(data.value, i18n.language)}</div>
  }
  if (data.categories.length === 0) {
    return <p className="loads-muted report-chart-state">{t('charts.noData')}</p>
  }
  return (
    <>
      <Suspense fallback={<p className="loads-muted report-chart-state">{t('charts.loading')}</p>}>
        <ChartView panel={panel} data={data} size={size} language={i18n.language}
                   names={{ other: t('charts.other'), empty: t('charts.empty'), value: t('charts.value') }}
                   selected={selected} onPick={onPick} onExport={onExport} />
      </Suspense>
      {data.others > 0 ? <p className="loads-muted report-chart-note">{t('charts.others', { count: data.others })}</p> : null}
      {data.truncated ? <p className="loads-muted report-chart-note">{t('charts.truncated')}</p> : null}
    </>
  )
}

function ReportChartsPanels({ settings, loadData, fileBase }: Props) {
  const { t, i18n } = useTranslation()
  const panels = settings.panels ?? []
  const [states, setStates] = useState<PanelState[]>([])
  const [filter, setFilter] = useState<ChartFilter | null>(null)
  const [savers, setSavers] = useState<{ save: ((name: string) => void) | null }[]>([])
  const seq = useRef<number[]>([0, 0])
  const linked = panels.length === 2 && Boolean(panels[1].link)

  const load = useCallback(async (index: number, flt: ChartFilter | null) => {
    const my = ++seq.current[index]
    const put = (state: PanelState) => setStates(current => {
      const next = [...current]
      next[index] = state
      return next
    })
    put({ answer: null, error: null })
    try {
      const answer = await loadData(index + 1, flt)
      if (my === seq.current[index]) {
        put({ answer, error: null })
      }
    } catch (exc) {
      if (my === seq.current[index]) {
        const message = exc instanceof Error ? exc.message : String(exc)
        put({ answer: { status: 'ERROR', message }, error: message })
      }
    }
  }, [loadData])

  useEffect(() => {
    // Panels are (re)loaded after they are shown; state updates happen after the awaits.
    const timer = window.setTimeout(() => {
      setFilter(null)
      ;(settings.panels ?? []).forEach((_, i) => void load(i, null))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load, settings])

  function pick(next: ChartFilter) {
    if (!linked) {
      return
    }
    setFilter(next)
    void load(1, next)
  }

  function clearPick() {
    setFilter(null)
    void load(1, null)
  }

  const first = panels[0]
  const pickedLabel = filter && first
    ? [categoryLabel(filter.x, first.date_step, i18n.language, { other: t('charts.other'), empty: t('charts.empty') }),
       filter.has_series ? (filter.series ?? t('charts.empty')) : null].filter(Boolean).join(' · ')
    : null

  return (
    <div className={settings.layout === 'ROW' ? 'report-chart-panels row' : 'report-chart-panels'}>
      {panels.map((panel, i) => (
        <div key={i} className="report-chart-panel">
          <div className="report-chart-head">
            <strong>
              {panel.title || t(`charts.type.${panel.type}`)}
              {i === 1 && linked && pickedLabel
                ? (
                    <button type="button" className="report-chart-chip" onClick={clearPick} title={t('charts.clearPick')}>
                      {pickedLabel} ✕
                    </button>
                  )
                : null}
            </strong>
            <span className="report-chart-tools">
              {i === 0 && linked ? <span className="loads-muted">{t('charts.clickHint')}</span> : null}
              {panel.type !== 'KPI'
                ? (
                    <button type="button" disabled={!savers[i]?.save}
                            onClick={() => savers[i]?.save?.(`${fileBase}_chart_${i + 1}.png`)}>
                      PNG
                    </button>
                  )
                : null}
            </span>
          </div>
          <ChartBody panel={panel} answer={states[i]?.answer ?? null} size="large"
                     selected={i === 0 ? filter : null}
                     onPick={i === 0 ? pick : undefined}
                     onExport={save => setSavers(current => {
                       const next = [...current]
                       next[i] = { save }
                       return next
                     })} />
        </div>
      ))}
    </div>
  )
}

export default ReportChartsPanels
