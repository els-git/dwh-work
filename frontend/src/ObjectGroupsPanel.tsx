import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

import { confirmAction } from './confirmAction'
import { formatDateTime } from './dateTime'
import './LoadsPage.css'
import {
  getObjectGroups,
  resumeObjectGroupRun,
  saveObjectGroup,
  saveObjectGroupSchedule,
  startObjectGroupRun,
  stopObjectGroupRun,
  type GroupObject,
  type GroupRun,
  type GroupSchedule,
  type ObjectGroup,
  type ScheduleFrequency,
  type ScheduleRunKind,
} from './integrationAdminApi'
import { maskTime, normalTime } from './scheduleTime'


// I15: tab "Groups" of the section "Data loads". A group runs its objects step by step (G2); an error stops the
// group and the run can be continued from that object (G3); one run kind for the whole group (G7); one schedule
// per group without retries (G6); "Stop" lets the loading object finish (G10). The database checks the session and
// the right to run objects; the dispatcher queues the objects. State updates happen after the await; responses of
// older requests are ignored.

const REFRESH_MS = 15000
const FREQUENCIES: ScheduleFrequency[] = ['EVERY_MINUTES', 'EVERY_HOURS', 'DAILY', 'WEEKLY']
const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 7]

interface MemberDraft {
  source_object_id: number
  step_no: string
}

interface GroupDraft {
  code: string
  name: string
  description: string
  isActive: boolean
  members: MemberDraft[]
}

interface ScheduleDraft {
  enabled: boolean
  frequency: ScheduleFrequency
  everyN: string
  atTime: string
  weekDays: number[]
  runKind: ScheduleRunKind
}

type Panel = { kind: 'edit', groupId: number | null } | { kind: 'schedule', groupId: number }
  | { kind: 'history', groupId: number } | null


function groupDraftOf(group: ObjectGroup | null): GroupDraft {
  if (group === null) {
    return { code: '', name: '', description: '', isActive: true, members: [] }
  }
  return {
    code: group.group_code,
    name: group.group_name,
    description: group.description ?? '',
    isActive: group.is_active,
    members: group.members.map(m => ({ source_object_id: m.source_object_id, step_no: String(m.step_no) })),
  }
}


function scheduleDraftOf(schedule: GroupSchedule | null): ScheduleDraft {
  if (schedule === null) {
    return { enabled: true, frequency: 'DAILY', everyN: '60', atTime: '06:00', weekDays: [1, 2, 3, 4, 5], runKind: 'RUN' }
  }
  return {
    enabled: schedule.enabled,
    frequency: schedule.frequency,
    everyN: schedule.every_n === null ? (schedule.frequency === 'EVERY_HOURS' ? '1' : '60') : String(schedule.every_n),
    atTime: schedule.at_time ?? '06:00',
    weekDays: schedule.week_days ?? [1, 2, 3, 4, 5],
    runKind: schedule.run_kind,
  }
}


const wholeNumber = (value: string) => /^\d+$/.test(value.trim()) ? Number(value) : Number.NaN


function groupProblem(draft: GroupDraft, isNew: boolean): string | null {
  if (isNew && !/^[A-Z][A-Z0-9_]{1,59}$/.test(draft.code.trim().toUpperCase())) {
    return 'group.invalid.code'
  }
  if (draft.name.trim() === '') {
    return 'group.invalid.name'
  }
  if (draft.members.length === 0) {
    return 'group.invalid.members'
  }
  if (draft.members.some(m => !(wholeNumber(m.step_no) >= 1 && wholeNumber(m.step_no) <= 99))) {
    return 'group.invalid.step'
  }
  return null
}


function scheduleProblem(draft: ScheduleDraft): string | null {
  if (draft.frequency === 'EVERY_MINUTES') {
    const n = wholeNumber(draft.everyN)
    return n >= 15 && n <= 720 ? null : 'schedule.invalid.minutes'
  }
  if (draft.frequency === 'EVERY_HOURS') {
    const n = wholeNumber(draft.everyN)
    return n >= 1 && n <= 24 ? null : 'schedule.invalid.hours'
  }
  if (normalTime(draft.atTime) === null) {
    return 'schedule.invalid.time'
  }
  if (draft.frequency === 'WEEKLY' && draft.weekDays.length === 0) {
    return 'schedule.invalid.weekDays'
  }
  return null
}


function badgeClass(status: string | null | undefined): string {
  if (status === 'SUCCESS' || status === 'STARTED') {
    return 'badge badge-success'
  }
  if (status === 'FAILED' || status === 'SKIPPED_NOT_READY') {
    return 'badge badge-danger'
  }
  if (status === 'RUNNING' || status === 'QUEUED' || status === 'WAITING' || status === 'SKIPPED_BUSY') {
    return 'badge badge-warning'
  }
  return 'badge'
}


const objectName = (o: GroupObject) => `${o.source_code}.${o.source_schema}.${o.source_object}`


function ObjectGroupsPanel() {
  const { t } = useTranslation()
  const [groups, setGroups] = useState<ObjectGroup[]>([])
  const [objects, setObjects] = useState<GroupObject[]>([])
  const [timeZone, setTimeZone] = useState('Asia/Baku')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [groupDraft, setGroupDraft] = useState<GroupDraft>(groupDraftOf(null))
  const [scheduleDraft, setScheduleDraft] = useState<ScheduleDraft>(scheduleDraftOf(null))
  const [addSearch, setAddSearch] = useState('')
  const [addObject, setAddObject] = useState('')
  const [addStep, setAddStep] = useState('1')
  const [busy, setBusy] = useState(false)
  const loadSeq = useRef(0)

  const objectById = useMemo(() => new Map(objects.map(o => [o.source_object_id, o])), [objects])

  const refresh = useCallback(async () => {
    const seq = ++loadSeq.current
    try {
      const result = await getObjectGroups()
      if (seq === loadSeq.current) {
        setGroups(result.groups)
        setObjects(result.objects)
        setTimeZone(result.time_zone)
        setError(null)
      }
    } catch (loadError) {
      if (seq === loadSeq.current) {
        setError(loadError instanceof Error ? loadError.message : String(loadError))
      }
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const first = window.setTimeout(() => {
      void refresh()
    }, 0)
    const timer = window.setInterval(() => {
      void refresh()
    }, REFRESH_MS)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
      loadSeq.current += 1
    }
  }, [refresh])

  // any change of the draft clears the message of the previous check
  function changeDraft(next: GroupDraft) {
    setGroupDraft(next)
    setActionError(null)
  }

  function open(next: Panel, group: ObjectGroup | null) {
    setPanel(next)
    setActionError(null)
    setNotice(null)
    if (next?.kind === 'edit') {
      setGroupDraft(groupDraftOf(group))
      setAddSearch('')
      setAddObject('')
      setAddStep(group === null || group.members.length === 0
        ? '1' : String(Math.max(...group.members.map(m => m.step_no))))
    }
    if (next?.kind === 'schedule' && group !== null) {
      setScheduleDraft(scheduleDraftOf(group.schedule))
    }
  }

  async function act<T>(work: () => Promise<T>, done: (result: T) => string) {
    setBusy(true)
    setNotice(null)
    try {
      const result = await work()
      setNotice(done(result))
      setActionError(null)
      void refresh()
      return true
    } catch (refused) {
      setActionError(refused instanceof Error ? refused.message : String(refused))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function saveGroup(groupId: number | null) {
    const problem = groupProblem(groupDraft, groupId === null)
    if (problem !== null) {
      setActionError(t(problem))
      return
    }
    const saved = await act(() => saveObjectGroup(groupId, {
      group_code: groupId === null ? groupDraft.code.trim().toUpperCase() : null,
      group_name: groupDraft.name.trim(),
      description: groupDraft.description.trim() === '' ? null : groupDraft.description.trim(),
      is_active: groupDraft.isActive,
      members: groupDraft.members.map(m => ({ source_object_id: m.source_object_id, step_no: Number(m.step_no) })),
    }), () => t('group.saved', { name: groupDraft.name.trim() }))
    if (saved) {
      setPanel(null)
    }
  }

  async function saveSchedule(group: ObjectGroup) {
    const problem = scheduleProblem(scheduleDraft)
    if (problem !== null) {
      setActionError(t(problem))
      return
    }
    const interval = scheduleDraft.frequency === 'EVERY_MINUTES' || scheduleDraft.frequency === 'EVERY_HOURS'
    const saved = await act(() => saveObjectGroupSchedule(group.group_id, {
      enabled: scheduleDraft.enabled,
      frequency: scheduleDraft.frequency,
      every_n: interval ? Number(scheduleDraft.everyN) : null,
      at_time: interval ? null : normalTime(scheduleDraft.atTime),
      week_days: scheduleDraft.frequency === 'WEEKLY' ? [...scheduleDraft.weekDays].sort((a, b) => a - b) : null,
      run_kind: scheduleDraft.runKind,
    }), result => result.enabled
      ? t('schedule.savedEnabled', { object: group.group_name, next: formatDateTime(result.next_run_at) })
      : t('schedule.savedDisabled', { object: group.group_name }))
    if (saved) {
      setPanel(null)
    }
  }

  async function start(group: ObjectGroup, kind: ScheduleRunKind) {
    const confirmed = await confirmAction({
      title: t(`group.run.${kind}`),
      message: t(`group.confirm.${kind}`, { group: group.group_name, n: group.members.length }),
      confirmLabel: t(`group.run.${kind}`),
      cancelLabel: t('loads.cancel'),
    })
    if (confirmed) {
      await act(() => startObjectGroupRun(group.group_id, kind),
        result => t('group.started', { id: result.group_run_id, group: group.group_name }))
    }
  }

  async function resume(group: ObjectGroup, run: GroupRun) {
    const confirmed = await confirmAction({
      title: t('group.resume'),
      message: t('group.confirm.resume', { group: group.group_name }),
      confirmLabel: t('group.resume'),
      cancelLabel: t('loads.cancel'),
    })
    if (confirmed) {
      await act(() => resumeObjectGroupRun(run.group_run_id),
        result => t('group.resumed', { id: result.group_run_id, n: result.items }))
    }
  }

  async function stop(group: ObjectGroup, run: GroupRun) {
    const confirmed = await confirmAction({
      title: t('group.stop'),
      message: t('group.confirm.stop', { group: group.group_name }),
      confirmLabel: t('group.stop'),
      cancelLabel: t('loads.cancel'),
    })
    if (confirmed) {
      await act(() => stopObjectGroupRun(run.group_run_id),
        result => result.stopped ? t('group.stopped') : t('group.stopping', { n: result.objects_loading }))
    }
  }

  function describeSchedule(schedule: GroupSchedule): string {
    let when: string
    if (schedule.frequency === 'EVERY_MINUTES') {
      when = t('schedule.everyMinutes', { n: schedule.every_n })
    } else if (schedule.frequency === 'EVERY_HOURS') {
      when = t('schedule.everyHours', { n: schedule.every_n })
    } else if (schedule.frequency === 'DAILY') {
      when = t('schedule.daily', { time: schedule.at_time })
    } else {
      const days = (schedule.week_days ?? []).map(day => t(`schedule.day.${day}`)).join(', ')
      when = t('schedule.weekly', { days, time: schedule.at_time })
    }
    return `${when} · ${t(`schedule.runKind.${schedule.run_kind}`)}`
  }

  // the steps of a draft in run order: objects of a step keep the order of the list
  function orderedSteps(members: MemberDraft[]): [number, MemberDraft[]][] {
    const steps = new Map<number, MemberDraft[]>()
    for (const m of members) {
      const step = wholeNumber(m.step_no)
      steps.set(step, [...(steps.get(step) ?? []), m])
    }
    return [...steps.entries()].sort((a, b) => a[0] - b[0])
  }

  function moveMember(index: number, delta: number) {
    const members = [...groupDraft.members]
    const target = index + delta
    if (target < 0 || target >= members.length) {
      return
    }
    [members[index], members[target]] = [members[target], members[index]]
    changeDraft({ ...groupDraft, members })
  }

  function addMember() {
    const id = Number(addObject)
    if (!id || groupDraft.members.some(m => m.source_object_id === id)) {
      return
    }
    changeDraft({ ...groupDraft, members: [...groupDraft.members, { source_object_id: id, step_no: addStep }] })
    setAddObject('')
  }

  function memberLabel(id: number): string {
    const o = objectById.get(id)
    return o ? objectName(o) : `#${id}`
  }

  function warnings(ids: number[]) {
    const notReady = ids.filter(id => !(objectById.get(id)?.ready ?? false)).map(memberLabel)
    const own = ids.filter(id => objectById.get(id)?.own_schedule_enabled ?? false).map(memberLabel)
    return (
      <>
        {notReady.length > 0
          ? <p className="group-warning">{t('group.warnNotReady', { objects: notReady.join(', ') })}</p>
          : null}
        {own.length > 0
          ? <p className="group-warning">{t('group.warnOwnSchedule', { objects: own.join(', ') })}</p>
          : null}
      </>
    )
  }

  function groupEditor(group: ObjectGroup | null) {
    const isNew = group === null
    const chosen = new Set(groupDraft.members.map(m => m.source_object_id))
    const needle = addSearch.trim().toLowerCase()
    const candidates = objects.filter(o => !chosen.has(o.source_object_id) && o.is_active
      && (needle === '' || objectName(o).toLowerCase().includes(needle)))
    return (
      <div className="schedule-editor group-editor">
        <label>
          {t('group.code')}
          <input type="text" value={groupDraft.code} disabled={!isNew} maxLength={60}
            placeholder="NIGHT_LOAD"
            onChange={event => changeDraft({ ...groupDraft, code: event.target.value.toUpperCase() })} />
        </label>
        <label>
          {t('group.name')}
          <input type="text" value={groupDraft.name} maxLength={200}
            onChange={event => changeDraft({ ...groupDraft, name: event.target.value })} />
        </label>
        <label className="group-wide">
          {t('group.description')}
          <input type="text" value={groupDraft.description} maxLength={1000}
            onChange={event => changeDraft({ ...groupDraft, description: event.target.value })} />
        </label>
        <label className="schedule-check">
          <input type="checkbox" checked={groupDraft.isActive}
            onChange={event => changeDraft({ ...groupDraft, isActive: event.target.checked })} />
          {t('group.active')}
        </label>

        <div className="group-wide">
          <strong>{t('group.members')}</strong>
          <p className="loads-muted">{t('group.membersHint')}</p>
          {groupDraft.members.length === 0
            ? <p className="loads-muted">{t('group.noMembers')}</p>
            : (
              <table className="data-table group-members">
                <thead>
                  <tr>
                    <th>{t('group.step')}</th>
                    <th>{t('schedule.col.object')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {groupDraft.members.map((m, index) => (
                    <tr key={m.source_object_id}>
                      <td>
                        <input type="number" className="group-step" min={1} max={99} value={m.step_no}
                          aria-label={t('group.step')}
                          onChange={event => changeDraft({ ...groupDraft, members: groupDraft.members.map(x =>
                            x.source_object_id === m.source_object_id ? { ...x, step_no: event.target.value } : x) })} />
                      </td>
                      <td>{memberLabel(m.source_object_id)}</td>
                      <td className="loads-actions">
                        <button type="button" className="loads-link" disabled={index === 0}
                          aria-label={t('group.up')} title={t('group.up')} onClick={() => moveMember(index, -1)}>↑</button>
                        <button type="button" className="loads-link" disabled={index === groupDraft.members.length - 1}
                          aria-label={t('group.down')} title={t('group.down')} onClick={() => moveMember(index, 1)}>↓</button>
                        <button type="button" className="loads-link" onClick={() => changeDraft({ ...groupDraft,
                          members: groupDraft.members.filter(x => x.source_object_id !== m.source_object_id) })}>
                          {t('group.remove')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          {groupDraft.members.length > 0 && groupProblem({ ...groupDraft, code: 'XX', name: 'x' }, false) === null
            ? (
              <ol className="group-order">
                {orderedSteps(groupDraft.members).map(([step, items]) => (
                  <li key={step}>
                    {t('group.stepN', { n: step })}: {items.map(m => memberLabel(m.source_object_id)).join(' → ')}
                  </li>
                ))}
              </ol>
            )
            : null}
          {warnings(groupDraft.members.map(m => m.source_object_id))}
        </div>

        <div className="group-wide group-add">
          <input type="search" value={addSearch} placeholder={t('group.addSearch')} aria-label={t('group.addSearch')}
            onChange={event => setAddSearch(event.target.value)} />
          <select value={addObject} aria-label={t('group.addObject')} onChange={event => setAddObject(event.target.value)}>
            <option value="">{t('group.addObject')}</option>
            {candidates.map(o => (
              <option key={o.source_object_id} value={o.source_object_id}>
                {objectName(o)}{o.ready ? '' : ` (${t('loads.noConfig')})`}
              </option>
            ))}
          </select>
          <label>
            {t('group.step')}
            <input type="number" className="group-step" min={1} max={99} value={addStep}
              onChange={event => setAddStep(event.target.value)} />
          </label>
          <button type="button" className="loads-link" disabled={addObject === ''} onClick={addMember}>
            {t('group.add')}
          </button>
        </div>

        <div className="schedule-editor-actions">
          <button type="button" className="loads-refresh" disabled={busy} onClick={() => { void saveGroup(group?.group_id ?? null) }}>
            {t('schedule.save')}
          </button>
          <button type="button" className="loads-link" disabled={busy} onClick={() => { setPanel(null); setActionError(null) }}>
            {t('schedule.cancel')}
          </button>
        </div>
        {actionError ? <div className="error schedule-error"><span>{actionError}</span></div> : null}
        <p className="loads-muted schedule-note">{t('group.noRunOnSave')}</p>
      </div>
    )
  }

  function scheduleEditor(group: ObjectGroup) {
    const draft = scheduleDraft
    const interval = draft.frequency === 'EVERY_MINUTES' || draft.frequency === 'EVERY_HOURS'
    return (
      <div className="schedule-editor">
        <label className="schedule-check">
          <input type="checkbox" checked={draft.enabled}
            onChange={event => setScheduleDraft({ ...draft, enabled: event.target.checked })} />
          {t('schedule.enabled')}
        </label>
        <label>
          {t('schedule.frequency')}
          <select value={draft.frequency}
            onChange={event => setScheduleDraft({ ...draft, frequency: event.target.value as ScheduleFrequency,
              everyN: event.target.value === 'EVERY_HOURS' ? '1' : event.target.value === 'EVERY_MINUTES' ? '60' : draft.everyN })}>
            {FREQUENCIES.map(value => <option key={value} value={value}>{t(`schedule.freq.${value}`)}</option>)}
          </select>
        </label>
        {interval
          ? (
            <label>
              {draft.frequency === 'EVERY_MINUTES' ? t('schedule.minutes') : t('schedule.hours')}
              <input type="number" min={draft.frequency === 'EVERY_MINUTES' ? 15 : 1}
                max={draft.frequency === 'EVERY_MINUTES' ? 720 : 24} value={draft.everyN}
                onChange={event => setScheduleDraft({ ...draft, everyN: event.target.value })} />
            </label>
          )
          : (
            <label>
              {t('schedule.time', { zone: timeZone })}
              <input type="text" className="schedule-time" inputMode="numeric" placeholder={t('schedule.timePlaceholder')}
                value={draft.atTime}
                onFocus={event => event.currentTarget.select()}
                onChange={event => setScheduleDraft({ ...draft, atTime: maskTime(event.target.value, (event.nativeEvent as InputEvent).data) })} />
            </label>
          )}
        {draft.frequency === 'WEEKLY'
          ? (
            <div className="schedule-days">
              {WEEK_DAYS.map(day => (
                <label key={day} className="schedule-check">
                  <input type="checkbox" checked={draft.weekDays.includes(day)}
                    onChange={event => setScheduleDraft({ ...draft, weekDays: event.target.checked
                      ? [...draft.weekDays, day] : draft.weekDays.filter(value => value !== day) })} />
                  {t(`schedule.day.${day}`)}
                </label>
              ))}
            </div>
          )
          : null}
        <label>
          {t('schedule.runKindLabel')}
          <select value={draft.runKind}
            onChange={event => setScheduleDraft({ ...draft, runKind: event.target.value as ScheduleRunKind })}>
            <option value="RUN">{t('schedule.runKind.RUN')}</option>
            <option value="FULL_RERUN">{t('schedule.runKind.FULL_RERUN')}</option>
          </select>
        </label>
        <div className="schedule-editor-actions">
          <button type="button" className="loads-refresh" disabled={busy} onClick={() => { void saveSchedule(group) }}>
            {t('schedule.save')}
          </button>
          <button type="button" className="loads-link" disabled={busy} onClick={() => { setPanel(null); setActionError(null) }}>
            {t('schedule.cancel')}
          </button>
        </div>
        {actionError ? <div className="error schedule-error"><span>{actionError}</span></div> : null}
        <p className="loads-muted schedule-note">{t('group.scheduleNote')}</p>
      </div>
    )
  }

  function runBlock(group: ObjectGroup, run: GroupRun, last: boolean) {
    return (
      <li key={run.group_run_id} className="group-run">
        <div>
          <span className={badgeClass(run.status)}>{t(`group.runStatus.${run.status}`)}</span>{' '}
          #{run.group_run_id} · {t(`schedule.runKind.${run.run_kind}`)} · {t(`schedule.trigger.${run.trigger_kind}`)}
          {' '}· {formatDateTime(run.started_at)} · {run.requested_by}
          {run.finished_at ? ` · ${t('group.finishedAt', { time: formatDateTime(run.finished_at) })}` : ''}
          {run.resumed_count > 0 ? ` · ${t('group.resumedCount', { n: run.resumed_count })}` : ''}
          {run.status === 'RUNNING' && run.stop_requested_at
            ? <small> · {t('group.stopRequested', { user: run.stop_requested_by ?? '' })}</small> : null}
        </div>
        {run.message ? <div><small>{run.message}</small></div> : null}
        <ol className="group-items">
          {run.items.map(item => (
            <li key={item.item_id}>
              {t('group.stepN', { n: item.step_no })}: {item.label}{' '}
              <span className={badgeClass(item.status)}>{t(`group.itemStatus.${item.status}`)}</span>
              {item.request_id !== null ? <small> #{item.request_id}</small> : null}
              {item.result_code ? <small> {item.result_code}</small> : null}
              {item.message && item.status !== 'SUCCESS' ? <div><small>{item.message}</small></div> : null}
            </li>
          ))}
        </ol>
        {last && (run.status === 'RUNNING' || run.status === 'FAILED' || run.status === 'CANCELLED')
          ? (
            <div className="loads-actions">
              {run.status === 'RUNNING' && !run.stop_requested_at
                ? <button type="button" className="loads-link" disabled={busy} onClick={() => { void stop(group, run) }}>{t('group.stop')}</button>
                : null}
              {run.status !== 'RUNNING'
                ? <button type="button" className="loads-link" disabled={busy || !group.is_active} onClick={() => { void resume(group, run) }}>{t('group.resume')}</button>
                : null}
            </div>
          )
          : null}
      </li>
    )
  }

  function historyBlock(group: ObjectGroup) {
    return (
      <div className="schedule-history">
        <div>
          <strong>{t('group.lastRuns')}</strong>
          {group.runs.length === 0
            ? <p className="loads-muted">{t('schedule.noRequests')}</p>
            : <ul>{group.runs.map((run, index) => runBlock(group, run, index === 0))}</ul>}
        </div>
        <div>
          <strong>{t('schedule.lastEvents')}</strong>
          {group.events.length === 0
            ? <p className="loads-muted">{t('schedule.noEvents')}</p>
            : (
              <ul>
                {group.events.map(event => (
                  <li key={event.event_id}>
                    <span className={badgeClass(event.event)}>{t(`group.event.${event.event}`)}</span>
                    {' '}{formatDateTime(event.occurred_at)}
                    {event.group_run_id !== null ? ` · #${event.group_run_id}` : ''}
                    {event.message ? <div><small>{event.message}</small></div> : null}
                  </li>
                ))}
              </ul>
            )}
        </div>
      </div>
    )
  }

  const steps = (group: ObjectGroup) => new Set(group.members.map(m => m.step_no)).size

  return (
    <section className="content-panel">
      <div className="loads-toolbar">
        <p>{t('group.hint')}</p>
        <div className="loads-actions">
          <button type="button" className="loads-refresh" onClick={() => open({ kind: 'edit', groupId: null }, null)}>
            {t('group.create')}
          </button>
          <button type="button" className="loads-refresh" onClick={() => { setLoading(true); void refresh() }}>
            {t('loads.refresh')}
          </button>
        </div>
      </div>

      {error ? <div className="error"><span>{error}</span></div> : null}
      {notice ? <div className="loads-notice">{notice}</div> : null}
      {actionError && panel?.kind !== 'edit' && panel?.kind !== 'schedule'
        ? <div className="error"><span>{actionError}</span></div> : null}

      {panel?.kind === 'edit' && panel.groupId === null ? groupEditor(null) : null}

      {loading
        ? <div className="loading-panel">{t('group.loading')}</div>
        : (
          <div className="data-table-wrapper">
            <table className="data-table schedule-table">
              <thead>
                <tr>
                  <th>{t('group.col.group')}</th>
                  <th>{t('group.col.objects')}</th>
                  <th>{t('schedule.col.schedule')}</th>
                  <th>{t('group.col.lastRun')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {groups.length === 0
                  ? <tr><td colSpan={5} className="loads-muted">{t('group.none')}</td></tr>
                  : null}
                {groups.map(group => {
                  const last = group.runs[0]
                  const running = last?.status === 'RUNNING'
                  const current = panel !== null && panel.groupId === group.group_id ? panel.kind : null
                  return [
                    <tr key={group.group_id}>
                      <td>
                        <strong>{group.group_name}</strong>
                        <div><small className="loads-muted">{group.group_code}</small></div>
                        {!group.is_active ? <span className="badge">{t('group.inactive')}</span> : null}
                      </td>
                      <td>
                        {t('group.objectsSteps', { n: group.members.length, steps: steps(group) })}
                        {group.members.some(m => !m.ready)
                          ? <div><small className="group-warning">{t('group.someNotReady')}</small></div> : null}
                        {group.members.some(m => m.own_schedule_enabled)
                          ? <div><small className="group-warning">{t('group.someOwnSchedule')}</small></div> : null}
                      </td>
                      <td>
                        {group.schedule === null
                          ? <span className="loads-muted">{t('schedule.none')}</span>
                          : (
                            <>
                              <span className={group.schedule.enabled ? 'badge badge-success' : 'badge'}>
                                {group.schedule.enabled ? t('schedule.on') : t('schedule.off')}
                              </span>
                              <div>{describeSchedule(group.schedule)}</div>
                              {group.schedule.enabled && group.schedule.next_run_at
                                ? <div><small>{t('group.next', { time: formatDateTime(group.schedule.next_run_at) })}</small></div>
                                : null}
                            </>
                          )}
                      </td>
                      <td>
                        {last
                          ? (
                            <>
                              <span className={badgeClass(last.status)}>{t(`group.runStatus.${last.status}`)}</span>
                              <div><small>{formatDateTime(last.finished_at ?? last.started_at)}</small></div>
                            </>
                          )
                          : <span className="loads-muted">{t('loads.never')}</span>}
                      </td>
                      <td className="loads-actions">
                        <button type="button" className="loads-link" disabled={busy || running || !group.is_active}
                          onClick={() => { void start(group, 'RUN') }}>{t('group.run.RUN')}</button>
                        <button type="button" className="loads-link" disabled={busy || running || !group.is_active}
                          onClick={() => { void start(group, 'FULL_RERUN') }}>{t('group.run.FULL_RERUN')}</button>
                        <button type="button" className="loads-link"
                          onClick={() => open(current === 'edit' ? null : { kind: 'edit', groupId: group.group_id }, group)}>
                          {t('schedule.edit')}
                        </button>
                        <button type="button" className="loads-link"
                          onClick={() => open(current === 'schedule' ? null : { kind: 'schedule', groupId: group.group_id }, group)}>
                          {t('group.schedule')}
                        </button>
                        <button type="button" className="loads-link"
                          onClick={() => open(current === 'history' ? null : { kind: 'history', groupId: group.group_id }, group)}>
                          {t('schedule.history')}
                        </button>
                      </td>
                    </tr>,
                    current !== null
                      ? (
                        <tr key={`p${group.group_id}`} className="schedule-editor-row">
                          <td colSpan={5}>
                            {current === 'edit' ? groupEditor(group) : null}
                            {current === 'schedule' ? scheduleEditor(group) : null}
                            {current === 'history' ? historyBlock(group) : null}
                          </td>
                        </tr>
                      )
                      : null,
                  ]
                })}
              </tbody>
            </table>
          </div>
        )}
    </section>
  )
}


export default ObjectGroupsPanel
