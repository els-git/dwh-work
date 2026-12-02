// I27/I28: settings of the charts of a saved report or a mart (layout and one or two panels) with a preview of every
// panel. The fields are the columns of the report result or of the mart (from the server); the preview is computed by
// the server from all rows. Answers of an older version of a panel are dropped (sequence per panel).
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type {
  ChartAgg, ChartAnswer, ChartDateStep, ChartField, ChartLayout, ChartPanel, ChartType,
} from './aiApi'
import { normalizePanel, SERIES_TYPES, STACK_TYPES } from './chartFormat'
import { confirmAction } from './confirmAction'
import { ChartBody } from './ReportChartsPanels'
import './ReportCharts.css'

const TYPES: ChartType[] = ['BAR', 'HBAR', 'LINE', 'AREA', 'PIE', 'DONUT', 'KPI']
const AGGS: ChartAgg[] = ['SUM', 'COUNT', 'AVG', 'MIN', 'MAX']
const STEPS: ChartDateStep[] = ['DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR']

// Where the settings live: a saved report (I27) or a mart (I28).
export interface ChartEditApi {
  getSettings: () => Promise<{ layout: ChartLayout | null, panels: ChartPanel[] | null }>
  getFields: () => Promise<ChartAnswer>
  preview: (panel: ChartPanel) => Promise<ChartAnswer>
  save: (layout: ChartLayout, panels: ChartPanel[]) => Promise<unknown>
  remove: () => Promise<unknown>
}

interface Props {
  api: ChartEditApi
  title: string
  onClose: () => void
  onSaved: () => void
}

function PanelForm({ index, panel, fields, firstType, onChange }: {
  index: number
  panel: ChartPanel
  fields: ChartField[]
  firstType: ChartType | null
  onChange: (panel: ChartPanel) => void
}) {
  const { t } = useTranslation()
  const xKind = fields.find(f => f.name === panel.x)?.kind
  const numbers = fields.filter(f => f.kind === 'number')
  const set = (patch: Partial<ChartPanel>) => onChange(normalizePanel({ ...panel, ...patch }, fields, index, firstType))
  return (
    <div className="report-chart-form">
      <label>
        <span>{t('charts.title')}</span>
        <input maxLength={200} value={panel.title ?? ''} placeholder={t(`charts.type.${panel.type}`)}
               onChange={e => onChange({ ...panel, title: e.target.value })} />
      </label>
      <div className="report-chart-field">
        <span>{t('charts.kind')}</span>
        <div className="report-chart-types">
          {TYPES.map(type => (
            <button key={type} type="button" className={panel.type === type ? 'active' : ''}
                    onClick={() => set({ type })}>{t(`charts.type.${type}`)}</button>
          ))}
        </div>
      </div>
      {panel.type !== 'KPI'
        ? (
            <label>
              <span>{t('charts.axis')}</span>
              <span className="report-chart-pair">
                <select value={panel.x ?? ''} onChange={e => set({ x: e.target.value })}>
                  {fields.map(f => <option key={f.name} value={f.name}>{f.name} ({t(`charts.fieldKind.${f.kind}`)})</option>)}
                </select>
                {xKind === 'date' || xKind === 'timestamp'
                  ? (
                      <select value={panel.date_step ?? ''} aria-label={t('charts.step')}
                              onChange={e => set({ date_step: (e.target.value || undefined) as ChartDateStep | undefined })}>
                        <option value="">{t('charts.stepNone')}</option>
                        {STEPS.map(s => <option key={s} value={s}>{t(`charts.stepName.${s}`)}</option>)}
                      </select>
                    )
                  : null}
              </span>
            </label>
          )
        : null}
      {SERIES_TYPES.includes(panel.type)
        ? (
            <label>
              <span>{t('charts.series')}</span>
              <span className="report-chart-pair">
                <select value={panel.series ?? ''} onChange={e => set({ series: e.target.value || undefined })}>
                  <option value="">{t('charts.seriesNone')}</option>
                  {fields.filter(f => f.name !== panel.x).map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
                </select>
                {STACK_TYPES.includes(panel.type) && panel.series
                  ? (
                      <label className="report-chart-check">
                        <input type="checkbox" checked={Boolean(panel.stacked)} onChange={e => set({ stacked: e.target.checked })} />
                        {t('charts.stacked')}
                      </label>
                    )
                  : null}
              </span>
            </label>
          )
        : null}
      <label>
        <span>{t('charts.measure')}</span>
        <span className="report-chart-pair">
          <select value={panel.agg} onChange={e => set({ agg: e.target.value as ChartAgg })}>
            {AGGS.map(a => <option key={a} value={a}>{t(`charts.agg.${a}`)}</option>)}
          </select>
          {panel.agg !== 'COUNT'
            ? (
                <select value={panel.measure ?? ''} onChange={e => set({ measure: e.target.value })}>
                  {numbers.length === 0 ? <option value="">{t('charts.noNumbers')}</option> : null}
                  {numbers.map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
                </select>
              )
            : null}
        </span>
      </label>
      {index === 1 && firstType !== 'KPI'
        ? (
            <label className="report-chart-check report-chart-link">
              <input type="checkbox" checked={Boolean(panel.link)} onChange={e => set({ link: e.target.checked || undefined })} />
              <span><b>{t('charts.link')}</b> — {t('charts.linkHint')}</span>
            </label>
          )
        : null}
    </div>
  )
}

function ReportChartDialog({ api, title: reportTitle, onClose, onSaved }: Props) {
  const { t } = useTranslation()
  const [fields, setFields] = useState<ChartField[] | null>(null)
  const [layout, setLayout] = useState<ChartLayout>('STACK')
  const [panels, setPanels] = useState<ChartPanel[]>([])
  const [hasSaved, setHasSaved] = useState(false)
  const [previews, setPreviews] = useState<(ChartAnswer | null)[]>([null, null])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef<number[]>([0, 0])

  useEffect(() => {
    let alive = true
    Promise.all([api.getSettings(), api.getFields()])
      .then(([settings, answer]) => {
        if (!alive) {
          return
        }
        if (answer.status !== 'OK' || !answer.fields) {
          setError(answer.status === 'DENIED' ? t('savedReports.unavailable') : answer.message ?? answer.code ?? '')
          setFields([])
          return
        }
        const list = answer.fields
        setFields(list)
        setHasSaved(Boolean(settings.panels?.length))
        setLayout(settings.layout ?? 'STACK')
        const start: ChartPanel[] = settings.panels?.length
          ? settings.panels
          : [normalizePanel({ type: 'BAR', agg: 'SUM' }, list, 0, null)]
        setPanels(start.map((p, i) => normalizePanel(p, list, i, start[0]?.type ?? null)))
      })
      .catch(exc => {
        if (alive) {
          setError(exc instanceof Error ? exc.message : String(exc))
          setFields([])
        }
      })
    return () => {
      alive = false
    }
  }, [api, t])

  // Preview of every panel, 600 ms after the last change.
  const panelKey = JSON.stringify(panels)
  useEffect(() => {
    if (!fields || fields.length === 0) {
      return
    }
    const list: ChartPanel[] = JSON.parse(panelKey)
    const timer = window.setTimeout(() => {
      list.forEach((panel, i) => {
        const my = ++seq.current[i]
        setPreviews(current => current.map((p, j) => (j === i ? null : p)))
        api.preview({ ...panel, link: undefined })
          .then(answer => {
            if (my === seq.current[i]) {
              setPreviews(current => current.map((p, j) => (j === i ? answer : p)))
            }
          })
          .catch(exc => {
            if (my === seq.current[i]) {
              const message = exc instanceof Error ? exc.message : String(exc)
              setPreviews(current => current.map((p, j) => (j === i ? { status: 'ERROR', message } : p)))
            }
          })
      })
    }, 600)
    return () => window.clearTimeout(timer)
  }, [panelKey, fields, api])

  function change(index: number, panel: ChartPanel) {
    setPanels(current => {
      const next = current.map((p, i) => (i === index ? panel : p))
      return fields ? next.map((p, i) => normalizePanel(p, fields, i, next[0]?.type ?? null)) : next
    })
  }

  function addSecond() {
    if (fields) {
      setPanels(current => [...current, normalizePanel({ type: 'PIE', agg: 'SUM' }, fields, 1, current[0]?.type ?? null)])
    }
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await api.save(layout, panels)
      onSaved()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!await confirmAction({ title: t('charts.delete'), message: reportTitle, confirmLabel: t('savedReports.delete'),
                               cancelLabel: t('savedReports.cancel') })) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.remove()
      onSaved()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc))
    } finally {
      setBusy(false)
    }
  }

  const firstType = panels[0]?.type ?? null
  return (
    <div className="report-chart-backdrop" role="dialog" aria-modal="true" aria-label={t('charts.dialogTitle')}>
      <div className="report-chart-dialog">
        <div className="report-chart-dialog-head">
          <h3>{t('charts.dialogTitle')}</h3>
          <p className="loads-muted">
            {reportTitle}
            {fields && fields.length > 0 ? ` · ${t('charts.fields')}: ${fields.map(f => f.name).join(', ')}` : null}
          </p>
        </div>
        {error ? <div className="error"><span>{error}</span></div> : null}
        {fields === null ? <p className="loads-muted">{t('charts.loading')}</p> : null}
        {fields && fields.length > 0
          ? (
              <div className="report-chart-dialog-body">
                <div className="report-chart-layout">
                  <span className="loads-muted">{t('charts.layout')}:</span>
                  <div className="report-chart-seg">
                    {(['STACK', 'ROW'] as ChartLayout[]).map(l => (
                      <button key={l} type="button" className={layout === l ? 'active' : ''} onClick={() => setLayout(l)}>
                        {t(`charts.layoutName.${l}`)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="report-chart-columns">
                  {panels.map((panel, i) => (
                    <div key={i} className="report-chart-card">
                      <div className="report-chart-card-head">
                        <h4>{t('charts.panel', { n: i + 1 })}</h4>
                        {i === 1
                          ? <button type="button" onClick={() => setPanels(current => current.slice(0, 1))}>{t('charts.removePanel')}</button>
                          : null}
                      </div>
                      <PanelForm index={i} panel={panel} fields={fields} firstType={firstType} onChange={p => change(i, p)} />
                      <div className="report-chart-preview">
                        <ChartBody panel={panel} answer={previews[i] ?? null} size="small" />
                      </div>
                    </div>
                  ))}
                  {panels.length === 1
                    ? (
                        <button type="button" className="report-chart-add" onClick={addSecond}>+ {t('charts.addPanel')}</button>
                      )
                    : null}
                </div>
              </div>
            )
          : null}
        <div className="report-chart-dialog-foot">
          {hasSaved ? <button type="button" disabled={busy} onClick={() => void remove()}>{t('charts.delete')}</button> : null}
          <button type="button" disabled={busy} onClick={onClose}>{t('savedReports.cancel')}</button>
          <button type="button" className="primary" disabled={busy || !fields || fields.length === 0 || panels.length === 0}
                  onClick={() => void save()}>{t('charts.save')}</button>
        </div>
      </div>
    </div>
  )
}

export default ReportChartDialog
