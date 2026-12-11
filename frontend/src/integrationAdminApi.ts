export interface IntegrationSourceSystem {
  source_system_id: number
  code: string
  name: string
  source_type: string
  description: string | null
  is_active: boolean
  created_at: string
  updated_at: string
  object_count: number
  // I13-16: module of the source (package 039)
  module_code: string | null
  module_name: string | null
}


export interface IntegrationModuleOption {
  module_code: string
  module_name: string
}


export interface IntegrationSourceObject {
  source_object_id: number
  source_system_id: number
  source_system_code: string
  source_system_name: string
  source_schema: string
  source_object: string
  object_type: string
  load_strategy: string
  watermark_column: string | null
  target_schema: string | null
  target_object: string | null
  load_order: number
  is_active: boolean
  description: string | null
  created_at: string
  updated_at: string
}


export interface SourceSystemCreatePayload {
  code: string
  name: string
  source_type: string
  description: string | null
  module_code: string
}


export interface SourceSystemUpdatePayload {
  name: string
  source_type: string
  description: string | null
  module_code: string
}


export interface SourceObjectCreatePayload {
  source_system_id: number
  source_schema: string
  source_object: string
  object_type: string
  load_strategy: string
  watermark_column: string | null
  target_schema: string | null
  target_object: string | null
  load_order: number
  description: string | null
}


export interface SourceObjectUpdatePayload {
  object_type: string
  load_strategy: string
  watermark_column: string | null
  target_schema: string | null
  target_object: string | null
  load_order: number
  description: string | null
}


interface ApiErrorResponse {
  message?: string
  detail?: string
}


async function apiRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers =
    new Headers(
      init?.headers,
    )

  headers.set(
    'Accept',
    'application/json',
  )

  if (init?.body !== undefined) {
    headers.set(
      'Content-Type',
      'application/json',
    )
  }

  const response =
    await fetch(
      path,
      {
        ...init,
        headers,
      },
    )

  if (!response.ok) {
    let payload: ApiErrorResponse | null

    try {
      payload =
        await response.json() as ApiErrorResponse
    } catch {
      payload = null
    }

    throw new Error(
      payload?.message
      ?? payload?.detail
      ?? `${response.status} ${response.statusText}`,
    )
  }

  return response.json() as Promise<T>
}


export function getIntegrationSourceSystems():
Promise<IntegrationSourceSystem[]> {
  return apiRequest<IntegrationSourceSystem[]>(
    '/api/admin/integrations/source-systems',
  )
}


export function getIntegrationModuleOptions():
Promise<IntegrationModuleOption[]> {
  return apiRequest<IntegrationModuleOption[]>(
    '/api/admin/integrations/module-options',
  )
}


export function createIntegrationSourceSystem(
  payload: SourceSystemCreatePayload,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-systems',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
}


export function updateIntegrationSourceSystem(
  sourceSystemId: number,
  payload: SourceSystemUpdatePayload,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-systems/'
    + encodeURIComponent(
      String(sourceSystemId),
    ),
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  )
}


export function setIntegrationSourceSystemActive(
  sourceSystemId: number,
  isActive: boolean,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-systems/'
    + encodeURIComponent(
      String(sourceSystemId),
    )
    + '/'
    + (
      isActive
        ? 'enable'
        : 'disable'
    ),
    {
      method: 'POST',
    },
  )
}


export function getIntegrationSourceObjects(
  sourceSystemId?: number,
): Promise<IntegrationSourceObject[]> {
  const query =
    sourceSystemId === undefined
      ? ''
      : (
          '?source_system_id='
          + encodeURIComponent(
            String(sourceSystemId),
          )
        )

  return apiRequest<IntegrationSourceObject[]>(
    '/api/admin/integrations/source-objects'
    + query,
  )
}


export function createIntegrationSourceObject(
  payload: SourceObjectCreatePayload,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-objects',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
}


export function updateIntegrationSourceObject(
  sourceObjectId: number,
  payload: SourceObjectUpdatePayload,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-objects/'
    + encodeURIComponent(
      String(sourceObjectId),
    ),
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  )
}


export function setIntegrationSourceObjectActive(
  sourceObjectId: number,
  isActive: boolean,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-objects/'
    + encodeURIComponent(
      String(sourceObjectId),
    )
    + '/'
    + (
      isActive
        ? 'enable'
        : 'disable'
    ),
    {
      method: 'POST',
    },
  )
}


// I03-05 (package 028): schema/name and deletion of a source object while it is not used.
export interface SourceObjectUsage {
  in_use: boolean
  tables: string[]
}


export function getIntegrationSourceObjectUsage(
  sourceObjectId: number,
): Promise<SourceObjectUsage> {
  return apiRequest<SourceObjectUsage>(
    '/api/admin/integrations/source-objects/'
    + encodeURIComponent(String(sourceObjectId))
    + '/usage',
  )
}


export function renameIntegrationSourceObject(
  sourceObjectId: number,
  sourceSchema: string,
  sourceObject: string,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-objects/'
    + encodeURIComponent(String(sourceObjectId))
    + '/identity',
    {
      method: 'PUT',
      body: JSON.stringify({ source_schema: sourceSchema, source_object: sourceObject }),
    },
  )
}


export function deleteIntegrationSourceObject(
  sourceObjectId: number,
): Promise<unknown> {
  return apiRequest<unknown>(
    '/api/admin/integrations/source-objects/'
    + encodeURIComponent(String(sourceObjectId)),
    {
      method: 'DELETE',
    },
  )
}
// ============================================================
// Contracts
// ============================================================

export interface IntegrationHistoryEtlRun {
  batch_run_id: number
  source_batch_run_id: number
  pipeline_code: string
  run_mode: string | null
  root_batch_run_id: number | null
  resume_from_batch_run_id: number | null
  attempt_no: number | null
  preflight_batch_run_id: number | null
  business_date: string | null
  trigger_type: string
  status: string
  started_at: string
  finished_at: string | null
  created_by: string | null
  message: string | null
  contract_versions: number
  mapping_versions: number
  jobs_success: number
  jobs_failed: number
  jobs_skipped: number
  jobs_pending: number
}


export interface IntegrationHistoryEtlError {
  error_id: number
  batch_run_id: number | null
  job_run_id: number | null
  job_id: number | null
  source_object_id: number | null
  source_system_code: string | null
  source_system_name: string | null
  source_schema: string | null
  source_object: string | null
  error_stage: string | null
  error_code: string | null
  // I13-02: kind of the error from the reference of codes (CONNECTION, STRUCTURE, FIELD, KEY, ...)
  error_group?: string
  error_message: string | null
  error_detail: string | null
  record_key: unknown | null
  source_pk: string | null
  application_id: number | null
  applicant_id: number | null
  column_name: string | null
  bad_value: string | null
  expected_value: string | null
  sql_state: string | null
  exception_type: string | null
  diagnostic_context: unknown | null
  occurred_at: string
}


export function getIntegrationHistoryEtlRuns(
  limit = 100,
): Promise<IntegrationHistoryEtlRun[]> {
  return apiRequest<IntegrationHistoryEtlRun[]>(
    '/api/admin/integrations/history/etl-runs'
    + '?limit='
    + encodeURIComponent(
      String(limit),
    ),
  )
}


export function getIntegrationHistoryEtlErrors(
  limit = 100,
  batchRunId?: number,
): Promise<IntegrationHistoryEtlError[]> {
  const params =
    new URLSearchParams()

  params.set(
    'limit',
    String(limit),
  )

  if (batchRunId !== undefined) {
    params.set(
      'batch_run_id',
      String(batchRunId),
    )
  }

  return apiRequest<IntegrationHistoryEtlError[]>(
    '/api/admin/integrations/history/etl-errors?'
    + params.toString(),
  )
}


export type SourceConnectionKind = 'DATABASE' | 'FILE'

export type SourceConnectionStatus = 'DRAFT' | 'READY' | 'DISABLED'

export type SourceCredentialState = 'NONE' | 'PENDING' | 'ACTIVE'

export interface SourceConnection {
  source_system_id: number
  source_kind: SourceConnectionKind
  connection_config: Record<string, unknown>
  status: SourceConnectionStatus
  row_version: number
  created_at: string
  updated_at: string
  credential_state: SourceCredentialState
  credential_key_id: string | null
  credential_activated_at: string | null
  last_test_at?: string | null
  last_test_ok?: boolean | null
  last_test_code?: string | null
  last_test_server_version?: string | null
}


export interface SourceCredentialResult {
  credential_state: SourceCredentialState
  credential_key_id: string | null
}


function sourceConnectionPath(
  sourceSystemId: number,
): string {
  return '/api/admin/integrations/source-systems/'
    + encodeURIComponent(String(sourceSystemId))
    + '/connection'
}


export async function getSourceConnection(
  sourceSystemId: number,
): Promise<SourceConnection | null> {
  const result =
    await apiRequest<{ connection: SourceConnection | null }>(
      sourceConnectionPath(sourceSystemId),
    )

  return result.connection
}


export function saveSourceConnection(
  sourceSystemId: number,
  payload: {
    source_kind: SourceConnectionKind
    connection_config: Record<string, unknown>
    expected_row_version: number | null
  },
): Promise<{ row_version: number }> {
  return apiRequest<{ row_version: number }>(
    sourceConnectionPath(sourceSystemId),
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  )
}


export function setSourceConnectionStatus(
  sourceSystemId: number,
  status: 'DRAFT' | 'DISABLED',
  expectedRowVersion: number,
): Promise<{ row_version: number }> {
  return apiRequest<{ row_version: number }>(
    sourceConnectionPath(sourceSystemId) + '/status',
    {
      method: 'POST',
      body: JSON.stringify({
        status,
        expected_row_version: expectedRowVersion,
      }),
    },
  )
}


export function setSourceCredential(
  sourceSystemId: number,
  value: string,
): Promise<SourceCredentialResult> {
  return apiRequest<SourceCredentialResult>(
    sourceConnectionPath(sourceSystemId) + '/credential',
    {
      method: 'PUT',
      body: JSON.stringify({ value }),
    },
  )
}


export function revokeSourceCredential(
  sourceSystemId: number,
): Promise<SourceCredentialResult> {
  return apiRequest<SourceCredentialResult>(
    sourceConnectionPath(sourceSystemId) + '/credential',
    {
      method: 'DELETE',
    },
  )
}


export interface SourceConnectionTestResult {
  ok: boolean
  code: string
  message: string
  status: SourceConnectionStatus
  row_version: number
  server_version: string | null
}


export interface SourceObjectItem {
  schema_name: string
  name: string
  object_type: string
}


export interface SourceObjectsResult {
  objects: SourceObjectItem[]
  truncated: boolean
}


export interface SourceSnapshotResult {
  metadata_capture_id: number
  objects_captured: number
  columns_captured: number
  server_version: string
  objects_with_drift: number | null
}


export function testSourceConnection(
  sourceSystemId: number,
): Promise<SourceConnectionTestResult> {
  return apiRequest<SourceConnectionTestResult>(
    sourceConnectionPath(sourceSystemId) + '/test',
    {
      method: 'POST',
    },
  )
}


// I10 (R5): optional schema (exact) and part of the name are filtered on the source server.
export function listSourceObjects(
  sourceSystemId: number,
  filters: { schema?: string, search?: string } = {},
): Promise<SourceObjectsResult> {
  const query = new URLSearchParams()

  for (const [name, value] of Object.entries(filters)) {
    if (value !== undefined && value.trim() !== '') {
      query.set(name, value.trim())
    }
  }

  const suffix = query.toString()

  return apiRequest<SourceObjectsResult>(
    sourceConnectionPath(sourceSystemId) + '/objects' + (suffix === '' ? '' : `?${suffix}`),
  )
}


export function captureSourceSnapshot(
  sourceSystemId: number,
): Promise<SourceSnapshotResult> {
  return apiRequest<SourceSnapshotResult>(
    sourceConnectionPath(sourceSystemId) + '/snapshot',
    {
      method: 'POST',
    },
  )
}


// ============================================================
// I05: field mapping configuration of a source object
// ============================================================


export type ConversionKind = 'NONE' | 'SAFE' | 'CONFIRMED'

export type WritePolicy = 'AUTHORITATIVE' | 'INSERT_ONLY' | 'NO_WRITE'

export type Compatibility = 'SAME' | 'SAFE' | 'CONDITIONAL' | 'INCOMPATIBLE'


export interface ObjectConfigField {
  target_column: string
  source_column: string | null
  source_type: string
  target_type: string
  conversion: ConversionKind
  write_policy: WritePolicy
  allow_explicit_null: boolean
}


export type LoadStrategy = 'FULL' | 'INCREMENTAL'


// I07: load strategy of a version. Saved definitions carry it nested in "strategy";
// a draft is sent with the flat keys.
export interface ObjectLoadStrategy {
  load_strategy: LoadStrategy
  change_column: string | null
  overlap_minutes: number
  delete_flag_column: string | null
  // I29 (package 045): change value the first read of the version starts from (INCREMENTAL only).
  initial_watermark?: string | null
}


export interface ObjectConfigDefinition extends Partial<ObjectLoadStrategy> {
  target_schema: 'stg' | 'ods' | null
  target_table: string | null
  fields: ObjectConfigField[]
  key: string[]
  strategy?: Partial<ObjectLoadStrategy> | null
}


export interface ObjectConfigIssue {
  severity: 'ERROR' | 'WARNING'
  code: string
  column?: string
  source_column?: string
  [detail: string]: unknown
}


export interface ObjectConfigDriftChange {
  change: 'ADDED' | 'REMOVED' | 'TYPE_CHANGED' | 'SNAPSHOT_MISSING'
  source_column?: string
  mapped?: boolean
  before?: string
  after?: string
}


export interface ObjectConfigProposal {
  proposal_id: number
  change_kind: 'CREATE_TABLE' | 'ADD_COLUMNS'
  target_schema: string
  target_table: string
  status: 'PROPOSED' | 'APPLIED' | 'REJECTED'
  created_at: string
  ddl: string
}


export interface ObjectConfigState {
  object: {
    source_object_id: number
    source_system_id: number
    source_schema: string
    source_object: string
    object_type: string
    is_active: boolean
    legacy: boolean
  }
  current: {
    version_id: number
    version_no: number
    status: 'READY' | 'DRIFT'
    status_details: { changes?: ObjectConfigDriftChange[] }
    published_at: string
    definition_hash: string
    definition: ObjectConfigDefinition
  } | null
  draft: {
    version_id: number
    version_no: number
    draft_revision: number
    definition_hash: string | null
    updated_at: string
    definition: ObjectConfigDefinition
    last_validation: {
      ok: boolean
      issues: ObjectConfigIssue[]
      draft_revision: number
      definition_hash: string
      created_at: string
    } | null
  } | null
  proposals: ObjectConfigProposal[]
}


export interface SnapshotColumn {
  name: string
  position: number
  formatted_type: string
  type: string
  nullable: boolean
  primary_key: boolean
}


export interface TargetColumn {
  name: string
  formatted_type: string
  type: string
  not_null: boolean
  has_default: boolean
}


export interface TargetTable {
  schema: 'stg' | 'ods'
  table: string
  columns: TargetColumn[]
}


export interface ObjectConfigResponse {
  config: ObjectConfigState
  snapshot: {
    metadata_capture_id: number
    captured_at: string | null
    columns: SnapshotColumn[]
  } | null
  targets: TargetTable[]
  type_choices: string[]
  compatibility: Record<string, Compatibility>
}


function objectConfigPath(
  sourceObjectId: number,
): string {
  return '/api/admin/integrations/source-objects/'
    + encodeURIComponent(String(sourceObjectId))
    + '/config'
}


export function getObjectConfig(
  sourceObjectId: number,
): Promise<ObjectConfigResponse> {
  return apiRequest<ObjectConfigResponse>(
    objectConfigPath(sourceObjectId),
  )
}


export function saveObjectConfigDraft(
  sourceObjectId: number,
  expectedRevision: number | null,
  config: ObjectConfigDefinition,
): Promise<{ draft_revision: number }> {
  return apiRequest<{ draft_revision: number }>(
    objectConfigPath(sourceObjectId) + '/draft',
    {
      method: 'PUT',
      body: JSON.stringify({
        expected_revision: expectedRevision,
        config,
      }),
    },
  )
}


export function validateObjectConfig(
  sourceObjectId: number,
  draftRevision: number,
): Promise<{ ok: boolean, issues: ObjectConfigIssue[], draft_revision: number }> {
  return apiRequest<{ ok: boolean, issues: ObjectConfigIssue[], draft_revision: number }>(
    objectConfigPath(sourceObjectId) + '/validate',
    {
      method: 'POST',
      body: JSON.stringify({ draft_revision: draftRevision }),
    },
  )
}


// I18 (package 021): what publication does to the target table of the draft.
export interface ObjectTableChange {
  change: 'CREATE_TABLE' | 'ADDED' | 'REMOVED' | 'RETYPED' | 'KEY_CHANGED' | 'KEPT'
  column?: string
  old_type?: string | null
  new_type?: string | null
  old_key?: string[] | null
  new_key?: string[]
}

export interface ObjectTablePlan {
  target_schema: string | null
  target_table: string | null
  table_exists: boolean
  ddl_text: string | null
  changes: ObjectTableChange[]
  needs_confirm: boolean
  impact: {
    ods_configs: { source_object_id: number, version_no: number, columns: string[] }[]
    marts: { mart_code: string, version_no: number, status: string, columns: string[] }[]
  }
  problems: string[]
}

export interface ObjectPublishResult {
  version_no: number | null
  status: string
  table_plan: ObjectTablePlan | null
}

export function getObjectTablePlan(
  sourceObjectId: number,
  line: 'LOAD' | 'ODS',
): Promise<ObjectTablePlan> {
  return apiRequest<ObjectTablePlan>(
    (line === 'LOAD' ? objectConfigPath(sourceObjectId) : odsConfigPath(sourceObjectId)) + '/table-plan',
  )
}


export function publishObjectConfig(
  sourceObjectId: number,
  draftRevision: number,
  confirm: boolean,
): Promise<ObjectPublishResult> {
  return apiRequest<ObjectPublishResult>(
    objectConfigPath(sourceObjectId) + '/publish',
    {
      method: 'POST',
      body: JSON.stringify({ draft_revision: draftRevision, confirm }),
    },
  )
}


export function checkObjectConfigDrift(
  sourceObjectId: number,
): Promise<{ status: string, changes: ObjectConfigDriftChange[] }> {
  return apiRequest<{ status: string, changes: ObjectConfigDriftChange[] }>(
    objectConfigPath(sourceObjectId) + '/drift-check',
    {
      method: 'POST',
    },
  )
}


export function rejectTargetProposal(
  proposalId: number,
): Promise<{ rejected: boolean }> {
  return apiRequest<{ rejected: boolean }>(
    '/api/admin/integrations/target-proposals/'
      + encodeURIComponent(String(proposalId))
      + '/reject',
    {
      method: 'POST',
    },
  )
}


// ------------------------------------------------------------------ ODS configuration (I06-05, package 012)

export type OdsTransform =
  'COPY' | 'CAST' | 'TRIM' | 'UPPER' | 'LOWER' | 'EMPTY_TO_NULL' | 'DEFAULT' | 'CONSTANT'
  | 'DATE_FROM_TEXT' | 'LOAD_RUN_ID' | 'LOADED_AT'


export interface OdsField {
  target_column: string
  transform: OdsTransform
  stg_column: string | null
  stg_type: string | null
  target_type: string
  conversion: ConversionKind
  param: string | null
  write_policy: 'AUTHORITATIVE' | 'INSERT_ONLY'
  allow_explicit_null: boolean
}


export interface OdsDefinition {
  target_schema?: 'ods'
  target_table: string | null
  fields: OdsField[]
  key: string[]
}


export interface OdsConfigState {
  legacy: boolean
  stg: {
    schema: string
    table: string
    version_id: number
    version_no: number
    status: string
  } | null
  current: {
    ods_version_id: number
    version_no: number
    status: 'READY' | 'DRIFT'
    published_at: string
    definition_hash: string
    definition: OdsDefinition
  } | null
  draft: {
    ods_version_id: number
    version_no: number
    draft_revision: number
    definition_hash: string | null
    updated_at: string
    definition: OdsDefinition
    last_validation: {
      ok: boolean
      issues: ObjectConfigIssue[]
      draft_revision: number
      definition_hash: string
      created_at: string
    } | null
  } | null
}


export interface OdsConfigResponse {
  config: OdsConfigState
  stg_columns: TargetColumn[] | null
  targets: TargetTable[]
  type_choices: string[]
  transforms: OdsTransform[]
  date_formats: string[]
  compatibility: Record<string, Compatibility>
}


function odsConfigPath(
  sourceObjectId: number,
): string {
  return '/api/admin/integrations/source-objects/'
    + encodeURIComponent(String(sourceObjectId))
    + '/ods-config'
}


export function getOdsConfig(
  sourceObjectId: number,
): Promise<OdsConfigResponse> {
  return apiRequest<OdsConfigResponse>(
    odsConfigPath(sourceObjectId),
  )
}


export function saveOdsConfigDraft(
  sourceObjectId: number,
  expectedRevision: number | null,
  config: OdsDefinition,
): Promise<{ draft_revision: number }> {
  return apiRequest<{ draft_revision: number }>(
    odsConfigPath(sourceObjectId) + '/draft',
    {
      method: 'PUT',
      body: JSON.stringify({
        expected_revision: expectedRevision,
        config,
      }),
    },
  )
}


function odsDraftAction<T>(
  sourceObjectId: number,
  action: 'validate' | 'publish',
  draftRevision: number,
  extra: Record<string, unknown> = {},
): Promise<T> {
  return apiRequest<T>(
    odsConfigPath(sourceObjectId) + '/' + action,
    {
      method: 'POST',
      body: JSON.stringify({ draft_revision: draftRevision, ...extra }),
    },
  )
}


export function validateOdsConfig(
  sourceObjectId: number,
  draftRevision: number,
): Promise<{ ok: boolean, issues: ObjectConfigIssue[], draft_revision: number }> {
  return odsDraftAction(sourceObjectId, 'validate', draftRevision)
}


export function publishOdsConfig(
  sourceObjectId: number,
  draftRevision: number,
  confirm: boolean,
): Promise<ObjectPublishResult> {
  return odsDraftAction(sourceObjectId, 'publish', draftRevision, { confirm })
}


// ============================================================
// I08: data loads — state of objects and run requests (package 015)
// ============================================================


export type ObjectRunKind =
  | 'RUN'
  | 'CONTINUE_ODS'
  | 'FULL_RERUN'


export interface ObjectLoadStatus {
  source_object_id: number
  source_system_code: string
  source_schema: string
  source_object: string
  is_active: boolean
  is_legacy: boolean
  load_version_no: number | null
  load_status: string | null
  load_strategy: string | null
  stg_schema: string | null
  stg_table: string | null
  ods_version_no: number | null
  ods_status: string | null
  ods_table: string | null
  stg_run_id: number | null
  stg_batch_run_id: number | null
  stg_run_status: string | null
  stg_started_at: string | null
  stg_finished_at: string | null
  stg_rows_read: number | null
  stg_rows_inserted: number | null
  stg_rows_updated: number | null
  stg_error_code: string | null
  stg_error_message: string | null
  ods_run_id: number | null
  ods_batch_run_id: number | null
  ods_run_status: string | null
  ods_from_stg_run_id: number | null
  ods_started_at: string | null
  ods_finished_at: string | null
  ods_rows_read: number | null
  ods_rows_inserted: number | null
  ods_rows_updated: number | null
  ods_error_code: string | null
  ods_error_message: string | null
  can_continue_ods: boolean
  last_request_id: number | null
  last_request_kind: ObjectRunKind | null
  last_request_status: string | null
  last_request_by: string | null
  last_request_at: string | null
  last_request_finished_at: string | null
  last_request_result: string | null
  last_request_message: string | null
  has_active_request: boolean
  // I12 (package 035): files refused by the last run of a FILE object (absent before 035)
  file_errors?: number
}


export function getObjectLoadStatus():
Promise<ObjectLoadStatus[]> {
  return apiRequest<ObjectLoadStatus[]>(
    '/api/integrations/loads/objects',
  )
}


export function createObjectRunRequest(
  sourceObjectId: number,
  runKind: ObjectRunKind,
): Promise<{ request_id: number }> {
  return apiRequest<{ request_id: number }>(
    '/api/admin/integrations/object-run-requests',
    {
      method: 'POST',
      body: JSON.stringify({
        source_object_id: sourceObjectId,
        run_kind: runKind,
      }),
    },
  )
}


export function cancelObjectRunRequest(
  requestId: number,
): Promise<{ cancelled: boolean }> {
  return apiRequest<{ cancelled: boolean }>(
    `/api/admin/integrations/object-run-requests/${requestId}/cancel`,
    {
      method: 'POST',
    },
  )
}


// I09 (package 032): schedules of objects. The database checks the session and the right to run objects;
// saving never starts a run, the dispatcher creates the requests when the time comes.
export type ScheduleFrequency = 'EVERY_MINUTES' | 'EVERY_HOURS' | 'DAILY' | 'WEEKLY'
export type ScheduleRunKind = 'RUN' | 'FULL_RERUN'
export type ScheduleTrigger = 'MANUAL' | 'SCHEDULED' | 'RETRY' | 'GROUP'

export interface ObjectSchedule {
  schedule_id: number
  enabled: boolean
  frequency: ScheduleFrequency
  every_n: number | null
  at_time: string | null
  week_days: number[] | null
  run_kind: ScheduleRunKind
  retry_count: number
  retry_delay_minutes: number
  time_zone: string
  owner_username: string | null
  next_run_at: string | null
  last_fired_at: string | null
  updated_at: string
  updated_by_username: string
}

export interface ScheduleRequest {
  request_id: number
  trigger_kind: ScheduleTrigger
  attempt: number
  run_kind: string
  status: string
  result_code: string | null
  requested_by: string
  requested_at: string
  finished_at: string | null
}

export interface ScheduleEvent {
  event_id: number
  event: 'QUEUED' | 'RETRY_QUEUED' | 'SKIPPED_BUSY' | 'SKIPPED_NOT_READY'
  occurred_at: string
  planned_at: string | null
  request_id: number | null
  message: string | null
}

export interface ScheduledObject {
  source_object_id: number
  source_code: string
  source_schema: string
  source_object: string
  is_active: boolean
  ready: boolean
  schedule: ObjectSchedule | null
  requests: ScheduleRequest[]
  events: ScheduleEvent[]
}

export interface ObjectScheduleList {
  time_zone: string
  now: string
  objects: ScheduledObject[]
}

export interface ObjectScheduleInput {
  enabled: boolean
  frequency: ScheduleFrequency
  every_n: number | null
  at_time: string | null
  week_days: number[] | null
  run_kind: ScheduleRunKind
  retry_count: number
  retry_delay_minutes: number
}

export function getObjectSchedules(): Promise<ObjectScheduleList> {
  return apiRequest<ObjectScheduleList>('/api/admin/integrations/object-schedules')
}

export function saveObjectSchedule(
  sourceObjectId: number,
  input: ObjectScheduleInput,
): Promise<{ schedule_id: number, enabled: boolean, next_run_at: string | null }> {
  return apiRequest<{ schedule_id: number, enabled: boolean, next_run_at: string | null }>(
    `/api/admin/integrations/object-schedules/${sourceObjectId}`,
    { method: 'PUT', body: JSON.stringify(input) },
  )
}

// I15 (package 047): groups of objects. One run kind for the whole group (G7); steps go one after another, the objects
// of a step in their order (G2); an error stops the group (G3). The dispatcher queues the objects of a run.
export type GroupRunStatus = 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELLED'
export type GroupItemStatus = 'PENDING' | 'WAITING' | 'QUEUED' | 'SUCCESS' | 'FAILED' | 'NOT_RUN'

export interface GroupObject {
  source_object_id: number
  source_code: string
  source_type?: string
  source_schema: string
  source_object: string
  is_active: boolean
  ready: boolean
  own_schedule_enabled: boolean
}

export interface GroupMemberInfo extends GroupObject {
  step_no: number
  position: number
}

export interface GroupSchedule {
  schedule_id: number
  enabled: boolean
  frequency: ScheduleFrequency
  every_n: number | null
  at_time: string | null
  week_days: number[] | null
  run_kind: ScheduleRunKind
  time_zone: string
  owner_username: string | null
  next_run_at: string | null
  last_fired_at: string | null
  updated_at: string
  updated_by_username: string
}

export interface GroupRunItem {
  item_id: number
  source_object_id: number
  step_no: number
  position: number
  label: string
  status: GroupItemStatus
  request_id: number | null
  request_status: string | null
  attempts: number
  result_code: string | null
  message: string | null
  started_at: string | null
  finished_at: string | null
}

export interface GroupRun {
  group_run_id: number
  status: GroupRunStatus
  run_kind: ScheduleRunKind
  trigger_kind: 'MANUAL' | 'SCHEDULED'
  requested_by: string
  started_at: string
  finished_at: string | null
  stop_requested_at: string | null
  stop_requested_by: string | null
  resumed_count: number
  message: string | null
  items: GroupRunItem[]
}

export interface GroupScheduleEvent {
  event_id: number
  event: 'STARTED' | 'SKIPPED_BUSY' | 'SKIPPED_NOT_READY'
  occurred_at: string
  planned_at: string | null
  group_run_id: number | null
  message: string | null
}

export interface ObjectGroup {
  group_id: number
  group_code: string
  group_name: string
  description: string | null
  is_active: boolean
  updated_at: string
  updated_by_username: string
  members: GroupMemberInfo[]
  schedule: GroupSchedule | null
  events: GroupScheduleEvent[]
  runs: GroupRun[]
}

export interface ObjectGroupList {
  time_zone: string
  now: string
  groups: ObjectGroup[]
  objects: GroupObject[]
}

export interface ObjectGroupInput {
  group_code: string | null
  group_name: string
  description: string | null
  is_active: boolean
  members: { source_object_id: number, step_no: number }[]
}

export interface ObjectGroupScheduleInput {
  enabled: boolean
  frequency: ScheduleFrequency
  every_n: number | null
  at_time: string | null
  week_days: number[] | null
  run_kind: ScheduleRunKind
}

const GROUPS = '/api/admin/integrations/object-groups'
const GROUP_RUNS = '/api/admin/integrations/object-group-runs'

export function getObjectGroups(): Promise<ObjectGroupList> {
  return apiRequest<ObjectGroupList>(GROUPS)
}

export function saveObjectGroup(groupId: number | null, input: ObjectGroupInput): Promise<{ group_id: number }> {
  return apiRequest<{ group_id: number }>(groupId === null ? GROUPS : `${GROUPS}/${groupId}`,
    { method: groupId === null ? 'POST' : 'PUT', body: JSON.stringify(input) })
}

export function saveObjectGroupSchedule(
  groupId: number,
  input: ObjectGroupScheduleInput,
): Promise<{ schedule_id: number, enabled: boolean, next_run_at: string | null }> {
  return apiRequest<{ schedule_id: number, enabled: boolean, next_run_at: string | null }>(
    `${GROUPS}/${groupId}/schedule`, { method: 'PUT', body: JSON.stringify(input) })
}

export function startObjectGroupRun(groupId: number, runKind: ScheduleRunKind): Promise<{ group_run_id: number }> {
  return apiRequest<{ group_run_id: number }>(`${GROUPS}/${groupId}/runs`,
    { method: 'POST', body: JSON.stringify({ run_kind: runKind }) })
}

export function resumeObjectGroupRun(groupRunId: number): Promise<{ group_run_id: number, items: number }> {
  return apiRequest<{ group_run_id: number, items: number }>(`${GROUP_RUNS}/${groupRunId}/resume`, { method: 'POST' })
}

export function stopObjectGroupRun(
  groupRunId: number,
): Promise<{ group_run_id: number, stopped: boolean, objects_loading: number }> {
  return apiRequest<{ group_run_id: number, stopped: boolean, objects_loading: number }>(
    `${GROUP_RUNS}/${groupRunId}/stop`, { method: 'POST' })
}

// I11: API objects - HTTP request, cURL, credential, check of the request, structure.

export type ApiAuthKind = 'NONE' | 'BEARER' | 'BASIC' | 'HEADER' | 'QUERY'
export type ApiPageKind = 'NONE' | 'PAGE' | 'OFFSET' | 'CURSOR' | 'NEXT_LINK'

export interface ApiNameValue {
  name: string
  value: string
}

export interface ApiRequestDocument {
  url: string
  params?: ApiNameValue[]
  headers?: ApiNameValue[]
  auth?: { kind: ApiAuthKind, user?: string, name?: string }
  format?: 'JSON' | 'XML'
  records_path?: string
  pagination?: {
    kind: ApiPageKind
    size?: number
    max_pages?: number
    page_param?: string
    size_param?: string
    start_page?: number
    offset_param?: string
    limit_param?: string
    cursor_param?: string
    cursor_path?: string
    next_path?: string
  }
  increment?: { param: string } | null
  timeout_seconds?: number
  retries?: number
  pause_ms?: number
}

export interface ApiRequestState {
  draft_version_id: number | null
  draft_request: ApiRequestDocument | null
  published_version_id: number | null
  published_request: ApiRequestDocument | null
  has_credential: boolean
  credential_key_id: string | null
  curl: string | null
  allowed_hosts: string[]
}

export interface ApiProbeColumn {
  name: string
  type: string
  nullable: boolean
}

export interface ApiProbeResult {
  records: number
  more_pages: boolean
  columns: ApiProbeColumn[]
  type_choices: string[]
}

function apiRequestPath(sourceObjectId: number): string {
  return '/api/admin/integrations/source-objects/' + encodeURIComponent(String(sourceObjectId)) + '/api-request'
}

export function createApiObject(
  sourceSystemId: number,
  code: string,
  description: string | null,
): Promise<{ source_object_id: number }> {
  return apiRequest<{ source_object_id: number }>(
    `/api/admin/integrations/source-systems/${encodeURIComponent(String(sourceSystemId))}/api-objects`,
    { method: 'POST', body: JSON.stringify({ code, description }) },
  )
}

export function getApiRequest(sourceObjectId: number): Promise<ApiRequestState> {
  return apiRequest<ApiRequestState>(apiRequestPath(sourceObjectId))
}

export function saveApiRequest(sourceObjectId: number, request: ApiRequestDocument): Promise<{ request: ApiRequestDocument }> {
  return apiRequest<{ request: ApiRequestDocument }>(apiRequestPath(sourceObjectId), {
    method: 'PUT', body: JSON.stringify({ request }),
  })
}

export function importApiCurl(
  sourceObjectId: number,
  curl: string,
): Promise<{ request: ApiRequestDocument, credential_stored: boolean, notes: string[] }> {
  return apiRequest<{ request: ApiRequestDocument, credential_stored: boolean, notes: string[] }>(
    apiRequestPath(sourceObjectId) + '/import-curl', { method: 'POST', body: JSON.stringify({ curl }) },
  )
}

export function setApiCredential(sourceObjectId: number, value: string): Promise<{ has_credential: boolean }> {
  return apiRequest<{ has_credential: boolean }>(apiRequestPath(sourceObjectId) + '/credential', {
    method: 'PUT', body: JSON.stringify({ value }),
  })
}

export function revokeApiCredential(sourceObjectId: number): Promise<{ has_credential: boolean }> {
  return apiRequest<{ has_credential: boolean }>(apiRequestPath(sourceObjectId) + '/credential', { method: 'DELETE' })
}

export function probeApiRequest(sourceObjectId: number, request: ApiRequestDocument | null): Promise<ApiProbeResult> {
  return apiRequest<ApiProbeResult>(apiRequestPath(sourceObjectId) + '/probe', {
    method: 'POST', body: JSON.stringify({ request }),
  })
}

export function saveApiStructure(
  sourceObjectId: number,
  columns: ApiProbeColumn[],
): Promise<{ metadata_capture_id: number, columns_captured: number }> {
  return apiRequest<{ metadata_capture_id: number, columns_captured: number }>(apiRequestPath(sourceObjectId) + '/structure', {
    method: 'POST', body: JSON.stringify({ columns }),
  })
}

// I12: file objects - settings, check of the folder, structure, register of files.

export type FileFormat = 'JSON' | 'JSONL' | 'XML'
export type FileMode = 'LATEST' | 'ALL_NEW'

export interface FileConfigDocument {
  mask: string
  format: FileFormat
  records_path: string
  date_path: string
  mode: FileMode
  time_zone: string
  wait_seconds: number
}

export interface FileConfigState {
  draft_version_id: number | null
  draft_config: FileConfigDocument | null
  published_version_id: number | null
  published_config: FileConfigDocument | null
  source_code: string
  folder: string
  folder_exists: boolean
  max_file_mb: number
}

export type FileVerdict = 'LOAD' | 'NOT_ACTUAL' | 'NO_DATE' | 'BROKEN' | 'WAIT' | 'LOADED_BEFORE' | 'TOO_LARGE'

export interface CheckedFile {
  name: string
  size: number
  modified_at: string
  actual_at: string | null
  records: number | null
  verdict: FileVerdict
  message: string | null
}

export interface FileCheckResult {
  folder: string
  mask: string
  files_total: number
  files: CheckedFile[]
  last_loaded_at: string | null
  sample_file: string | null
  columns: ApiProbeColumn[]
  type_choices: string[]
}

export interface RegisteredFile {
  file_id: number
  file_name: string
  file_size: number
  sha256: string
  actual_at: string | null
  status: 'LOADED' | 'FAILED' | 'NO_DATE' | 'NOT_ACTUAL'
  run_id: number | null
  rows_read: number | null
  attempts: number
  message: string | null
  first_seen_at: string
  updated_at: string
}

function fileObjectPath(sourceObjectId: number): string {
  return '/api/admin/integrations/source-objects/' + encodeURIComponent(String(sourceObjectId))
}

export function createFileObject(
  sourceSystemId: number,
  code: string,
  description: string | null,
): Promise<{ source_object_id: number }> {
  return apiRequest<{ source_object_id: number }>(
    `/api/admin/integrations/source-systems/${encodeURIComponent(String(sourceSystemId))}/file-objects`,
    { method: 'POST', body: JSON.stringify({ code, description }) },
  )
}

export function getFileConfig(sourceObjectId: number): Promise<FileConfigState> {
  return apiRequest<FileConfigState>(fileObjectPath(sourceObjectId) + '/file-config')
}

export function saveFileConfig(sourceObjectId: number, config: FileConfigDocument): Promise<{ config: FileConfigDocument }> {
  return apiRequest<{ config: FileConfigDocument }>(fileObjectPath(sourceObjectId) + '/file-config', {
    method: 'PUT', body: JSON.stringify({ config }),
  })
}

// I12-08: the root service dwh-folders creates /srv/dwh/files/<source code>; the answer comes when it exists.
export function createFileFolder(sourceObjectId: number): Promise<{ folder: string, folder_exists: boolean }> {
  return apiRequest<{ folder: string, folder_exists: boolean }>(fileObjectPath(sourceObjectId) + '/file-folder', {
    method: 'POST',
  })
}

export function checkFiles(sourceObjectId: number, config: FileConfigDocument | null): Promise<FileCheckResult> {
  return apiRequest<FileCheckResult>(fileObjectPath(sourceObjectId) + '/file-config/check', {
    method: 'POST', body: JSON.stringify({ config }),
  })
}

export function saveFileStructure(
  sourceObjectId: number,
  columns: ApiProbeColumn[],
): Promise<{ metadata_capture_id: number, columns_captured: number }> {
  return apiRequest<{ metadata_capture_id: number, columns_captured: number }>(
    fileObjectPath(sourceObjectId) + '/file-config/structure', { method: 'POST', body: JSON.stringify({ columns }) },
  )
}

export function getFileRegister(sourceObjectId: number): Promise<RegisteredFile[]> {
  return apiRequest<RegisteredFile[]>(fileObjectPath(sourceObjectId) + '/files')
}
