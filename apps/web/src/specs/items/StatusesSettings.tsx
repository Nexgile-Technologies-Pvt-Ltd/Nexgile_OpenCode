/**
 * The "Statuses" tab of a project's settings (WI-4): the project's own work item statuses, grouped by the seven
 * built-in categories they belong to. A project admin or owner renames a status, adds one to a category, moves one up
 * or down within its category, removes one (the screen says where its items go), chooses the default for new items
 * (in Backlog or Ready), and saves the whole list at once; Reset to built-in (asked again first) goes back to the seven
 * built-in statuses. Everyone else who can see the project reads the list.
 *
 * Save sends the revision read: when someone changed the statuses meanwhile (409), their list and this person's changes
 * are joined (`draftOfBoth`), nothing is saved yet, and the screen says so. Save stays off while nothing changed or while
 * the draft has a problem the server would refuse. Leaving with a change that is not saved asks first.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WORK_ITEM_DEFAULT_CATEGORIES, WORK_ITEM_STATUS_LIMITS, WORK_ITEM_STATUSES, type SpecProjectDetail, type WorkItemStatus, type WorkItemStatusList } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { codeOf, reasonOf } from '../../shell/errors'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { STATUS_KEYS } from './model'
import {
  addStatus,
  charsLeft,
  draftChanged,
  draftOf,
  draftOfBoth,
  draftProblem,
  freshName,
  mayRemove,
  moveStatus,
  rememberStatusOrder,
  removedStatuses,
  removeStatus,
  renameStatus,
  setDefaultStatus,
  statusesBody,
  type DraftProblem,
  type JoinedDraft,
  type StatusDraft,
} from './statuses'

/** The words of a draft's problem (the row's field shows them). */
export function draftProblemWords(problem: DraftProblem): { key: string; values?: Record<string, number> } {
  switch (problem.kind) {
    case 'empty':
      return { key: 'specs.workItems.statuses.empty' }
    case 'tooLong':
      return { key: 'specs.workItems.statuses.tooLong', values: { max: WORK_ITEM_STATUS_LIMITS.nameChars } }
    case 'turned':
      return { key: 'specs.project.errors.nameTurned' }
    case 'repeated':
      return { key: 'specs.workItems.statuses.repeated' }
    case 'tooMany':
      return { key: 'specs.workItems.statuses.tooMany', values: { max: WORK_ITEM_STATUS_LIMITS.statusesPerProject } }
    case 'noDefault':
      return { key: 'specs.workItems.statuses.noDefault' }
  }
}

/** The words of a failed save or reset: a change made meanwhile has its own sentence (both changes are in the list then). */
export function statusesProblem(error: unknown): SpecsProblem {
  return staleList(error) ? { key: 'web.settings.changedMeanwhile' } : specsProblem(error)
}

/** Whether a failure means that somebody else changed the list on screen. */
function staleList(error: unknown): boolean {
  const code = codeOf(error)
  return code === 'version_conflict' || (code === 'conflict' && reasonOf(error) === 'status_gone')
}

export interface StatusesSettingsViewProps {
  list: WorkItemStatusList
  draft: StatusDraft
  canManage: boolean
  busy?: 'save' | 'reset' | null
  problem?: SpecsProblem | null
  /** The names that this person and somebody else changed. */
  both?: JoinedDraft['both']
  done?: 'saved' | 'reset' | null
  confirmReset?: boolean
  onDraft(draft: StatusDraft): void
  onSave(): void
  onDiscard(): void
  onAskReset(ask: boolean): void
  onReset(): void
}

export function StatusesSettingsView({ list, draft, canManage, busy = null, problem = null, both = [], done = null, confirmReset = false, onDraft, onSave, onDiscard, onAskReset, onReset }: StatusesSettingsViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const uid = useId()
  const fieldRefs = useRef(new Map<string, HTMLInputElement>())
  const addRefs = useRef(new Map<WorkItemStatus, HTMLButtonElement>())
  const focusNext = useRef<{ field?: string; add?: WorkItemStatus } | null>(null)

  useEffect(() => {
    const next = focusNext.current
    if (!next) return
    focusNext.current = null
    if (next.field) {
      const field = fieldRefs.current.get(next.field)
      field?.focus()
      field?.select()
    } else if (next.add) addRefs.current.get(next.add)?.focus()
  })

  const changed = draftChanged(draft, list, t)
  const fault = draftProblem(draft)
  const faultWords = fault ? draftProblemWords(fault) : null
  const faultKey = fault && 'key' in fault ? fault.key : null
  const removed = removedStatuses(draft, list, t)
  const full = draft.rows.length >= WORK_ITEM_STATUS_LIMITS.statusesPerProject
  const editable = canManage && busy === null
  const defaultName = `${uid}-default`

  const add = (category: WorkItemStatus) => {
    const next = addStatus(draft, category, freshName(draft, t('specs.workItems.statuses.newName')))
    const row = next.rows.find(r => !draft.rows.some(d => d.key === r.key))
    focusNext.current = row ? { field: row.key } : null
    onDraft(next)
  }
  const remove = (key: string, category: WorkItemStatus) => {
    focusNext.current = { add: category }
    onDraft(removeStatus(draft, key))
  }

  return (
    <div className="grid min-w-0 items-start gap-4 @5xl:grid-cols-2" data-statuses-settings="" data-statuses-custom={list.custom ? 'true' : 'false'}>
      <div className="col-span-full">
        <ProjectSettingsHeading title={t('specs.workItems.statuses.title')} description={t('specs.workItems.statuses.description')}>
          {!list.custom && <p className="text-label-sm text-muted-foreground" data-statuses-builtin="">{t(canManage ? 'specs.workItems.statuses.builtinNote' : 'specs.workItems.statuses.builtinNoteReadOnly')}</p>}
          {!canManage && <p className="text-label-sm text-muted-foreground" data-statuses-read-only="">{who('specs.workItems.statuses.readOnly')}</p>}
        </ProjectSettingsHeading>
      </div>
      {WORK_ITEM_STATUSES.map(category => {
        const rows = draft.rows.filter(r => r.category === category)
        const headingId = `${uid}-${category}`
        const mayDefault = (WORK_ITEM_DEFAULT_CATEGORIES as readonly string[]).includes(category)
        return (
          <section key={category} aria-labelledby={headingId} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`} data-statuses-category={category}>
            <h3 id={headingId} className="text-label font-semibold">{t(STATUS_KEYS[category])}</h3>
            <ul className="flex flex-col gap-2">
              {rows.map((row, i) => {
                const fieldId = `${uid}-${row.key}`
                const left = charsLeft(row.name)
                const error = faultKey === row.key && faultWords ? t(faultWords.key, faultWords.values) : null
                const describedBy = [error ? `${fieldId}-error` : null, left < 10 ? `${fieldId}-left` : null, `${fieldId}-items`].filter(Boolean).join(' ')
                const label = t('specs.workItems.statuses.nameLabel', { n: i + 1, category: t(STATUS_KEYS[category]) })
                return (
                  <li key={row.key} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-raised p-2.5" data-status-row={row.id ?? row.key} data-status-category={category}>
                    <div className="flex flex-wrap items-center gap-2">
                      {canManage ? (
                        <input
                          ref={el => {
                            if (el) fieldRefs.current.set(row.key, el)
                            else fieldRefs.current.delete(row.key)
                          }}
                          id={fieldId}
                          value={row.name}
                          aria-label={label}
                          aria-invalid={error ? true : undefined}
                          aria-describedby={describedBy}
                          disabled={busy !== null}
                          // a little room past the limit, so a pasted name is seen (and refused) instead of cut
                          maxLength={WORK_ITEM_STATUS_LIMITS.nameChars * 4}
                          onChange={e => onDraft(renameStatus(draft, row.key, e.target.value))}
                          className={`h-9 min-w-0 flex-1 basis-40 rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-border'}`}
                          data-status-name=""
                        />
                      ) : (
                        <span className="min-w-0 flex-1 basis-40 break-words text-label-sm" data-status-name="">{row.name}</span>
                      )}
                      <span id={`${fieldId}-items`} className="text-label-sm text-foreground/70" data-status-items={row.itemCount}>
                        {t('specs.workItems.statuses.items', { count: row.itemCount })}
                      </span>
                      {mayDefault &&
                        (canManage ? (
                          <label className="flex items-center gap-1 text-label-sm">
                            <input
                              type="radio"
                              name={defaultName}
                              checked={row.isDefault}
                              disabled={busy !== null}
                              aria-label={t('specs.workItems.statuses.defaultLabel', { name: row.name.trim() || label })}
                              onChange={() => onDraft(setDefaultStatus(draft, row.key))}
                              data-status-default=""
                            />
                            {t('specs.workItems.statuses.default')}
                          </label>
                        ) : (
                          row.isDefault && <span className="rounded bg-muted px-1.5 text-label-sm" data-status-default-badge="">{t('specs.workItems.statuses.default')}</span>
                        ))}
                      {canManage && (
                        <div className="flex flex-wrap gap-1">
                          <SecondaryButton onClick={() => onDraft(moveStatus(draft, row.key, -1))} disabled={!editable || i === 0} aria-label={t('specs.workItems.statuses.moveUp', { name: row.name.trim() || label })} data-status-up="">
                            {t('specs.workItems.statuses.up')}
                          </SecondaryButton>
                          <SecondaryButton onClick={() => onDraft(moveStatus(draft, row.key, 1))} disabled={!editable || i === rows.length - 1} aria-label={t('specs.workItems.statuses.moveDown', { name: row.name.trim() || label })} data-status-down="">
                            {t('specs.workItems.statuses.down')}
                          </SecondaryButton>
                          {mayRemove(draft, row) && (
                            <SecondaryButton onClick={() => remove(row.key, category)} disabled={!editable} aria-label={t('specs.workItems.statuses.removeLabel', { name: row.name.trim() || label })} data-status-remove="">
                              {t('specs.workItems.statuses.remove')}
                            </SecondaryButton>
                          )}
                        </div>
                      )}
                    </div>
                    {canManage && left < 10 && (
                      <p id={`${fieldId}-left`} className={`text-label-sm ${left < 0 ? 'text-destructive' : 'text-foreground/65'}`} data-status-left={left}>
                        {left < 0 ? t('specs.workItems.statuses.charsOver', { count: -left }) : t('specs.workItems.statuses.charsLeft', { count: left })}
                      </p>
                    )}
                    {error && (
                      <p id={`${fieldId}-error`} className="text-label-sm text-destructive" data-status-error={fault?.kind}>
                        {error}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
            {canManage && (
              <div>
                <SecondaryButton
                  ref={el => {
                    if (el) addRefs.current.set(category, el)
                    else addRefs.current.delete(category)
                  }}
                  onClick={() => add(category)}
                  disabled={!editable || full}
                  data-status-add={category}
                >
                  {t('specs.workItems.statuses.add', { category: t(STATUS_KEYS[category]) })}
                </SecondaryButton>
              </div>
            )}
          </section>
        )
      })}
      {canManage && (
        <div className="col-span-full flex flex-col gap-3 border-t border-border pt-4">
          <p className="text-label-sm text-foreground/70" data-statuses-count={draft.rows.length}>
            {t('specs.workItems.statuses.count', { count: draft.rows.length, max: WORK_ITEM_STATUS_LIMITS.statusesPerProject })}
          </p>
          {fault && (fault.kind === 'tooMany' || fault.kind === 'noDefault') && faultWords && (
            <p className="text-label-sm text-destructive" data-status-error={fault.kind}>
              {t(faultWords.key, faultWords.values)}
            </p>
          )}
          {removed.length > 0 && (
            <div className="flex flex-col gap-1" data-statuses-removed="">
              <p className="text-label-sm font-medium">{t('specs.workItems.statuses.removedTitle')}</p>
              <ul className="list-disc pl-5 text-label-sm text-foreground/80">
                {removed.map(r => (
                  <li key={r.key} data-status-removed={r.name}>
                    {r.itemCount > 0 ? t('specs.workItems.statuses.removedMoves', { name: r.name, count: r.itemCount, to: r.to ?? '' }) : t('specs.workItems.statuses.removedEmpty', { name: r.name })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {done === 'saved' && <Notice tone="info">{t('specs.workItems.statuses.saved')}</Notice>}
          {done === 'reset' && <Notice tone="info">{t('specs.workItems.statuses.resetDone')}</Notice>}
          <SpecsProblemNotice problem={problem} />
          <BothChanged fields={both.map(({ was, theirs }) => [was, theirs] as const)} />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton onClick={onSave} disabled={busy !== null || !changed || fault !== null} data-statuses-save="">
              {busy === 'save' ? t('specs.workItems.statuses.saving') : t('specs.workItems.statuses.save')}
            </PrimaryButton>
            <SecondaryButton onClick={onDiscard} disabled={busy !== null || !changed} data-statuses-discard="">
              {t('specs.workItems.statuses.discard')}
            </SecondaryButton>
            {list.custom &&
              (confirmReset ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label={t('specs.workItems.statuses.resetConfirm')}>
                  <DangerButton onClick={onReset} disabled={busy !== null} data-statuses-reset-confirm="">
                    {busy === 'reset' ? t('specs.workItems.statuses.resetting') : t('specs.workItems.statuses.resetConfirm')}
                  </DangerButton>
                  <SecondaryButton onClick={() => onAskReset(false)} disabled={busy !== null}>
                    {t('specs.workItems.statuses.cancel')}
                  </SecondaryButton>
                </div>
              ) : (
                <SecondaryButton onClick={() => onAskReset(true)} disabled={busy !== null} data-statuses-reset="">
                  {t('specs.workItems.statuses.reset')}
                </SecondaryButton>
              ))}
          </div>
          {confirmReset && list.custom && <p className="text-label-sm text-foreground/70">{t('specs.workItems.statuses.resetHint')}</p>}
        </div>
      )}
    </div>
  )
}

type State = { status: 'loading' } | { status: 'ready'; list: WorkItemStatusList; draft: StatusDraft; both?: JoinedDraft['both'] } | { status: 'error'; error: unknown }

export function StatusesSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed?: () => void }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const order = useAnswerOrder()
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const running = useRef(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [done, setDone] = useState<'saved' | 'reset' | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const params = { orgId: org.orgId, projectId: project.id }

  const show = useCallback(
    (list: WorkItemStatusList) => {
      rememberStatusOrder(list)
      setState({ status: 'ready', list, draft: draftOf(list, t) })
    },
    [t],
  )

  const load = useCallback(async () => {
    const counts = order.ask()
    try {
      const list = await client.call('specs.workItemStatuses.list', { params: { orgId: org.orgId, projectId: project.id } })
      if (counts()) show(list)
    } catch (error) {
      setState((s) => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, order, org.orgId, project.id, show])

  useEffect(() => {
    void load()
  }, [load])

  const isDirty = state.status === 'ready' && draftChanged(state.draft, state.list, t)
  useUnsavedSettings(isDirty && busy === null)

  /** Somebody else was faster: their list, with this person's changes in it. Answers whether something of this person is left to save. */
  const join = async ({ list: before, draft, both }: Extract<State, { status: 'ready' }>): Promise<boolean> => {
    const now = await client.call('specs.workItemStatuses.list', { params })
    order.changed()
    rememberStatusOrder(now)
    const joined = draftOfBoth(draft, before, now, t, both)
    setState({ status: 'ready', list: now, ...joined })
    return draftChanged(joined.draft, now, t)
  }

  // somebody else saved: their list is shown, and what this person changed (also while it was read) stays in it
  useChangedSettings(org.orgId, project.id, ['specs.work_item_statuses.'], () => {
    const counts = order.ask()
    client.call('specs.workItemStatuses.list', { params }).then(
      (now) => {
        // a save of this person knows better what is there now
        if (running.current || !counts()) return
        rememberStatusOrder(now)
        setState((s) => (s.status === 'ready' ? { status: 'ready', list: now, ...draftOfBoth(s.draft, s.list, now, t, s.both) } : { status: 'ready', list: now, draft: draftOf(now, t) }))
      },
      () => {
        // what is on the screen stays, and the next save says what is there now
      },
    )
  })

  const run = async (which: 'save' | 'reset', op: () => Promise<WorkItemStatusList>) => {
    // one request at a time: a second press while one runs does nothing
    if (running.current || state.status !== 'ready') return
    running.current = true
    setBusy(which)
    setProblem(null)
    setDone(null)
    try {
      const list = await op()
      order.changed()
      show(list)
      setDone(which === 'save' ? 'saved' : 'reset')
      setConfirmReset(false)
    } catch (error) {
      let found: SpecsProblem | null = statusesProblem(error)
      if (staleList(error)) {
        setConfirmReset(false)
        try {
          // the other one did the same: it is as this person wanted it
          if (!(await join(state))) {
            found = null
            setDone('saved')
          }
        } catch (unread) {
          // what this person did is still there, and the next press asks again
          found = specsProblem(unread)
        }
      }
      setProblem(found)
      if (found?.notAllowed) onNotAllowed?.()
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  if (state.status === 'loading') return <SkeletonRows rows={7} label={t('specs.workItems.statuses.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />
  const { list, draft, both } = state
  return (
    <StatusesSettingsView
      list={list}
      draft={draft}
      canManage={projectAllows(project, 'project.manage')}
      busy={busy}
      problem={problem}
      {...(both ? { both } : {})}
      done={done}
      confirmReset={confirmReset}
      onDraft={next => {
        setDone(null)
        setState({ status: 'ready', list, draft: next, ...(both ? { both } : {}) })
      }}
      onSave={() => void run('save', () => client.call('specs.workItemStatuses.replace', { params, body: statusesBody(draft) }))}
      onDiscard={() => {
        setProblem(null)
        setState({ status: 'ready', list, draft: draftOf(list, t) })
      }}
      onAskReset={setConfirmReset}
      onReset={() => void run('reset', () => client.call('specs.workItemStatuses.reset', { params }))}
    />
  )
}
