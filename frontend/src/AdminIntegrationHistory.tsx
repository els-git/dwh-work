import { Trans, useTranslation } from 'react-i18next'
import { requestDiagnosis } from './aiBus'
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  getEtlRunJobs,
  getEtlRuns,
} from './api'

import type {
  EtlJobRun,
  EtlRun,
} from './types'

import {
  createObjectRunRequest,
  getIntegrationHistoryEtlErrors,
} from './integrationAdminApi'

import type {
  IntegrationHistoryEtlError,
} from './integrationAdminApi'

import {
  formatDateTime,
} from './dateTime'


type HistoryMode =
  | 'etl-runs'
  | 'etl-errors'


function errorMessage(
  error: unknown,
): string {
  if (error instanceof Error) {
    return error.message
  }

  return 'Unknown error'
}


function statusBadgeClass(
  status: string | null | undefined,
): string {
  const normalized =
    status?.toUpperCase() ?? ''

  if (
    normalized === 'SUCCESS'
    || normalized === 'PASS'
    || normalized === 'RESOLVED'
  ) {
    return 'badge badge-success'
  }

  if (
    normalized === 'FAILED'
    || normalized === 'FAIL'
    || normalized === 'ERROR'
  ) {
    return 'badge badge-danger'
  }

  if (
    normalized === 'WARNING'
    || normalized === 'WARN'
    || normalized === 'OPEN'
  ) {
    return 'badge badge-warning'
  }

  return 'badge'
}


function dwhLandingId(
  item: IntegrationHistoryEtlError,
): string | null {
  const key = item.record_key

  if (
    key === null
    || typeof key !== 'object'
    || Array.isArray(key)
  ) {
    return null
  }

  const value = (
    key as Record<string, unknown>
  ).dwh_landing_id

  if (
    typeof value === 'number'
    && Number.isFinite(value)
  ) {
    return String(value)
  }

  if (
    typeof value === 'string'
    && value.trim() !== ''
  ) {
    return value
  }

  return null
}


function hasRowIdentity(
  item: IntegrationHistoryEtlError,
): boolean {
  return (
    item.source_pk !== null
    || item.application_id !== null
    || item.applicant_id !== null
    || dwhLandingId(item) !== null
    || item.column_name !== null
    || item.bad_value !== null
  )
}


function diagnosticJson(
  value: unknown,
): string {
  if (value === null || value === undefined) {
    return ''
  }

  try {
    return JSON.stringify(
      value,
      null,
      2,
    )
  } catch {
    return String(value)
  }
}



interface AdminIntegrationHistoryProps {
  // I17-10: "Analyse with the assistant" for an error (AI_ASSISTANT_USE and ETL_VIEW).
  canDiagnose?: boolean
  // I13-02 (R4): "Retry" at the newest error of an object - the same request as "Run" on Data Loads.
  canRun?: boolean
  // I08-08 (variant A): runs are open with the ETL view right; the errors tab, "Show errors" and its actions
  // only to the integration administrator (ADMIN_INTEGRATION_MANAGE).
  canErrors?: boolean
}

// stages of the object engine whose newest error can be retried from here
const RETRY_STAGES = new Set(['OBJECT_LOAD', 'ODS_LOAD', 'FILE_CHECK'])


// I12 (package 035): a file refused while the load chooses files is a warning, not a failure of the run.
function isWarning(context: unknown): boolean {
  return typeof context === 'object' && context !== null
    && (context as Record<string, unknown>).severity === 'WARNING'
}

export default function AdminIntegrationHistory({ canDiagnose = false, canRun = false, canErrors = false }: AdminIntegrationHistoryProps) {
  const { t } = useTranslation()

  const [groupFilter, setGroupFilter] = useState('ALL')
  const [retryState, setRetryState] = useState<{ errorId: number, text: string, failed: boolean } | null>(null)
  const [retryBusy, setRetryBusy] = useState<number | null>(null)

  const [
    mode,
    setMode,
  ] = useState<HistoryMode>('etl-runs')

  const [
    etlRuns,
    setEtlRuns,
  ] = useState<EtlRun[]>([])

  // I08-08: the jobs of one run with row counts (the former tab "Runs"); a newer click wins over an older answer
  const [openRunId, setOpenRunId] = useState<number | null>(null)
  const [openJobs, setOpenJobs] = useState<EtlJobRun[]>([])
  const [jobsLoading, setJobsLoading] = useState(false)
  const [jobsError, setJobsError] = useState<string | null>(null)
  const jobsRequest = useRef(0)

  const [
    etlErrors,
    setEtlErrors,
  ] = useState<IntegrationHistoryEtlError[]>([])

  const [
    loading,
    setLoading,
  ] = useState(true)

  const [
    error,
    setError,
  ] = useState<string | null>(null)

  const [
    errorBatchRunId,
    setErrorBatchRunId,
  ] = useState<number | null>(null)


  // the kinds present in the loaded errors, in the order of the reference
  const groupsPresent = useMemo(() => {
    const order = ['CONNECTION', 'STRUCTURE', 'FORMAT', 'FIELD', 'KEY', 'CONVERSION', 'DQ', 'SCHEDULE', 'CONFIG',
      'LIMIT', 'SYSTEM', 'OTHER']
    const present = new Set(etlErrors.map(e => e.error_group ?? 'OTHER'))
    return order.filter(g => present.has(g))
  }, [etlErrors])

  const shownErrors = useMemo(
    () => (groupFilter === 'ALL' ? etlErrors : etlErrors.filter(e => (e.error_group ?? 'OTHER') === groupFilter)),
    [etlErrors, groupFilter],
  )

  // the newest error of every object (the list comes newest first)
  const newestOfObject = useMemo(() => {
    const seen = new Set<number>()
    const newest = new Set<number>()
    for (const e of etlErrors) {
      if (e.source_object_id !== null && !seen.has(e.source_object_id)) {
        seen.add(e.source_object_id)
        newest.add(e.error_id)
      }
    }
    return newest
  }, [etlErrors])

  async function retry(item: IntegrationHistoryEtlError) {
    if (item.source_object_id === null) {
      return
    }
    setRetryBusy(item.error_id)
    try {
      const created = await createObjectRunRequest(
        item.source_object_id,
        item.error_stage === 'ODS_LOAD' ? 'CONTINUE_ODS' : 'RUN',
      )
      setRetryState({ errorId: item.error_id, text: t('errorHistory.retryQueued', { id: created.request_id }), failed: false })
    }
    catch (reason) {
      setRetryState({ errorId: item.error_id, text: errorMessage(reason), failed: true })
    }
    finally {
      setRetryBusy(null)
    }
  }

  async function loadAll(
    batchRunId: number | null = errorBatchRunId,
  ) {
    try {
      setLoading(true)
      setError(null)

      const [
        etlRunResult,
        etlErrorResult,
      ] = await Promise.all([
        getEtlRuns(),
        canErrors
          ? getIntegrationHistoryEtlErrors(
              100,
              batchRunId ?? undefined,
            )
          : Promise.resolve([]),
      ])

      setEtlRuns(etlRunResult)
      setEtlErrors(etlErrorResult)
    } catch (loadError) {
      setError(
        errorMessage(loadError),
      )
    } finally {
      setLoading(false)
    }
  }


  useEffect(() => {
    let cancelled = false

    void Promise.all([
      getEtlRuns(),
      canErrors
        ? getIntegrationHistoryEtlErrors(
            100,
            undefined,
          )
        : Promise.resolve([]),
    ])
      .then(([
        etlRunResult,
        etlErrorResult,
      ]) => {
        if (cancelled) {
          return
        }

        setEtlRuns(etlRunResult)
        setEtlErrors(etlErrorResult)
      })
      .catch(loadError => {
        if (!cancelled) {
          setError(errorMessage(loadError))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [canErrors])


  async function toggleRun(
    batchRunId: number,
  ) {
    if (openRunId === batchRunId) {
      jobsRequest.current += 1
      setOpenRunId(null)
      return
    }
    const request = jobsRequest.current + 1
    jobsRequest.current = request
    setOpenRunId(batchRunId)
    setOpenJobs([])
    setJobsError(null)
    setJobsLoading(true)
    try {
      const jobs = await getEtlRunJobs(batchRunId)
      if (jobsRequest.current === request) {
        setOpenJobs(jobs)
      }
    }
    catch (reason) {
      if (jobsRequest.current === request) {
        setJobsError(errorMessage(reason))
      }
    }
    finally {
      if (jobsRequest.current === request) {
        setJobsLoading(false)
      }
    }
  }


  async function viewErrors(
    batchRunId: number,
  ) {
    setErrorBatchRunId(
      batchRunId,
    )

    setMode(
      'etl-errors',
    )

    await loadAll(
      batchRunId,
    )
  }


  async function clearErrorFilter() {
    setErrorBatchRunId(
      null,
    )

    await loadAll(
      null,
    )
  }


  return (
    <section className="integration-admin-panel">
      <div className="admin-integrations-toolbar">
        <div>
          <Trans i18nKey="batch.tr0265" />
        </div>

        <button
          type="button"
          className="admin-secondary-button"
          disabled={loading}
          onClick={
            () => {
              void loadAll(
                errorBatchRunId,
              )
            }
          }
        >
          {
            loading
              ?<Trans i18nKey="batch.tr0271" />
              :<Trans i18nKey="batch.tr0280" />
          }
        </button>
      </div>

      <nav className="integration-history-tabs">
        <button
          type="button"
          className={
            mode === 'etl-runs'
              ? 'integration-history-tab active'
              : 'integration-history-tab'
          }
          onClick={
            () => setMode('etl-runs')
          }
        >
          <Trans i18nKey="batch.tr0247" />{etlRuns.length})
        </button>

        {canErrors && (
        <button
          type="button"
          className={
            mode === 'etl-errors'
              ? 'integration-history-tab active'
              : 'integration-history-tab'
          }
          onClick={
            () => setMode('etl-errors')
          }
        >
          <Trans i18nKey="batch.tr0246" />{etlErrors.length})
        </button>
        )}
      </nav>

      {
        error
          ? (
              <div className="error">
                <strong>
                  <Trans i18nKey="batch.tr0252" />
                </strong>

                <span>
                  {error}
                </span>
              </div>
            )
          : null
      }

      {
        loading
          ? (
              <div className="loading-panel">
                <Trans i18nKey="batch.tr0257" />
              </div>
            )
          : null
      }

      {
        !loading && mode === 'etl-runs'
          ? (
              <div className="data-table-wrapper">
                <table className="data-table integration-admin-wide-table">
                  <thead>
                    <tr>
                      <th><Trans i18nKey="batch.tr0076" /></th>
                      <th><Trans i18nKey="batch.tr0047" /></th>
                      <th><Trans i18nKey="batch.tr0266" /></th>
                      <th><Trans i18nKey="batch.tr0075" /></th>
                      <th><Trans i18nKey="batch.tr0036" /></th>
                      <th><Trans i18nKey="batch.tr0043" /></th>
                      <th><Trans i18nKey="batch.tr0274" /></th>
                      <th><Trans i18nKey="batch.tr0039" /></th>
                      <th><Trans i18nKey="batch.tr0256" /></th>
                      <th><Trans i18nKey="batch.tr0048" /></th>
                      <th><Trans i18nKey="batch.tr0215" /></th>
                    </tr>
                  </thead>

                  <tbody>
                    {
                      etlRuns.map(
                        item => (
                          <Fragment key={item.batch_run_id}>
                          <tr className={openRunId === item.batch_run_id ? 'selected-row' : undefined}>
                            <td>
                              #{item.batch_run_id}
                            </td>

                            <td>
                              #{item.source_batch_run_id}
                            </td>

                            <td>
                              <code>
                                {item.pipeline_code}
                              </code>
                            </td>

                            <td>
                              {item.run_mode ?? ''}
                            </td>

                            <td>
                              <span
                                className={
                                  statusBadgeClass(
                                    item.status,
                                  )
                                }
                              >
                                {item.status}
                              </span>
                            </td>

                            <td>
                              {item.business_date ?? ''}
                            </td>

                            <td>
                              {
                                formatDateTime(
                                  item.started_at,
                                )
                              }
                            </td>

                            <td>
                              {
                                formatDateTime(
                                  item.finished_at,
                                )
                              }
                            </td>

                            <td>
                              {
                                `${item.jobs_success} OK / `
                                + `${item.jobs_failed} FAIL / `
                                + `${item.jobs_skipped} SKIP`
                              }
                            </td>

                            <td className="integration-history-message">
                              {item.message ?? ''}
                            </td>

                            <td>
                              <button
                                type="button"
                                className="admin-link-button"
                                aria-expanded={openRunId === item.batch_run_id}
                                onClick={() => { void toggleRun(item.batch_run_id) }}
                              >
                                {openRunId === item.batch_run_id ? t('errorHistory.jobsHide') : t('errorHistory.jobsShow')}
                              </button>
                              {
                                canErrors
                                && item.status.toUpperCase()
                                !== 'SUCCESS'
                                  ? (
                                      <button
                                        type="button"
                                        className="admin-link-button"
                                        onClick={
                                          () => {
                                            void viewErrors(
                                              item.batch_run_id,
                                            )
                                          }
                                        }
                                      >
                                        <Trans i18nKey="batch.tr0279" />
                                      </button>
                                    )
                                  : null
                              }
                            </td>
                          </tr>
                          {openRunId === item.batch_run_id && (
                            <tr className="integration-history-jobs">
                              <td colSpan={11}>
                                {jobsLoading && <Trans i18nKey="batch.tr0257" />}
                                {jobsError !== null && <div className="error"><span>{jobsError}</span></div>}
                                {!jobsLoading && jobsError === null && openJobs.length === 0 && t('errorHistory.jobsNone')}
                                {openJobs.length > 0 && (
                                  <table className="data-table">
                                    <thead>
                                      <tr>
                                        <th><Trans i18nKey="batch.tr0063" /></th>
                                        <th><Trans i18nKey="batch.tr0036" /></th>
                                        <th><Trans i18nKey="batch.tr0038" /></th>
                                        <th><Trans i18nKey="batch.tr0082" /></th>
                                        <th><Trans i18nKey="batch.tr0079" /></th>
                                        <th><Trans i18nKey="batch.tr0072" /></th>
                                        <th><Trans i18nKey="batch.tr0080" /></th>
                                        <th><Trans i18nKey="batch.tr0078" /></th>
                                        <th><Trans i18nKey="batch.tr0039" /></th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {openJobs.map(job => (
                                        <tr key={job.job_run_id}>
                                          <td><code>{job.job_code}</code></td>
                                          <td><span className={statusBadgeClass(job.job_status)}>{job.job_status}</span></td>
                                          <td><code>{job.target_schema}.{job.target_object}</code></td>
                                          <td>{job.rows_read ?? ''}</td>
                                          <td>{job.rows_inserted ?? ''}</td>
                                          <td>{job.rows_updated ?? ''}</td>
                                          <td>{job.rows_rejected ?? ''}</td>
                                          <td>{job.error_count ?? ''}</td>
                                          <td>{formatDateTime(job.finished_at)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        ),
                      )
                    }
                  </tbody>
                </table>
              </div>
            )
          : null
      }

      {
        !loading && canErrors && mode === 'etl-errors'
          ? (
              <>
                {
                  errorBatchRunId !== null
                    ? (
                        <div className="integration-history-filter">
                          <span>
                            <Trans i18nKey="batch.tr0251" />{errorBatchRunId}
                          </span>

                          <button
                            type="button"
                            className="admin-link-button"
                            onClick={
                              () => {
                                void clearErrorFilter()
                              }
                            }
                          >
                            <Trans i18nKey="batch.tr0237" />
                          </button>
                        </div>
                      )
                    : null
                }

                {
                  groupsPresent.length > 1
                    ? (
                        <div className="integration-history-filter">
                          <label>
                            {t('errorHistory.groupFilter')}{' '}
                            <select
                              value={groupFilter}
                              onChange={event => setGroupFilter(event.target.value)}
                            >
                              <option value="ALL">{t('errorHistory.allGroups')}</option>
                              {groupsPresent.map(g => (
                                <option key={g} value={g}>{t(`errorGroup.${g}`)}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                      )
                    : null
                }

                {
                  shownErrors.length === 0
                    ? (
                        <div className="integration-admin-empty">
                          <Trans i18nKey="batch.tr0260" />
                        </div>
                      )
                    : (
                        <div className="data-table-wrapper">
                          <table className="data-table integration-admin-wide-table">
                            <thead>
                              <tr>
                                <th><Trans i18nKey="batch.tr0245" /></th>
                                <th><Trans i18nKey="batch.tr0272" /></th>
                                <th><Trans i18nKey="batch.tr0269" /></th>
                                <th><Trans i18nKey="batch.tr0094" /></th>
                                <th><Trans i18nKey="batch.tr0267" /></th>
                                <th><Trans i18nKey="batch.tr0241" /></th>
                                <th><Trans i18nKey="batch.tr0249" /></th>
                                <th><Trans i18nKey="batch.tr0264" /></th>
                                <th><Trans i18nKey="batch.tr0275" /></th>
                              </tr>
                            </thead>

                            <tbody>
                              {
                                shownErrors.map(
                                  item => {
                                    const landingId =
                                      dwhLandingId(item)

                                    const rowLevel =
                                      hasRowIdentity(item)

                                    return (
                                      <tr key={item.error_id}>
                                        <td>
                                          <strong>
                                            #{item.error_id}
                                          </strong>
                                          {canDiagnose
                                            ? (
                                                <div>
                                                  <button
                                                    type="button"
                                                    className="loads-link"
                                                    onClick={() => requestDiagnosis({ kind: 'error', id: item.error_id,
                                                      label: `#${item.error_id} ${item.error_code ?? ''}`.trim() })}
                                                  >
                                                    {t('ai.diagnose')}
                                                  </button>
                                                </div>
                                              )
                                            : null}
                                          {canRun && item.source_object_id !== null && newestOfObject.has(item.error_id)
                                            && RETRY_STAGES.has(item.error_stage ?? '')
                                            ? (
                                                <div>
                                                  <button
                                                    type="button"
                                                    className="loads-link"
                                                    title={t('errorHistory.retryHint')}
                                                    disabled={retryBusy !== null}
                                                    onClick={() => { void retry(item) }}
                                                  >
                                                    {item.error_stage === 'ODS_LOAD'
                                                      ? t('errorHistory.retryOds')
                                                      : t('errorHistory.retry')}
                                                  </button>
                                                  {retryState !== null && retryState.errorId === item.error_id
                                                    ? (
                                                        <div className={retryState.failed ? 'loads-file-errors' : undefined}>
                                                          <small>{retryState.text}</small>
                                                        </div>
                                                      )
                                                    : null}
                                                </div>
                                              )
                                            : null}
                                        </td>

                                        <td>
                                          <strong>
                                            {
                                              item.source_system_code
                                              ?? 'Unknown source'
                                            }
                                          </strong>

                                          {
                                            item.source_system_name
                                            && item.source_system_name
                                              !== item.source_system_code
                                              ? (
                                                  <>
                                                    <br />
                                                    {
                                                      item.source_system_name
                                                    }
                                                  </>
                                                )
                                              : null
                                          }

                                          <br />

                                          <code>
                                            {
                                              item.source_object
                                                ? (
                                                    (
                                                      item.source_schema
                                                        ? (
                                                            item.source_schema
                                                            + '.'
                                                          )
                                                        : ''
                                                    )
                                                    + item.source_object
                                                  )
                                                : (
                                                    item.source_object_id
                                                    === null
                                                      ?<Trans i18nKey="batch.tr0277" />
                                                      : (
                                                          'Object #'
                                                          + item.source_object_id
                                                        )
                                                  )
                                            }
                                          </code>
                                        </td>

                                        <td>
                                          {
                                            rowLevel
                                              ? (
                                                  <>
                                                    {
                                                      item.source_pk
                                                        ? (
                                                            <div>
                                                              <strong>
                                                                <Trans i18nKey="batch.tr0273" />
                                                              </strong>
                                                              {' '}
                                                              <code>
                                                                {
                                                                  item.source_pk
                                                                }
                                                              </code>
                                                            </div>
                                                          )
                                                        : null
                                                    }

                                                    {
                                                      item.application_id
                                                      !== null
                                                        ? (
                                                            <div>
                                                              <strong>
                                                                <Trans i18nKey="batch.tr0234" />
                                                              </strong>
                                                              {' #'}
                                                              {
                                                                item.application_id
                                                              }
                                                            </div>
                                                          )
                                                        : null
                                                    }

                                                    {
                                                      item.applicant_id
                                                      !== null
                                                        ? (
                                                            <div>
                                                              <strong>
                                                                <Trans i18nKey="batch.tr0233" />
                                                              </strong>
                                                              {' #'}
                                                              {
                                                                item.applicant_id
                                                              }
                                                            </div>
                                                          )
                                                        : null
                                                    }

                                                    {
                                                      landingId !== null
                                                        ? (
                                                            <div>
                                                              <strong>
                                                                <Trans i18nKey="batch.tr0244" />
                                                              </strong>
                                                              {' #'}
                                                              {landingId}
                                                            </div>
                                                          )
                                                        : null
                                                    }
                                                  </>
                                                )
                                              : (
                                                  <span>
                                                    <Trans i18nKey="batch.tr0261" />
                                                    {'  '}
                                                    <Trans i18nKey="batch.tr0268" />
                                                  </span>
                                                )
                                          }
                                        </td>

                                        <td>
                                          <code>
                                            {
                                              item.error_stage
                                              ?? 'UNKNOWN'
                                            }
                                          </code>
                                        </td>

                                        <td className="integration-history-message">
                                          <span className="integration-error-group">
                                            {t(`errorGroup.${item.error_group ?? 'OTHER'}`)}
                                          </span>
                                          <br />
                                          {isWarning(item.diagnostic_context)
                                            ? <span className="loads-file-errors">{t('severity.WARNING')}{' · '}</span>
                                            : null}
                                          <code>
                                            {
                                              item.error_code
                                              ?? 'ETL_ERROR'
                                            }
                                          </code>

                                          <br />

                                          {
                                            item.error_message
                                            ?? 'No error message'
                                          }

                                          {
                                            item.error_detail
                                              ? (
                                                  <>
                                                    <br />
                                                    <small>
                                                      {
                                                        item.error_detail
                                                      }
                                                    </small>
                                                  </>
                                                )
                                              : null
                                          }
                                        </td>

                                        <td className="integration-history-message">
                                          {
                                            rowLevel
                                              ? (
                                                  <>
                                                    <div>
                                                      <strong>
                                                        <Trans i18nKey="batch.tr0238" />
                                                      </strong>
                                                      {' '}
                                                      {
                                                        item.column_name
                                                        ?? ''
                                                      }
                                                    </div>

                                                    <div>
                                                      <strong>
                                                        <Trans i18nKey="batch.tr0235" />
                                                      </strong>
                                                      {' '}
                                                      {
                                                        item.bad_value
                                                        ?? ''
                                                      }
                                                    </div>

                                                    <div>
                                                      <strong>
                                                        <Trans i18nKey="batch.tr0250" />
                                                      </strong>
                                                      {' '}
                                                      {
                                                        item.expected_value
                                                        ?? ''
                                                      }
                                                    </div>
                                                  </>
                                                )
                                              : (
                                                  <span>
                                                    <Trans i18nKey="batch.tr0261" />
                                                    {'  '}
                                                    <Trans i18nKey="batch.tr0268" />
                                                  </span>
                                                )
                                          }
                                        </td>

                                        <td>
                                          <div>
                                            <strong>
                                              <Trans i18nKey="batch.tr0236" />
                                            </strong>
                                            {' '}
                                            {
                                              item.batch_run_id
                                              === null
                                                ? ''
                                                : `#${item.batch_run_id}`
                                            }
                                          </div>

                                          <div>
                                            <strong>
                                              <Trans i18nKey="batch.tr0255" />
                                            </strong>
                                            {' '}
                                            {
                                              item.job_run_id
                                              === null
                                                ? ''
                                                : `#${item.job_run_id}`
                                            }
                                          </div>
                                        </td>

                                        <td>
                                          {
                                            formatDateTime(
                                              item.occurred_at,
                                            )
                                          }
                                        </td>

                                        <td>
                                          <details>
                                            <summary>
                                              <Trans i18nKey="batch.tr0276" />
                                            </summary>

                                            <div>
                                              <strong>
                                                <Trans i18nKey="batch.tr0254" />
                                              </strong>
                                              {' '}
                                              {
                                                item.job_id
                                                ?? ''
                                              }
                                            </div>

                                            <div>
                                              <strong>
                                                <Trans i18nKey="batch.tr0263" />
                                              </strong>
                                              {' '}
                                              {
                                                item.source_object_id
                                                ?? ''
                                              }
                                            </div>

                                            <div>
                                              <strong>
                                                SQLSTATE:
                                              </strong>
                                              {' '}
                                              {
                                                item.sql_state
                                                ?? ''
                                              }
                                            </div>

                                            <div>
                                              <strong>
                                                <Trans i18nKey="batch.tr0248" />
                                              </strong>
                                              {' '}
                                              {
                                                item.exception_type
                                                ?? ''
                                              }
                                            </div>

                                            {
                                              item.record_key !== null
                                                ? (
                                                    <div>
                                                      <strong>
                                                        <Trans i18nKey="batch.tr0270" />
                                                      </strong>
                                                      <pre>
                                                        {
                                                          diagnosticJson(
                                                            item.record_key,
                                                          )
                                                        }
                                                      </pre>
                                                    </div>
                                                  )
                                                : null
                                            }

                                            {
                                              item.diagnostic_context
                                              !== null
                                                ? (
                                                    <div>
                                                      <strong>
                                                        <Trans i18nKey="batch.tr0239" />
                                                      </strong>
                                                      <pre>
                                                        {
                                                          diagnosticJson(
                                                            item.diagnostic_context,
                                                          )
                                                        }
                                                      </pre>
                                                    </div>
                                                  )
                                                : null
                                            }
                                          </details>
                                        </td>
                                      </tr>
                                    )
                                  },
                                )
                              }
                            </tbody>
                          </table>
                        </div>
                      )
                }
              </>
            )
          : null
      }
    </section>
  )
}
