import { Trans } from 'react-i18next'
import {
  useEffect,
  useState,
} from 'react'

import {
  getHealth,
} from './api'

import type {
  HealthResponse,
} from './types'

import { useTranslation } from 'react-i18next'
import { LanguageSwitcher, LocalizedText } from './LanguageControls'

import './App.css'
import { useAuth } from './authContext'
import AdminPage from './AdminPage'
import AdminIntegrationHistory from './AdminIntegrationHistory'
import LoadsObjectsPanel from './LoadsObjectsPanel'
import DmMartsPanel from './DmMartsPanel'
import ObjectSchedulesPanel from './ObjectSchedulesPanel'
import ObjectGroupsPanel from './ObjectGroupsPanel'
import AiAssistantPanel from './AiAssistantPanel'
import ReportingPage from './ReportingPage'
import ServerLoadBadge from './ServerLoadBadge'
import LicenseBanner from './LicenseBanner'


type PageKey =
  | 'loads'
  | 'reporting'
  | 'administration'

// I08: tabs of the section "Data loads" (decision R4: one section instead of Integration Control,
// ETL Runs, Data Quality, Run Control and History / Errors).
type LoadsTab =
  | 'objects'
  | 'schedules'
  | 'groups'
  | 'marts'
  | 'errors'

function statusClass(
  status: string | null | undefined,
): string {
  const normalized =
    status?.toUpperCase() ?? ''

  if (
    normalized === 'SUCCESS'
    || normalized === 'ACTIVE'
    || normalized === 'OK'
  ) {
    return 'badge badge-success'
  }

  if (
    normalized === 'FAILED'
    || normalized === 'ERROR'
  ) {
    return 'badge badge-danger'
  }

  if (
    normalized === 'WARNING'
    || normalized === 'RUNNING'
  ) {
    return 'badge badge-warning'
  }

  return 'badge'
}


function App() {
  const { t } = useTranslation()

  const {
    auth,
    hasPermission,
    hasResource,
    logout,
  } = useAuth()

  const hasCdpAccess =
    hasResource(
      'MODULE',
      'CDP',
    )

  const canIntegration =
    hasCdpAccess
    && hasPermission(
      'NAV_INTEGRATION_VIEW',
    )
    && hasPermission(
      'INTEGRATION_VIEW',
    )

  const canEtl =
    hasCdpAccess
    && hasPermission(
      'NAV_ETL_VIEW',
    )
    && hasPermission(
      'ETL_VIEW',
    )

  const canDq =
    hasCdpAccess
    && hasPermission(
      'NAV_DQ_VIEW',
    )
    && hasPermission(
      'DQ_VIEW',
    )

  const canReporting =
    hasCdpAccess
    && hasPermission(
      'NAV_REPORTING_VIEW',
    )
    && hasPermission(
      'REPORT_VIEW',
    )

  const isAdministrator =
    auth.user?.account_level
      === 'SUPERADMIN'
    || auth.user?.account_level
      === 'ADMIN'

  const canAdministration =
    isAdministrator
    && (
      hasPermission(
        'ADMIN_MODULE_MANAGE',
      )
      || hasPermission(
        'ADMIN_USER_MANAGE',
      )
      || hasPermission(
        'ADMIN_ROLE_MANAGE',
      )
      || hasPermission(
        'ADMIN_ACCESS_MANAGE',
      )
      || hasPermission(
        'ADMIN_INTEGRATION_MANAGE',
      )
      || hasPermission(
        'AI_ADMIN_MANAGE',
      )
    )

  const hasWorkspaceAccess =
    canIntegration
    || canEtl
    || canDq
    || canReporting
    || canAdministration
  // I08: Run Control and History / Errors moved here from Administration -> Integrations.
  const canIntegrationAdmin =
    isAdministrator
    && hasPermission(
      'ADMIN_INTEGRATION_MANAGE',
    )

  // I17-10: "Analyse with the assistant" needs the chat (AI_ASSISTANT_USE) and the right to see load errors.
  const canAiDiagnose =
    hasPermission(
      'AI_ASSISTANT_USE',
    )
    && hasPermission(
      'ETL_VIEW',
    )

  const loadsTabs: LoadsTab[] = [
    ...(canIntegration ? ['objects' as const] : []),
    // I09: schedules — the same right as manual runs (P9)
    ...(canIntegrationAdmin ? ['schedules' as const] : []),
    // I15: groups of objects — the same right as manual runs (G9)
    ...(canIntegrationAdmin ? ['groups' as const] : []),
    ...(canIntegration ? ['marts' as const] : []),
    // I08-08: one screen of runs — «Errors and history»; its runs are shown with the ETL view right,
    // the errors and their actions only to the integration administrator
    ...(canEtl || canIntegrationAdmin ? ['errors' as const] : []),
  ]

  const defaultLoadsTab: LoadsTab | null =
    loadsTabs[0] ?? null

  const [
    activePage,
    setActivePage,
  ] = useState<PageKey>('loads')

  const [
    loadsTab,
    setLoadsTab,
  ] = useState<LoadsTab>('objects')

  const [
    health,
    setHealth,
  ] = useState<HealthResponse | null>(null)


  const [
    initialLoading,
    setInitialLoading,
  ] = useState(true)

  const [
    error,
    setError,
  ] = useState<string | null>(null)


  useEffect(() => {
    let cancelled = false

    async function loadInitialData() {
      try {
        setError(null)

        const healthResult =
          await getHealth()

        if (cancelled) {
          return
        }

        setHealth(
          healthResult,
        )


        if (defaultLoadsTab !== null) {
          setLoadsTab(
            defaultLoadsTab,
          )

          setActivePage(
            'loads',
          )

          return
        }


        if (!canReporting && canAdministration) {
          setActivePage(
            'administration',
          )

          return
        }


        if (canReporting) {
          setActivePage(
            'reporting',
          )
        }
      } catch (loadError) {
        if (cancelled) {
          return
        }

        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Unknown error',
        )
      } finally {
        if (!cancelled) {
          setInitialLoading(
            false,
          )
        }
      }
    }

    void loadInitialData()

    return () => {
      cancelled = true
    }
  }, [
    canAdministration,
    canReporting,
    defaultLoadsTab,
  ])





  function renderLoadsPage() {
    const current: LoadsTab | null =
      loadsTabs.includes(loadsTab)
        ? loadsTab
        : defaultLoadsTab

    return (
      <>
        <header className="workspace-header">
          <div>
            <h1>
              <LocalizedText translationKey="navigation.loads" />
            </h1>

            <p>
              {t('loads.sectionHint')}
            </p>
          </div>
        </header>

        {
          // I08-08: the start error (health) was shown on the removed tab "Runs"
          error
            ? (
              <div className="error">
                <strong>
                  <Trans i18nKey="batch.tr0040" />
                </strong>

                <span>
                  {error}
                </span>
              </div>
            )
            : null
        }

        <div className="tabs">
          {
            loadsTabs.map(
              tab => (
                <button
                  type="button"
                  key={tab}
                  className={
                    current === tab
                      ? 'tab active'
                      : 'tab'
                  }
                  onClick={
                    () =>
                      setLoadsTab(
                        tab,
                      )
                  }
                >
                  {t(`loads.tab.${tab}`)}
                </button>
              ),
            )
          }
        </div>

        {
          current === 'objects'
            ? <LoadsObjectsPanel canRun={canIntegrationAdmin} canDiagnose={canAiDiagnose} />
            : current === 'schedules'
              ? <ObjectSchedulesPanel />
            : current === 'groups'
              ? <ObjectGroupsPanel />
            : current === 'marts'
              ? <DmMartsPanel canRun={canIntegrationAdmin} canDiagnose={canAiDiagnose} />
            : current === 'errors'
              ? <AdminIntegrationHistory canDiagnose={canAiDiagnose} canRun={canIntegrationAdmin} canErrors={canIntegrationAdmin} />
              : null
        }
      </>
    )
  }



  if (initialLoading) {
    return (
      <div className="startup-screen">
        <div className="startup-logo">
          DWH
        </div>

        <p>
          <Trans i18nKey="batch.tr0446" />
        </p>
      </div>
    )
  }


  if (!hasWorkspaceAccess) {
    return (
      <div className="startup-screen">
        <div className="startup-logo">
          DWH
        </div>

        <p>
          <Trans i18nKey="batch.tr0454" />
        </p>
      </div>
    )
  }


  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <img className="brand-logo" src="/asgar-systems-mark.svg" alt="ASGAR Systems" />
          </div>

          <div>
            <strong>
              <Trans i18nKey="batch.tr0123" />
            </strong>

            <small>
              <Trans i18nKey="batch.tr0122" />
            </small>
          </div>
        </div>

        <nav className="main-nav">
          {
            loadsTabs.length > 0
              ? (
                <button
                  type="button"
                  className={
                    activePage === 'loads'
                      ? 'nav-item active'
                      : 'nav-item'
                  }
                  onClick={
                    () =>
                      setActivePage(
                        'loads',
                      )
                  }
                >
                  <LocalizedText translationKey="navigation.loads" />
                </button>
              )
              : null
          }

          {
            canReporting
              ? (
                <button
                  type="button"
                  className={
                    activePage === 'reporting'
                      ? 'nav-item active'
                      : 'nav-item'
                  }
                  onClick={
                    () => {
                      setActivePage('reporting')
                    }
                  }
                >
                  <LocalizedText translationKey="navigation.reporting" />
                </button>
              )
              : null
          }

          {
            canAdministration
              ? (
                <button
                  type="button"
                  className={
                    activePage === 'administration'
                      ? 'nav-item active'
                      : 'nav-item'
                  }
                  onClick={
                    () =>
                      setActivePage(
                        'administration',
                      )
                  }
                >
                  <LocalizedText translationKey="navigation.administration" />
                </button>
              )
              : null
          }
        </nav>

        <div className="sidebar-footer">
          <LanguageSwitcher />
          <div className="sidebar-user">
            <div className="sidebar-user-text">
              <strong>
                {
                  auth.user?.display_name
                  ?? auth.user?.username
                  ?? ''
                }
              </strong>

              <small>
                {
                  auth.user?.account_level
                  ?? ''
                }
              </small>
            </div>

            <button
              type="button"
              className="sidebar-signout"
              onClick={
                () => {
                  void logout()
                }
              }
            >
              <LocalizedText translationKey="sidebar.signOut" />
            </button>
          </div>

          {
            // I13-13: server load, administrators only (the API refuses everybody else).
            auth.user?.account_level === 'SUPERADMIN' || auth.user?.account_level === 'ADMIN'
              ? <ServerLoadBadge />
              : null
          }

          <div className="sidebar-health">
            <span
              className={
                statusClass(
                  health?.status,
                )
              }
            >
              {
                health?.status
                ?? 'UNKNOWN'
              }
            </span>

            <small>
              {
                health?.database_user
                ?? ''
              } @ {
                health?.database_name
                ?? ''
              }
            </small>
          </div>
        </div>
      </aside>


      <main
        className={
          activePage === 'reporting'
            ? 'workspace workspace-reporting'
            : 'workspace'
        }
      >
        {
          // I25: license warning (administrators: every stage but OK; others: only locked stages)
          <LicenseBanner administrator={isAdministrator} />
        }
        {
          activePage === 'reporting'
            ? (
              <>
                <ReportingPage />
              </>
            )
            : activePage === 'administration'
              ? <AdminPage />
              : renderLoadsPage()
        }
      </main>

      {
        // I17: the assistant is available on every screen to users with AI_ASSISTANT_USE.
        hasPermission(
          'AI_ASSISTANT_USE',
        )
          ? <AiAssistantPanel />
          : null
      }
    </div>
  )
}

export default App