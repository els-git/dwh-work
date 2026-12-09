import { Trans, useTranslation } from 'react-i18next'
import {
  useEffect,
  useState,
} from 'react'

import type {
  FormEvent,
} from 'react'

import {
  captureSourceSnapshot,
  createIntegrationSourceObject,
  createIntegrationSourceSystem,
  deleteIntegrationSourceObject,
  getIntegrationModuleOptions,
  getIntegrationSourceObjectUsage,
  getIntegrationSourceObjects,
  getIntegrationSourceSystems,
  getObjectLoadStatus,
  setIntegrationSourceObjectActive,
  createApiObject,
  createFileObject,
  renameIntegrationSourceObject,
  setIntegrationSourceSystemActive,
  updateIntegrationSourceObject,
  updateIntegrationSourceSystem,
} from './integrationAdminApi'

import type {
  IntegrationModuleOption,
  IntegrationSourceObject,
  IntegrationSourceSystem,
  ObjectLoadStatus,
  SourceObjectUsage,
} from './integrationAdminApi'

import {
  confirmAction,
} from './confirmAction'
import SourceConnectionPanel from './SourceConnectionPanel'
import { oracleIdentifier } from './oracleName'
import ObjectConfigPanel from './ObjectConfigPanel'

import {
  formatDateTime,
} from './dateTime'


import './AdminIntegrationsPage.css'


type Mode =
  | 'systems'
  | 'objects'


type EditorMode =
  | 'create'
  | 'edit'
  | null


function errorMessage(
  error: unknown,
): string {
  if (error instanceof Error) {
    return error.message
  }

  return 'Unknown error'
}


// Source types offered in the editor. The panel derives the connection kind:
// API -> settings on objects, FILE -> files, anything else -> database.
const SOURCE_TYPES = ['POSTGRESQL', 'ORACLE', 'FILE', 'API']


function nullable(
  value: string,
): string | null {
  const normalized =
    value.trim()

  return normalized === ''
    ? null
    : normalized
}


function AdminIntegrationsPage() {
  const { t } = useTranslation()

  const [
    mode,
    setMode,
  ] = useState<Mode>('systems')

  const [
    connectionSystemId,
    setConnectionSystemId,
  ] = useState<number | null>(null)

  const [
    configObjectId,
    setConfigObjectId,
  ] = useState<number | null>(null)

  // I18: published STG / ODS versions of each object for the column "Mapping"
  // (re-read after every publication in the mapping panel and when another panel is opened or closed).
  const [
    mappingStatus,
    setMappingStatus,
  ] = useState<Map<number, ObjectLoadStatus>>(new Map())

  const [
    mappingRevision,
    setMappingRevision,
  ] = useState(0)

  useEffect(() => {
    let cancelled = false

    getObjectLoadStatus()
      .then(rows => {
        if (!cancelled) {
          setMappingStatus(new Map(rows.map(row => [row.source_object_id, row])))
        }
      })
      .catch(() => {
        // Without the status the column shows a dash; the list itself still works.
      })

    return () => {
      cancelled = true
    }
  }, [configObjectId, mappingRevision])

  const [
    systems,
    setSystems,
  ] = useState<IntegrationSourceSystem[]>([])

  const [
    objects,
    setObjects,
  ] = useState<IntegrationSourceObject[]>([])

  const [
    selectedSystemId,
    setSelectedSystemId,
  ] = useState<number | null>(null)

  const [
    loading,
    setLoading,
  ] = useState(true)

  const [
    error,
    setError,
  ] = useState<string | null>(null)

  // I10: result of the schema snapshot taken right after an object of a database source was added or renamed
  const [
    notice,
    setNotice,
  ] = useState<string | null>(null)

  const [
    editorMode,
    setEditorMode,
  ] = useState<EditorMode>(null)

  const [
    saving,
    setSaving,
  ] = useState(false)

  const [
    changingKey,
    setChangingKey,
  ] = useState<string | null>(null)

  const [
    editingSystem,
    setEditingSystem,
  ] = useState<IntegrationSourceSystem | null>(null)

  const [
    systemCode,
    setSystemCode,
  ] = useState('')

  const [
    systemName,
    setSystemName,
  ] = useState('')

  const [
    sourceType,
    setSourceType,
  ] = useState('POSTGRESQL')

  const [
    systemDescription,
    setSystemDescription,
  ] = useState('')

  // I13-16: module of the source (required in the form), active modules and the list filter
  const [
    systemModule,
    setSystemModule,
  ] = useState('')

  const [
    moduleOptions,
    setModuleOptions,
  ] = useState<IntegrationModuleOption[]>([])

  const [
    moduleFilter,
    setModuleFilter,
  ] = useState('')

  useEffect(() => {
    let cancelled = false
    getIntegrationModuleOptions()
      .then(options => {
        if (!cancelled) {
          setModuleOptions(options)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setModuleOptions([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const [
    editingObject,
    setEditingObject,
  ] = useState<IntegrationSourceObject | null>(null)

  const [
    objectSystemId,
    setObjectSystemId,
  ] = useState<number | null>(null)

  const [
    sourceSchema,
    setSourceSchema,
  ] = useState('')

  const [
    sourceObject,
    setSourceObject,
  ] = useState('')

  const [
    objectType,
    setObjectType,
  ] = useState('TABLE')

  const [
    loadStrategy,
    setLoadStrategy,
  ] = useState('FULL')

  const [
    watermarkColumn,
    setWatermarkColumn,
  ] = useState('')

  const [
    targetSchema,
    setTargetSchema,
  ] = useState('')

  const [
    targetObject,
    setTargetObject,
  ] = useState('')

  const [
    loadOrder,
    setLoadOrder,
  ] = useState('100')

  const [
    objectDescription,
    setObjectDescription,
  ] = useState('')

  // I03-05: usage of the edited object; schema and name are editable only while it is not used
  // the answer is kept with its object id, so a late answer for another object is never shown
  const [
    usageAnswer,
    setUsageAnswer,
  ] = useState<{ id: number, usage: SourceObjectUsage } | null>(null)

  const editingObjectId =
    editorMode === 'edit'
      ? editingObject?.source_object_id ?? null
      : null

  useEffect(() => {
    if (editingObjectId === null) {
      return
    }
    let cancelled = false
    getIntegrationSourceObjectUsage(editingObjectId)
      .then(usage => {
        if (!cancelled) {
          setUsageAnswer({ id: editingObjectId, usage })
        }
      })
      .catch(() => {
        if (!cancelled) {
          // unknown usage: keep schema and name locked
          setUsageAnswer({ id: editingObjectId, usage: { in_use: true, tables: [] } })
        }
      })
    return () => {
      cancelled = true
    }
  }, [editingObjectId])

  const objectUsage =
    usageAnswer !== null && usageAnswer.id === editingObjectId
      ? usageAnswer.usage
      : null

  const identityEditable =
    editorMode === 'edit'
    && objectUsage !== null
    && !objectUsage.in_use


  async function loadAll() {
    try {
      setLoading(true)
      setError(null)

      const [
        systemResult,
        objectResult,
      ] = await Promise.all([
        getIntegrationSourceSystems(),
        getIntegrationSourceObjects(),
      ])

      setSystems(systemResult)
      setObjects(objectResult)

      setSelectedSystemId(
        current => {
          if (
            current !== null
            && systemResult.some(
              item =>
                item.source_system_id === current,
            )
          ) {
            return current
          }

          return (
            systemResult[0]?.source_system_id
            ?? null
          )
        },
      )
    } catch (loadError) {
      setError(
        errorMessage(
          loadError,
        ),
      )
    } finally {
      setLoading(false)
    }
  }


  useEffect(() => {
    let cancelled = false

    void Promise.all([
      getIntegrationSourceSystems(),
      getIntegrationSourceObjects(),
    ])
      .then(([
        systemResult,
        objectResult,
      ]) => {
        if (cancelled) {
          return
        }

        setSystems(systemResult)
        setObjects(objectResult)

        setSelectedSystemId(
          current => {
            if (
              current !== null
              && systemResult.some(
                item =>
                  item.source_system_id === current,
              )
            ) {
              return current
            }

            return (
              systemResult[0]?.source_system_id
              ?? null
            )
          },
        )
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
  }, [])


  function closeEditor() {
    if (saving) {
      return
    }

    setEditorMode(null)
    setEditingSystem(null)
    setEditingObject(null)
  }


  function openCreateSystem() {
    setEditingSystem(null)
    setSystemCode('')
    setSystemName('')
    setSourceType('POSTGRESQL')
    setSystemDescription('')
    setSystemModule('')
    setEditorMode('create')
    setError(null)
  }


  function openEditSystem(
    item: IntegrationSourceSystem,
  ) {
    setEditingSystem(item)
    setSystemCode(item.code)
    setSystemName(item.name)
    setSourceType(item.source_type)
    setSystemDescription(
      item.description ?? '',
    )
    setSystemModule(item.module_code ?? '')
    setEditorMode('edit')
    setError(null)
  }


  function openCreateObject() {
    const defaultSystemId =
      selectedSystemId
      ?? systems[0]?.source_system_id
      ?? null

    setEditingObject(null)
    setObjectSystemId(defaultSystemId)
    setSourceSchema('')
    setSourceObject('')
    setObjectType('TABLE')
    setLoadStrategy('FULL')
    setWatermarkColumn('')
    setTargetSchema('')
    setTargetObject('')
    setLoadOrder('100')
    setObjectDescription('')
    setEditorMode('create')
    setError(null)
  }


  function openEditObject(
    item: IntegrationSourceObject,
  ) {
    setEditingObject(item)
    setObjectSystemId(
      item.source_system_id,
    )
    setSourceSchema(item.source_schema)
    setSourceObject(item.source_object)
    setObjectType(item.object_type)
    setLoadStrategy(item.load_strategy)
    setWatermarkColumn(
      item.watermark_column ?? '',
    )
    setTargetSchema(
      item.target_schema ?? '',
    )
    setTargetObject(
      item.target_object ?? '',
    )
    setLoadOrder(
      String(item.load_order),
    )
    setObjectDescription(
      item.description ?? '',
    )
    setEditorMode('edit')
    setError(null)
  }


  async function submitSystem(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault()

    try {
      setSaving(true)
      setError(null)

      if (editorMode === 'create') {
        await createIntegrationSourceSystem({
          code:
            systemCode.trim().toUpperCase(),
          name:
            systemName.trim(),
          source_type:
            sourceType.trim(),
          description:
            nullable(systemDescription),
          module_code:
            systemModule,
        })
      } else if (
        editorMode === 'edit'
        && editingSystem !== null
      ) {
        await updateIntegrationSourceSystem(
          editingSystem.source_system_id,
          {
            name:
              systemName.trim(),
            source_type:
              sourceType.trim(),
            description:
              nullable(systemDescription),
            module_code:
              systemModule,
          },
        )
      } else {
        return
      }

      closeEditor()
      await loadAll()
    } catch (saveError) {
      setError(
        errorMessage(
          saveError,
        ),
      )
    } finally {
      setSaving(false)
    }
  }


  async function deleteObject() {
    if (editingObject === null || !identityEditable) {
      return
    }

    const confirmed =
      await confirmAction({
        title: t('objectIdentity.deleteTitle'),
        message: t('objectIdentity.deleteMessage', {
          object: `${editingObject.source_schema}.${editingObject.source_object}`,
        }),
        confirmLabel: t('objectIdentity.delete'),
        cancelLabel: t('sourceConnection.cancel'),
      })

    if (!confirmed) {
      return
    }

    try {
      setSaving(true)
      setError(null)
      await deleteIntegrationSourceObject(editingObject.source_object_id)
      setEditorMode(null)
      setEditingObject(null)
      await loadAll()
    } catch (deleteError) {
      setError(errorMessage(deleteError))
    } finally {
      setSaving(false)
    }
  }


  async function submitObject(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault()

    if (objectSystemId === null) {
      setError(
        'Source system is required.',
      )
      return
    }

    const parsedLoadOrder =
      Number.parseInt(
        loadOrder,
        10,
      )

    if (
      !Number.isInteger(parsedLoadOrder)
      || parsedLoadOrder <= 0
    ) {
      setError(
        'Load order must be a positive integer.',
      )
      return
    }

    // I10: a new or renamed object of a database source gets its schema snapshot at once (the snapshot is taken
    // for every active object of the source: the database accepts only a complete one)
    let snapshotSystemId: number | null = null

    try {
      setSaving(true)
      setError(null)
      setNotice(null)

      if (apiCreate) {
        await createApiObject(objectSystemId, sourceObject.trim(), nullable(objectDescription))
      } else if (fileCreate) {
        await createFileObject(objectSystemId, sourceObject.trim(), nullable(objectDescription))
      } else if (editorMode === 'create') {
        await createIntegrationSourceObject({
          source_system_id:
            objectSystemId,
          source_schema:
            identifierOf(sourceSchema),
          source_object:
            identifierOf(sourceObject),
          object_type:
            objectType,
          load_strategy:
            loadStrategy,
          watermark_column:
            nullable(watermarkColumn),
          target_schema:
            nullable(targetSchema),
          target_object:
            nullable(targetObject),
          load_order:
            parsedLoadOrder,
          description:
            nullable(objectDescription),
        })
        snapshotSystemId = objectSystemIsDatabase ? objectSystemId : null
      } else if (
        editorMode === 'edit'
        && editingObject !== null
      ) {
        if (identityChanged) {
          await renameIntegrationSourceObject(
            editingObject.source_object_id,
            identifierOf(sourceSchema),
            identifierOf(sourceObject),
          )
          snapshotSystemId = objectSystemIsDatabase ? editingObject.source_system_id : null
        }
        if (objectFieldsChanged) {
        await updateIntegrationSourceObject(
          editingObject.source_object_id,
          {
            object_type:
              objectType,
            load_strategy:
              loadStrategy,
            watermark_column:
              nullable(watermarkColumn),
            target_schema:
              nullable(targetSchema),
            target_object:
              nullable(targetObject),
            load_order:
              parsedLoadOrder,
            description:
              nullable(objectDescription),
          },
        )
        }
      } else {
        return
      }

      closeEditor()
      await loadAll()

      if (snapshotSystemId !== null) {
        try {
          const result = await captureSourceSnapshot(snapshotSystemId)
          setNotice(t('objectIdentity.snapshotAfterSave', {
            objects: result.objects_captured,
            columns: result.columns_captured,
          }))
        } catch (snapshotError) {
          setError(t('objectIdentity.snapshotAfterSaveFailed', { reason: errorMessage(snapshotError) }))
        }
      }
    } catch (saveError) {
      setError(
        errorMessage(
          saveError,
        ),
      )
    } finally {
      setSaving(false)
    }
  }


  async function changeSystemState(
    item: IntegrationSourceSystem,
  ) {
    const nextState =
      !item.is_active

    const confirmed =
      await confirmAction({
        title:
          nextState
            ? 'Enable source system?'
            : 'Disable source system?',
        message:
          `${item.code} will be ${
            nextState
              ? 'enabled'
              : 'disabled'
          }.`,
        detail:
          'The source system remains in configuration history. No integration metadata is physically deleted.',
        confirmLabel:
          nextState
            ? 'Enable'
            : 'Disable',
      })

    if (!confirmed) {
      return
    }

    const key =
      `system:${item.source_system_id}`

    try {
      setChangingKey(key)
      setError(null)

      await setIntegrationSourceSystemActive(
        item.source_system_id,
        nextState,
      )

      await loadAll()
    } catch (stateError) {
      setError(
        errorMessage(
          stateError,
        ),
      )
    } finally {
      setChangingKey(null)
    }
  }


  async function changeObjectState(
    item: IntegrationSourceObject,
  ) {
    const nextState =
      !item.is_active

    const confirmed =
      await confirmAction({
        title:
          nextState
            ? 'Enable source object?'
            : 'Disable source object?',
        message:
          `${item.source_schema}.${item.source_object} will be ${
            nextState
              ? 'enabled'
              : 'disabled'
          }.`,
        detail:
          'The source object remains in configuration history. No source or DWH data is physically deleted.',
        confirmLabel:
          nextState
            ? 'Enable'
            : 'Disable',
      })

    if (!confirmed) {
      return
    }

    const key =
      `object:${item.source_object_id}`

    try {
      setChangingKey(key)
      setError(null)

      await setIntegrationSourceObjectActive(
        item.source_object_id,
        nextState,
      )

      await loadAll()
    } catch (stateError) {
      setError(
        errorMessage(
          stateError,
        ),
      )
    } finally {
      setChangingKey(null)
    }
  }


  // Save is enabled only when the form differs from the saved record
  // (create: when the required fields are filled).
  const systemChanged =
    editorMode === 'create'
      ? systemCode.trim() !== ''
        && systemName.trim() !== ''
        && sourceType.trim() !== ''
        && systemModule !== ''
      : editingSystem !== null
        && systemModule !== ''
        && (
          systemModule !== (editingSystem.module_code ?? '')
          || systemName.trim() !== editingSystem.name
          || sourceType.trim() !== editingSystem.source_type
          || nullable(systemDescription)
            !== (editingSystem.description ?? null)
        )

  // I10: the schema and name of an object of an Oracle source are saved as Oracle stores them (upper case).
  const objectSystemIsOracle =
    (systems.find(item => item.source_system_id === objectSystemId)?.source_type ?? '').trim().toUpperCase() === 'ORACLE'
  const objectSystemIsDatabase =
    ['POSTGRESQL', 'ORACLE'].includes(
      (systems.find(item => item.source_system_id === objectSystemId)?.source_type ?? '').trim().toUpperCase())
  const identifierOf = (text: string): string => (objectSystemIsOracle ? oracleIdentifier(text) : text.trim())

  const identityChanged =
    editorMode === 'edit'
    && editingObject !== null
    && identityEditable
    && sourceSchema.trim() !== ''
    && sourceObject.trim() !== ''
    && (
      identifierOf(sourceSchema) !== editingObject.source_schema
      || identifierOf(sourceObject) !== editingObject.source_object
    )

  const objectFieldsChanged =
    editorMode === 'edit'
    && editingObject !== null
        && (
          objectType !== editingObject.object_type
          || loadStrategy !== editingObject.load_strategy
          || nullable(watermarkColumn)
            !== (editingObject.watermark_column ?? null)
          || nullable(targetSchema)
            !== (editingObject.target_schema ?? null)
          || nullable(targetObject)
            !== (editingObject.target_object ?? null)
          || loadOrder.trim() !== String(editingObject.load_order)
          || nullable(objectDescription)
            !== (editingObject.description ?? null)
        )

  // I11: an object of an API source is an HTTP request: only its code (schema api, type API).
  const objectSystemIsApi =
    (systems.find(item => item.source_system_id === objectSystemId)?.source_type ?? '').trim().toUpperCase() === 'API'
  const apiCreate = editorMode === 'create' && objectSystemIsApi
  const apiEdit = editorMode === 'edit' && editingObject?.object_type === 'API'
  // I12: an object of a file source is a set of files in the folder of the source: only its code (schema file).
  const objectSystemIsFile =
    (systems.find(item => item.source_system_id === objectSystemId)?.source_type ?? '').trim().toUpperCase() === 'FILE'
  const fileCreate = editorMode === 'create' && objectSystemIsFile
  const fileEdit = editorMode === 'edit' && editingObject?.object_type === 'FILE'
  const codeCreate = apiCreate || fileCreate

  const objectChanged =
    editorMode === 'create'
      ? objectSystemId !== null
        && (codeCreate || sourceSchema.trim() !== '')
        && sourceObject.trim() !== ''
      : identityChanged || objectFieldsChanged


  const filteredObjects =
    selectedSystemId === null
      ? objects
      : objects.filter(
          item =>
            item.source_system_id
            === selectedSystemId,
        )


  return (
    <section className="admin-integrations-page">
      <header className="workspace-header">
        <div>
          <div className="breadcrumb">
            <Trans i18nKey="batch.tr0194" />
          </div>

          <h1>
            <Trans i18nKey="batch.tr0429" />
          </h1>

          <p>
            <Trans i18nKey="batch.tr0209" />
          </p>
        </div>

        <div className="admin-integrations-summary">
          <span className="badge badge-accent">
            {systems.length} SYSTEMS
          </span>

          <span className="badge">
            {objects.length} OBJECTS
          </span>
        </div>
      </header>

      <nav className="admin-integrations-tabs">
        <button
          type="button"
          className={
            mode === 'systems'
              ? 'admin-integrations-tab active'
              : 'admin-integrations-tab'
          }
          onClick={
            () => {
              setMode('systems')
              closeEditor()
            }
          }
        >
          <Trans i18nKey="batch.tr0211" />
        </button>

        <button
          type="button"
          className={
            mode === 'objects'
              ? 'admin-integrations-tab active'
              : 'admin-integrations-tab'
          }
          onClick={
            () => {
              setMode('objects')
              closeEditor()
            }
          }
        >
          <Trans i18nKey="batch.tr0208" />
        </button>
      </nav>

      {
        error
          ? (
              <div className="error">
                <strong>
                  <Trans i18nKey="batch.tr0198" />
                </strong>

                <span>
                  {error}
                </span>
              </div>
            )
          : null
      }

      {notice ? <p className="admin-integrations-identity-note" role="status">{notice}</p> : null}

      {
        mode === 'systems'
          ? (
              <>
                <div className="admin-integrations-toolbar">
                  <div>
                    <Trans i18nKey="batch.tr0204" />
                  </div>

                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={openCreateSystem}
                  >
                    <Trans i18nKey="batch.tr0191" />
                  </button>
                </div>

                {
                  editorMode
                    ? (
                        <section className="admin-integrations-editor">
                          <h3>
                            {
                              editorMode === 'create'
                                ?<Trans i18nKey="batch.tr0191" />
                                : `Edit ${systemCode}`
                            }
                          </h3>

                          <form
                            className="admin-integrations-form"
                            onSubmit={submitSystem}
                          >
                            <label>
                              <span><Trans i18nKey="batch.tr0093" /></span>
                              <input
                                required
                                maxLength={64}
                                readOnly={
                                  editorMode === 'edit'
                                }
                                value={systemCode}
                                onChange={
                                  event =>
                                    setSystemCode(
                                      event.target.value
                                        .toUpperCase(),
                                    )
                                }
                              />
                            </label>

                            <label>
                              <span><Trans i18nKey="batch.tr0092" /></span>
                              <input
                                required
                                value={systemName}
                                onChange={
                                  event =>
                                    setSystemName(
                                      event.target.value,
                                    )
                                }
                              />
                            </label>

                            <label>
                              <span><Trans i18nKey="batch.tr0230" /></span>
                              <select
                                required
                                value={sourceType}
                                onChange={
                                  event =>
                                    setSourceType(
                                      event.target.value,
                                    )
                                }
                              >
                                {
                                  (
                                    SOURCE_TYPES.includes(sourceType)
                                      ? SOURCE_TYPES
                                      : [sourceType, ...SOURCE_TYPES]
                                  ).map(
                                    value => (
                                      <option key={value} value={value}>
                                        {value}
                                      </option>
                                    ),
                                  )
                                }
                              </select>
                            </label>

                            <label>
                              <span>{t('sourceModule.label')}</span>
                              <select
                                required
                                value={systemModule}
                                title={t('sourceModule.hint')}
                                onChange={
                                  event =>
                                    setSystemModule(
                                      event.target.value,
                                    )
                                }
                              >
                                <option value="">{t('sourceModule.choose')}</option>
                                {
                                  systemModule !== ''
                                  && !moduleOptions.some(item => item.module_code === systemModule)
                                    ? (
                                        <option value={systemModule}>
                                          {systemModule} ({t('sourceModule.disabled')})
                                        </option>
                                      )
                                    : null
                                }
                                {
                                  moduleOptions.map(
                                    item => (
                                      <option key={item.module_code} value={item.module_code}>
                                        {item.module_code} — {item.module_name}
                                      </option>
                                    ),
                                  )
                                }
                              </select>
                            </label>

                            <label className="wide">
                              <span><Trans i18nKey="batch.tr0223" /></span>
                              <textarea
                                rows={3}
                                value={systemDescription}
                                onChange={
                                  event =>
                                    setSystemDescription(
                                      event.target.value,
                                    )
                                }
                              />
                            </label>

                            <div className="admin-integrations-form-actions wide">
                              <button
                                type="button"
                                className="admin-secondary-button"
                                disabled={saving}
                                onClick={closeEditor}
                              >
                                <Trans i18nKey="batch.tr0222" />
                              </button>

                              <button
                                type="submit"
                                className="admin-primary-button"
                                disabled={saving || !systemChanged}
                              >
                                {
                                  saving
                                    ?<Trans i18nKey="batch.tr0221" />
                                    :<Trans i18nKey="batch.tr0220" />
                                }
                              </button>
                            </div>
                          </form>
                        </section>
                      )
                    : null
                }

                {
                  (() => {
                    const connectionSystem =
                      systems.find(
                        item =>
                          item.source_system_id === connectionSystemId,
                      )

                    return connectionSystem
                      ? (
                          <SourceConnectionPanel
                            key={connectionSystem.source_system_id}
                            system={connectionSystem}
                            onClose={() => setConnectionSystemId(null)}
                          />
                        )
                      : null
                  })()
                }

                {
                  loading && systems.length === 0
                    ? (
                        <div className="loading-panel">
                          <Trans i18nKey="batch.tr0203" />
                        </div>
                      )
                    : (
                        <>
                        <div className="admin-integrations-module-filter">
                          <label>
                            <span>{t('sourceModule.filter')}</span>
                            <select
                              value={moduleFilter}
                              onChange={event => setModuleFilter(event.target.value)}
                            >
                              <option value="">{t('sourceModule.all')}</option>
                              {
                                [...new Set(systems.map(item => item.module_code ?? ''))]
                                  .filter(code => code !== '')
                                  .sort()
                                  .map(code => (
                                    <option key={code} value={code}>{code}</option>
                                  ))
                              }
                            </select>
                          </label>
                        </div>
                        <div className="data-table-wrapper">
                          <table className="data-table">
                            <thead>
                              <tr>
                                <th><Trans i18nKey="batch.tr0093" /></th>
                                <th><Trans i18nKey="batch.tr0092" /></th>
                                <th><Trans i18nKey="batch.tr0185" /></th>
                                <th>{t('sourceModule.column')}</th>
                                <th><Trans i18nKey="batch.tr0206" /></th>
                                <th><Trans i18nKey="batch.tr0036" /></th>
                                <th><Trans i18nKey="batch.tr0072" /></th>
                                <th><Trans i18nKey="batch.tr0215" /></th>
                              </tr>
                            </thead>

                            <tbody>
                              {
                                systems
                                  .filter(item => moduleFilter === '' || item.module_code === moduleFilter)
                                  .map(
                                  item => {
                                    const key =
                                      `system:${item.source_system_id}`

                                    return (
                                      <tr key={item.source_system_id}>
                                        <td>
                                          <strong className="code-value">
                                            {item.code}
                                          </strong>
                                        </td>

                                        <td>
                                          {item.name}
                                        </td>

                                        <td>
                                          {item.source_type}
                                        </td>

                                        <td>
                                          <span title={item.module_name ?? ''}>
                                            {item.module_code ?? '—'}
                                          </span>
                                        </td>

                                        <td>
                                          {item.object_count}
                                        </td>

                                        <td>
                                          <span
                                            className={
                                              item.is_active
                                                ? 'badge badge-success'
                                                : 'badge'
                                            }
                                          >
                                            {
                                              item.is_active
                                                ? 'ACTIVE'
                                                : 'DISABLED'
                                            }
                                          </span>
                                        </td>

                                        <td>
                                          {
                                            formatDateTime(
                                              item.updated_at,
                                            )
                                          }
                                        </td>

                                        <td>
                                          <div className="admin-integration-row-actions">
                                            <button
                                              type="button"
                                              className="admin-link-button"
                                              onClick={
                                                () =>
                                                  openEditSystem(
                                                    item,
                                                  )
                                              }
                                            >
                                              <Trans i18nKey="batch.tr0218" />
                                            </button>

                                            <button
                                              type="button"
                                              className="admin-link-button"
                                              onClick={
                                                () =>
                                                  setConnectionSystemId(
                                                    item.source_system_id,
                                                  )
                                              }
                                            >
                                              <Trans i18nKey="sourceConnection.open" />
                                            </button>

                                            <button
                                              type="button"
                                              className="admin-link-button"
                                              disabled={
                                                changingKey !== null
                                              }
                                              onClick={
                                                () => {
                                                  void changeSystemState(
                                                    item,
                                                  )
                                                }
                                              }
                                            >
                                              {
                                                changingKey === key
                                                  ?<Trans i18nKey="batch.tr0115" />
                                                  : item.is_active
                                                    ?<Trans i18nKey="batch.tr0217" />
                                                    :<Trans i18nKey="batch.tr0219" />
                                              }
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    )
                                  },
                                )
                              }
                            </tbody>
                          </table>
                        </div>
                        </>
                      )
                }
              </>
            )
          : mode === 'objects'
            ? (
              <>
                <div className="admin-integrations-toolbar">
                  <label className="admin-integrations-filter">
                    <span>
                      <Trans i18nKey="batch.tr0227" />
                    </span>

                    <select
                      value={
                        selectedSystemId
                        ?? ''
                      }
                      onChange={
                        event => {
                          const value =
                            event.target.value

                          setSelectedSystemId(
                            value === ''
                              ? null
                              : Number(value),
                          )
                        }
                      }
                    >
                      <option value="">
                        <Trans i18nKey="batch.tr0226" />
                      </option>

                      {
                        systems.map(
                          item => (
                            <option
                              key={item.source_system_id}
                              value={item.source_system_id}
                            >
                              {item.code}  {item.name}
                            </option>
                          ),
                        )
                      }
                    </select>
                  </label>

                  <button
                    type="button"
                    className="admin-primary-button"
                    disabled={systems.length === 0}
                    onClick={openCreateObject}
                  >
                    <Trans i18nKey="batch.tr0190" />
                  </button>
                </div>

                {
                  editorMode
                    ? (
                        <section className="admin-integrations-editor">
                          <h3>
                            {
                              editorMode === 'create'
                                ?<Trans i18nKey="batch.tr0190" />
                                : (
                                    `Edit ${sourceSchema}.`
                                    + sourceObject
                                  )
                            }
                          </h3>

                          <form
                            className="admin-integrations-form"
                            onSubmit={submitObject}
                          >
                            <label>
                              <span><Trans i18nKey="batch.tr0227" /></span>
                              <select
                                required
                                disabled={
                                  editorMode === 'edit'
                                }
                                value={
                                  objectSystemId
                                  ?? ''
                                }
                                onChange={
                                  event =>
                                    setObjectSystemId(
                                      Number(
                                        event.target.value,
                                      ),
                                    )
                                }
                              >
                                {
                                  systems.map(
                                    item => (
                                      <option
                                        key={item.source_system_id}
                                        value={item.source_system_id}
                                      >
                                        {item.code}
                                      </option>
                                    ),
                                  )
                                }
                              </select>
                            </label>

                            {codeCreate ? null : (
                            <label>
                              <span><Trans i18nKey="batch.tr0216" /></span>
                              <input
                                required
                                readOnly={
                                  editorMode === 'edit'
                                  && !identityEditable
                                }
                                value={sourceSchema}
                                onChange={
                                  event =>
                                    setSourceSchema(
                                      event.target.value,
                                    )
                                }
                              />
                            </label>
                            )}

                            <label>
                              <span>{apiCreate ? t('apiRequest.code') : fileCreate ? t('fileSource.code') : <Trans i18nKey="batch.tr0224" />}</span>
                              <input
                                required
                                readOnly={
                                  editorMode === 'edit'
                                  && !identityEditable
                                }
                                value={sourceObject}
                                onChange={
                                  event =>
                                    setSourceObject(
                                      event.target.value,
                                    )
                                }
                              />
                            </label>

                            {
                              objectSystemIsOracle && !codeCreate
                                ? <p className="wide admin-integrations-identity-note">{t('objectIdentity.oracleCase')}</p>
                                : null
                            }

                            <label>
                              <span><Trans i18nKey="batch.tr0205" /></span>
                              <select
                                value={apiCreate ? 'API' : fileCreate ? 'FILE' : objectType}
                                disabled={apiCreate || apiEdit || fileCreate || fileEdit}
                                onChange={
                                  event =>
                                    setObjectType(
                                      event.target.value,
                                    )
                                }
                              >
                                <option value="TABLE">
                                  TABLE
                                </option>

                                <option value="VIEW">
                                  VIEW
                                </option>

                                {apiCreate || apiEdit ? <option value="API">API</option> : null}
                                {fileCreate || fileEdit ? <option value="FILE">FILE</option> : null}
                              </select>
                            </label>

                            {
                              editorMode === 'edit'
                                ? (
                                    <p className="wide admin-integrations-identity-note">
                                      {
                                        objectUsage === null
                                          ? t('objectIdentity.checking')
                                          : objectUsage.in_use
                                            ? t('objectIdentity.locked', {
                                                tables: objectUsage.tables.join(', ') || '—',
                                              })
                                            : t('objectIdentity.editable')
                                      }
                                    </p>
                                  )
                                : null
                            }

                            <label className="wide">
                              <span><Trans i18nKey="batch.tr0223" /></span>
                              <textarea
                                rows={3}
                                value={objectDescription}
                                onChange={
                                  event =>
                                    setObjectDescription(
                                      event.target.value,
                                    )
                                }
                              />
                            </label>

                            <div className="admin-integrations-form-actions wide">
                              <button
                                type="button"
                                className="admin-secondary-button"
                                disabled={saving}
                                onClick={closeEditor}
                              >
                                <Trans i18nKey="batch.tr0222" />
                              </button>

                              {
                                identityEditable
                                  ? (
                                      <button
                                        type="button"
                                        className="admin-secondary-button"
                                        disabled={saving}
                                        onClick={() => { void deleteObject() }}
                                      >
                                        {t('objectIdentity.delete')}
                                      </button>
                                    )
                                  : null
                              }

                              <button
                                type="submit"
                                className="admin-primary-button"
                                disabled={saving || !objectChanged}
                              >
                                {
                                  saving
                                    ?<Trans i18nKey="batch.tr0221" />
                                    :<Trans i18nKey="batch.tr0220" />
                                }
                              </button>
                            </div>
                          </form>
                        </section>
                      )
                    : null
                }

                {
                  (() => {
                    const configObject =
                      objects.find(
                        item =>
                          item.source_object_id === configObjectId,
                      )

                    return configObject
                      ? (
                          <ObjectConfigPanel
                            key={configObject.source_object_id}
                            sourceObject={configObject}
                            onClose={() => setConfigObjectId(null)}
                            onPublished={() => setMappingRevision(value => value + 1)}
                          />
                        )
                      : null
                  })()
                }

                {
                  loading && objects.length === 0
                    ? (
                        <div className="loading-panel">
                          <Trans i18nKey="batch.tr0202" />
                        </div>
                      )
                    : (
                        <div className="data-table-wrapper">
                          <table className="data-table admin-integration-object-table">
                            <thead>
                              <tr>
                                <th><Trans i18nKey="batch.tr0042" /></th>
                                <th><Trans i18nKey="batch.tr0185" /></th>
                                <th><Trans i18nKey="batch.tr0036" /></th>
                                <th><Trans i18nKey="objectConfig.open" /></th>
                                <th><Trans i18nKey="batch.tr0215" /></th>
                              </tr>
                            </thead>

                            <tbody>
                              {
                                filteredObjects.map(
                                  item => {
                                    const key =
                                      `object:${item.source_object_id}`

                                    return (
                                      <tr key={item.source_object_id}>
                                        <td>
                                          <strong>
                                            {item.source_system_code}
                                          </strong>
                                          <br />
                                          <code>
                                            {item.source_schema}.{item.source_object}
                                          </code>
                                        </td>

                                        <td>
                                          {item.object_type}
                                        </td>

                                        <td>
                                          <span
                                            className={
                                              item.is_active
                                                ? 'badge badge-success'
                                                : 'badge'
                                            }
                                          >
                                            {
                                              item.is_active
                                                ? 'ACTIVE'
                                                : 'DISABLED'
                                            }
                                          </span>
                                        </td>

                                        <td>
                                          <MappingCell status={mappingStatus.get(item.source_object_id)} />
                                        </td>

                                        <td>
                                          <div className="admin-integration-row-actions">
                                            <button
                                              type="button"
                                              className="admin-link-button"
                                              onClick={
                                                () =>
                                                  openEditObject(
                                                    item,
                                                  )
                                              }
                                            >
                                              <Trans i18nKey="batch.tr0218" />
                                            </button>

                                            <button
                                              type="button"
                                              className="admin-link-button"
                                              onClick={
                                                () =>
                                                  setConfigObjectId(
                                                    item.source_object_id,
                                                  )
                                              }
                                            >
                                              <Trans i18nKey="objectConfig.open" />
                                            </button>

                                            <button
                                              type="button"
                                              className="admin-link-button"
                                              disabled={
                                                changingKey !== null
                                              }
                                              onClick={
                                                () => {
                                                  void changeObjectState(
                                                    item,
                                                  )
                                                }
                                              }
                                            >
                                              {
                                                changingKey === key
                                                  ?<Trans i18nKey="batch.tr0115" />
                                                  : item.is_active
                                                    ?<Trans i18nKey="batch.tr0217" />
                                                    :<Trans i18nKey="batch.tr0219" />
                                              }
                                            </button>
                                          </div>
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


export default AdminIntegrationsPage


// I18: published STG / ODS versions and their tables; DRIFT is marked, nothing published is shown dimmed.
function MappingCell({ status }: { status: ObjectLoadStatus | undefined }) {
  const { t } = useTranslation()

  if (status === undefined) {
    return <span className="integration-run-muted">—</span>
  }

  const lines: { key: string, text: string, drift: boolean }[] = []

  if (status.load_version_no !== null) {
    lines.push({
      key: 'stg',
      text: `STG v${status.load_version_no} · ${status.stg_schema ?? 'stg'}.${status.stg_table ?? '?'}`,
      drift: status.load_status === 'DRIFT',
    })
  }

  if (status.ods_version_no !== null) {
    lines.push({
      key: 'ods',
      text: `ODS v${status.ods_version_no} · ods.${status.ods_table ?? '?'}`,
      drift: status.ods_status === 'DRIFT',
    })
  }

  if (lines.length === 0) {
    return <span className="integration-run-muted">{t('objectConfig.mappingNone')}</span>
  }

  return (
    <>
      {
        lines.map(line => (
          <div key={line.key}>
            <code>{line.text}</code>
            {line.drift && <>{' '}<span className="badge badge-warning">DRIFT</span></>}
          </div>
        ))
      }
    </>
  )
}
