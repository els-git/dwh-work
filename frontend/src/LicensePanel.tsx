// I25: Administration -> License: stage, license fields, users N of M, server fingerprint, install a file.
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { announceLicenseStatus, getLicense, installLicense, type LicenseState } from './licenseApi'
import './LicensePanel.css'

function LicensePanel() {
  const { t } = useTranslation()
  const [state, setState] = useState<LicenseState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const loadSeq = useRef(0)

  useEffect(() => {
    const seq = ++loadSeq.current
    getLicense()
      .then(next => {
        if (seq === loadSeq.current) {
          setState(next)
          setError(null)
        }
      })
      .catch((exc: unknown) => {
        if (seq === loadSeq.current) {
          setError(exc instanceof Error ? exc.message : String(exc))
        }
      })
  }, [])

  async function onFile(file: File | undefined) {
    if (!file) {
      return
    }
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const text = await file.text()
      loadSeq.current += 1
      const installed = await installLicense(text)
      setState(installed)
      announceLicenseStatus(installed)
      setNotice(t('license.installed'))
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc))
    } finally {
      setBusy(false)
      if (fileInput.current) {
        fileInput.current.value = ''
      }
    }
  }

  async function copyFingerprint() {
    if (!state?.server_fingerprint) {
      return
    }
    try {
      await navigator.clipboard.writeText(state.server_fingerprint)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const stageKey = state?.stage ?? 'NONE'
  const stageClass = state?.stage === 'STOPPED' || state?.stage === 'RESTRICTED'
    ? 'license-stage license-stage-bad'
    : state?.stage === 'OK'
      ? 'license-stage license-stage-ok'
      : 'license-stage license-stage-warn'

  return (
    <div className="license-panel">
      <h2>{t('license.title')}</h2>
      <p className="license-intro">{t('license.intro')}</p>

      {error ? <div className="license-error" role="alert">{error}</div> : null}
      {notice ? <div className="license-notice" role="status">{notice}</div> : null}

      {state ? (
        <>
          <div className={stageClass} data-stage={stageKey}>{t(`license.stage.${stageKey}`)}</div>
          {!state.public_key_present ? <div className="license-error">{t('license.noPublicKey')}</div> : null}
          {state.problem ? <div className="license-error">{t('license.problem')}: {state.problem}</div> : null}

          <dl className="license-fields">
            {state.licensed ? (
              <>
                <dt>{t('license.licenseNo')}</dt><dd>{state.license_no}</dd>
                <dt>{t('license.customer')}</dt><dd>{state.customer}</dd>
                <dt>{t('license.validUntil')}</dt><dd>{state.valid_until}</dd>
              </>
            ) : state.valid_until ? (
              <><dt>{t('license.trialUntil')}</dt><dd>{state.valid_until}</dd></>
            ) : null}
            {state.next_stage && state.next_stage_date ? (
              <>
                <dt>{t('license.nextStage')}</dt>
                <dd>{t(`license.next.${state.next_stage}`, { date: state.next_stage_date })}</dd>
              </>
            ) : null}
            {state.counted_users !== null ? (
              <>
                <dt>{t('license.users')}</dt>
                <dd className={state.max_users !== null && state.counted_users >= state.max_users ? 'license-full' : ''}>
                  {state.counted_users}{state.max_users !== null ? ` / ${state.max_users}` : ''}
                </dd>
              </>
            ) : null}
            {state.installed_at ? (
              <><dt>{t('license.installedAt')}</dt><dd>{new Date(state.installed_at).toLocaleString()}</dd></>
            ) : null}
            <dt>{t('license.fingerprint')}</dt>
            <dd>
              <code className="license-fingerprint">{state.server_fingerprint ?? '—'}</code>
              {state.server_fingerprint ? (
                <button type="button" className="admin-secondary-button license-copy" onClick={() => { void copyFingerprint() }}>
                  {copied ? t('license.copied') : t('license.copy')}
                </button>
              ) : null}
            </dd>
          </dl>
          <p className="license-hint">{t('license.fingerprintHint')}</p>

          <label className={busy || !state.package_present ? 'admin-primary-button license-upload disabled' : 'admin-primary-button license-upload'}>
            {busy ? t('license.uploading') : t('license.upload')}
            <input
              ref={fileInput}
              type="file"
              accept=".license,.json,application/json"
              disabled={busy || !state.package_present}
              onChange={event => { void onFile(event.target.files?.[0]) }}
            />
          </label>
        </>
      ) : null}
    </div>
  )
}

export default LicensePanel
