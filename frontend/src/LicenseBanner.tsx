// I25: warning strip above the workspace. Administrators see every stage except OK; other users see only the
// stages that limit them (RESTRICTED, STOPPED). Polled every 10 minutes and updated at once when a license is
// installed on the screen "License".
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { getLicenseStatus, onLicenseStatus, type LicenseStatus } from './licenseApi'
import './LicensePanel.css'

function LicenseBanner({ administrator }: { administrator: boolean }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<LicenseStatus | null>(null)

  useEffect(() => {
    let alive = true
    const read = () => {
      getLicenseStatus()
        .then(next => { if (alive) setStatus(next) })
        .catch(() => { if (alive) setStatus(null) })
    }
    read()
    const timer = window.setInterval(read, 600_000)
    const stopListening = onLicenseStatus(next => { if (alive) setStatus(next) })
    return () => {
      alive = false
      window.clearInterval(timer)
      stopListening()
    }
  }, [])

  const stage = status?.stage
  if (!status || !stage || stage === 'OK') {
    return null
  }
  if (!administrator && stage !== 'RESTRICTED' && stage !== 'STOPPED') {
    return null
  }
  const date = stage === 'WARNING' || stage === 'TRIAL' ? status.valid_until : status.next_stage_date
  return (
    <div
      className={stage === 'RESTRICTED' || stage === 'STOPPED' ? 'license-banner license-banner-bad' : 'license-banner license-banner-warn'}
      role="status"
      data-stage={stage}
    >
      {t(`license.banner.${stage}`, { date: date ?? '' })}
    </div>
  )
}

export default LicenseBanner
