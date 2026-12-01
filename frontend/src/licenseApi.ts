// I25: license (package 041). GET /api/license/status for banners, GET/POST /api/admin/license for the screen.

export type LicenseStage = 'TRIAL' | 'OK' | 'WARNING' | 'GRACE' | 'RESTRICTED' | 'STOPPED'

export interface LicenseStatus {
  stage: LicenseStage | null
  licensed: boolean
  config_locked: boolean
  loads_stopped: boolean
  valid_until: string | null
  days_left: number | null
  next_stage: LicenseStage | null
  next_stage_date: string | null
}

export interface LicenseState extends LicenseStatus {
  problem: string | null
  license_no: string | null
  customer: string | null
  max_users: number | null
  counted_users: number | null
  installed_at: string | null
  first_started_at: string | null
  server_fingerprint: string | null
  public_key_present: boolean
  package_present: boolean
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set('Accept', 'application/json')
  if (init?.body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(path, { ...init, headers })
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const payload = await response.json() as { message?: string, detail?: unknown }
      if (typeof payload.message === 'string') {
        message = payload.message
      } else if (typeof payload.detail === 'string') {
        message = payload.detail
      }
    } catch {
      // the status line is enough
    }
    throw new Error(message)
  }
  return response.json() as Promise<T>
}

export function getLicenseStatus(): Promise<LicenseStatus> {
  return request<LicenseStatus>('/api/license/status')
}

export function getLicense(): Promise<LicenseState> {
  return request<LicenseState>('/api/admin/license')
}

export function installLicense(document: string): Promise<LicenseState> {
  return request<LicenseState>('/api/admin/license', { method: 'POST', body: JSON.stringify({ document }) })
}

// The screen "License" tells the warning strip about a new license at once (the strip polls only every 10 minutes).
const LICENSE_CHANGED = 'dwh-license-changed'

export function announceLicenseStatus(status: LicenseStatus): void {
  window.dispatchEvent(new CustomEvent<LicenseStatus>(LICENSE_CHANGED, { detail: status }))
}

export function onLicenseStatus(listener: (status: LicenseStatus) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<LicenseStatus>).detail)
  window.addEventListener(LICENSE_CHANGED, handler)
  return () => window.removeEventListener(LICENSE_CHANGED, handler)
}
