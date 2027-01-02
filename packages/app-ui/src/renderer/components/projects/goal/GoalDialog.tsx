/**
 * The form of a workstream's goal (AUT-7): what is to be reached, how it is measured, what must not get worse, when it is looked at and what a week may cost.
 * **Try the measurement** measures once and keeps nothing.
 *
 * What was typed waits in this tab until it is saved or thrown away. When somebody else changed the goal meanwhile, the form says so before anything goes over it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleAlert, FlaskConical, Loader2, Plus, Trash2 } from 'lucide-react'
import { GOAL_LIMITS, isAskedOnce, WEEKDAYS, type Goal, type GoalMeasure, type GoalTried } from '@nexgile/shared/threads/goals'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { LoadedSource } from '@nexgile/shared/sources/types'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import { hostNow } from '@nexgile/ui/host-clock'
import { Problem } from '@/components/automations/TaskLimitsPart'
import { Info_Alert } from '@/components/info'
import { Choice } from '@/components/projects/ScheduleTimesChoice'
import { SettingsMenuSelect } from '@/components/settings/SettingsMenuSelect'
import { Button, IconButton } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useRoleAllows } from '@/host'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import {
  draftOf, isUnderMore, keepGoalDraft, keptGoalDraft, newGoalDraft, newGuardDraft, nextGoalDraft, readGoalDraft,
  type GoalDraft, type GoalProblems, type GuardDraft, type MeasureDraft,
} from './goal-form'
import { GoalNumberFields, type FindNumbers } from './GoalNumberFields'
import type { WorkstreamGoalState } from './use-goal'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

export interface GoalDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  projectId: string
  projectSlug: string
  state: WorkstreamGoalState
  /** The goal as it is now; one that is over gives its words to the next. */
  goal: Goal | null
}

export function GoalDialog(props: GoalDialogProps) {
  const { t } = useTranslation()
  const { open, onOpenChange, goal } = props
  const isNew = !goal || goal.state === 'over'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent scrollBody className="sm:max-w-2xl" onOpenAutoFocus={focusTitle} data-testid="goal-dialog">
          <DialogHeader>
            <DialogTitle>{t(isNew ? 'projectGoal.form.setTitle' : 'projectGoal.form.changeTitle')}</DialogTitle>
            <DialogDescription>{t('projectGoal.form.intro')}</DialogDescription>
          </DialogHeader>
          <GoalForm {...props} isNew={isNew} />
        </DialogContent>
      )}
    </Dialog>
  )
}

/** The first field, and not the button that closes. */
function focusTitle(event: Event): void {
  const field = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLInputElement>('input')
  if (!field) return
  event.preventDefault()
  field.focus()
}

type Say = (field: string) => { id: string; words: string } | null

function GoalForm({ onOpenChange, workspaceId, projectId, projectSlug, state, goal, isNew }: GoalDialogProps & { isNew: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const begin = useMemo(() => (goal ? isNew ? nextGoalDraft(goal, hostNow()) : draftOf(goal) : newGoalDraft(localTimeZone() ?? 'UTC')), []) // eslint-disable-line react-hooks/exhaustive-deps -- as it was when the form opened
  const version = isNew ? null : goal!.version
  const [kept] = useState(() => keptGoalDraft(workspaceId, projectId))
  const [draft, setDraft] = useState<GoalDraft>(kept?.draft ?? begin)
  /** The version that the person has seen. */
  const [seen, setSeen] = useState(kept ? kept.version : version)
  const [problems, setProblems] = useState<GoalProblems>({})
  const [failed, setFailed] = useState<string | null>(null)
  const [tried, setTried] = useState<GoalTried | { problem: string } | null>(null)
  const [busy, setBusy] = useState<'save' | 'try' | null>(null)
  const [isMoreOpen, setIsMoreOpen] = useState(false)
  const isRunning = useRef(false)
  const tries = useRef(0)
  const form = useRef<HTMLFormElement>(null)
  const sources = useSources(workspaceId)
  const isTouched = useRef(kept !== null)
  // Whoever closes the form in the middle of a measurement hears nothing more of it
  useEffect(() => () => { tries.current++ }, [])
  // What can measure a goal may be another thing than when the page was read: the company map was switched on meanwhile
  const { refresh } = state
  useEffect(() => { void refresh() }, [refresh])

  const change = useCallback((patch: Partial<GoalDraft>) => {
    isTouched.current = true
    setDraft(before => ({ ...before, ...patch }))
    setFailed(null)
    setProblems(before => Object.fromEntries(Object.entries(before).filter(([field]) => !(field.split('.')[0]! in patch))))
  }, [])
  useEffect(() => {
    if (isTouched.current) keepGoalDraft(workspaceId, projectId, { draft, version: seen })
  }, [draft, seen, workspaceId, projectId])
  // What the measurement said is of what was typed then
  const measured = JSON.stringify([draft.kind, draft.command, draft.check, draft.what, draft.source, draft.tool, draft.input, draft.path, draft.number, draft.days, draft.runs, draft.unit, draft.guards])
  useEffect(() => {
    tries.current++
    setTried(null)
    setBusy(before => (before === 'try' ? null : before))
  }, [measured])

  const say: Say = field => {
    const problem = problems[field]
    return problem ? { id: `${id}-${field}-problem`, words: t(`projectGoal.form.problem.${problem.why}`, { max: problem.max }) } : null
  }
  /** The goal that is typed; undefined: something is missing, and the first such field has the focus. */
  const readForm = (isTry: boolean) => {
    // To measure needs no target and no money: what stands there is no matter then
    const read = readGoalDraft(isTry ? { ...draft, title: draft.title.trim().slice(0, GOAL_LIMITS.title) || '-', target: '0', until: '', at: '08:00', weeklyUsd: '20' } : draft, hostNow())
    setProblems(read.problems ?? {})
    if (read.goal) return read.goal
    if (Object.keys(read.problems).some(isUnderMore)) setIsMoreOpen(true)
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
    return undefined
  }
  const sameOpening = useSameOpening()
  const save = async () => {
    if (isRunning.current) return
    const input = readForm(false)
    if (!input) return
    isRunning.current = true
    const isThisOne = sameOpening()
    setBusy('save')
    setFailed(null)
    try {
      const view = await window.electronAPI.threads.setGoal(workspaceId, projectSlug, input, seen)
      keepGoalDraft(workspaceId, projectId, null)
      isTouched.current = false
      state.show(view)
      if (isThisOne()) onOpenChange(false)
    } catch (error) {
      setFailed(ipcErrorMessage(error))
      await state.refresh()
    } finally {
      isRunning.current = false
      setBusy(null)
    }
  }
  const measure = async () => {
    const input = readForm(true)
    if (!input || busy) return
    const own = ++tries.current
    setBusy('try')
    setTried(null)
    const result = await window.electronAPI.threads.tryGoal(workspaceId, projectSlug, input).catch((error: unknown) => ({ problem: ipcErrorMessage(error) }))
    if (own !== tries.current) return
    setTried(result)
    setBusy(null)
  }
  const throwAway = () => {
    keepGoalDraft(workspaceId, projectId, null)
    isTouched.current = false
    setDraft(goal ? isNew ? nextGoalDraft(goal, hostNow()) : draftOf(goal) : newGoalDraft(localTimeZone() ?? 'UTC'))
    setSeen(version)
    setProblems({})
    setFailed(null)
  }
  const isChangedMeanwhile = seen !== version
  const view = state.view
  const place = view && 'name' in view.place ? view.place : null
  const isOfMap = draft.kind === 'map'
  const find = useCallback<FindNumbers>(words => window.electronAPI.threads.findGoalNumbers(workspaceId, projectSlug, words), [workspaceId, projectSlug])
  const ways = { sources, find: view?.hasNumbers ? find : null }
  const mayCommand = useRoleAllows(RPC_CHANNELS.threads.SET_GOAL, [undefined, undefined, { measure: { kind: 'command' } }])

  return (
    <form ref={form} className="contents" noValidate onSubmit={event => { event.preventDefault(); void save() }}>
      <DialogBody>
        {isChangedMeanwhile ? (
          <Info_Alert variant="info" icon={<CircleAlert aria-hidden="true" />} role="alert" data-testid="goal-changed-meanwhile">
            <Info_Alert.Description>{t(goal && !isNew ? 'projectGoal.form.meanwhile' : 'projectGoal.form.meanwhileOver', { name: goal?.setBy?.name || t('projectGoal.form.somebody') })}</Info_Alert.Description>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => { setSeen(version); setFailed(null) }}>{t('projectGoal.form.keepMine')}</Button>
              <Button size="sm" variant="ghost" onClick={throwAway}>{t('projectGoal.form.showTheirs')}</Button>
            </div>
          </Info_Alert>
        ) : kept !== null && isTouched.current && (
          <div className="flex flex-wrap items-center gap-2 text-label-sm text-secondary" data-testid="goal-kept">
            {t('projectGoal.form.kept')}
            <Button size="sm" variant="ghost" onClick={throwAway}>{t('projectGoal.form.throwAway')}</Button>
          </div>
        )}
        <SavingFields saving={busy === 'save'} className="contents">
        <Field label={t('projectGoal.form.title')} said={say('title')}>
          {props => <Input {...props} value={draft.title} placeholder={t('projectGoal.form.titleExample')} onChange={event => change({ title: event.target.value })} data-testid="goal-form-title" />}
        </Field>
        <Group title={t('projectGoal.form.measure')} hint={place && !isOfMap ? t('projectGoal.form.measureHint', { branch: place.base, name: place.name }) : undefined}>
          <MeasureFields draft={draft} at="" say={say} {...ways} mayCommand={mayCommand} onChange={change} />
          {!isAskedOnce({ kind: draft.kind } as GoalMeasure) && (
            <div>
              <Choice label={t('projectGoal.form.runs')} value={String(draft.runs) as '1' | '3' | '5'} options={[
                { value: '1', label: t('projectGoal.form.runs1') }, { value: '3', label: t('projectGoal.form.runs3') }, { value: '5', label: t('projectGoal.form.runs5') },
              ]} onChange={runs => change({ runs: Number(runs) as GoalDraft['runs'] })} />
              <p className="mt-1.5 text-label-sm text-secondary">{t('projectGoal.form.runsHint')}</p>
            </div>
          )}
          <div className="flex flex-wrap items-start gap-3">
            <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void measure()} data-testid="goal-form-try">
              {busy === 'try' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FlaskConical aria-hidden="true" />}
              {t(busy === 'try' ? 'projectGoal.form.trying' : 'projectGoal.form.try')}
            </Button>
            <div className="min-w-0 flex-1 basis-60 self-center text-label wrap-anywhere" role="status" data-testid="goal-form-tried">{tried && <Tried tried={tried} isOfMap={isOfMap} />}</div>
          </div>
        </Group>
        <Group title={t('projectGoal.form.reach')}>
          <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]">
            <Choice label={t('projectGoal.form.way')} value={draft.way} options={[{ value: 'under', label: t('projectGoal.form.under') }, { value: 'over', label: t('projectGoal.form.over') }]} onChange={way => change({ way })} />
            <Field label={t('projectGoal.form.target')} said={say('target')}>
              {props => <Input {...props} inputMode="decimal" value={draft.target} placeholder="10" onChange={event => change({ target: event.target.value })} data-testid="goal-form-target" />}
            </Field>
            <Field label={t('projectGoal.form.unit')} said={say('unit')}>
              {props => <Input {...props} value={draft.unit} placeholder={t('projectGoal.form.unitExample')} onChange={event => change({ unit: event.target.value })} data-testid="goal-form-unit" />}
            </Field>
          </div>
          <Field label={t('projectGoal.form.until')} hint={t('projectGoal.form.untilHint')} said={say('until')}>
            {props => <Input {...props} type="date" className="w-44" value={draft.until} onChange={event => change({ until: event.target.value })} data-testid="goal-form-until" />}
          </Field>
        </Group>
        <Group title={t('projectGoal.form.guards')} hint={t('projectGoal.form.guardsHint')}>
          {draft.guards.map((guard, index) => (
            <GuardFields
              key={guard.key} guard={guard} index={index} say={say} {...ways} mayCommand={mayCommand}
              onChange={patch => change({ guards: draft.guards.map(one => (one.key === guard.key ? { ...one, ...patch } : one)) })}
              onRemove={() => change({ guards: draft.guards.filter(one => one.key !== guard.key) })}
            />
          ))}
          {draft.guards.length < GOAL_LIMITS.guards && (
            <Button type="button" size="sm" variant="secondary" className="self-start" onClick={() => change({ guards: [...draft.guards, newGuardDraft(draft.guards)] })} data-testid="goal-form-add-guard">
              <Plus aria-hidden="true" />
              {t('projectGoal.form.addGuard')}
            </Button>
          )}
        </Group>
        <Group title={t('projectGoal.form.rounds')} hint={t('projectGoal.form.roundsHint')}>
          <div className="flex flex-wrap items-end gap-3">
            <Choice label={t('projectGoal.form.every')} value={draft.every} options={[{ value: 'day', label: t('projectGoal.form.day') }, { value: 'week', label: t('projectGoal.form.week') }]} onChange={every => change({ every })} />
            {draft.every === 'week' && <Weekday value={draft.day} onChange={day => change({ day })} />}
            <Field label={t('projectGoal.form.at')} said={say('at')}>
              {props => <Input {...props} type="time" className="w-32" value={draft.at} onChange={event => change({ at: event.target.value })} data-testid="goal-form-at" />}
            </Field>
          </div>
          <Field label={t('projectGoal.form.money')} hint={t('projectGoal.form.moneyHint')} said={say('weeklyUsd')}>
            {props => <Input {...props} inputMode="decimal" className="w-32" value={draft.weeklyUsd} onChange={event => change({ weeklyUsd: event.target.value })} data-testid="goal-form-money" />}
          </Field>
        </Group>
        <Collapsible open={isMoreOpen} onOpenChange={setIsMoreOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" size="sm" variant="ghost" data-testid="goal-form-more">
              <ChevronRight className={cn('transition-transform duration-micro', isMoreOpen && 'rotate-90')} aria-hidden="true" />
              {t('projectGoal.form.more')}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-4 pt-3">
            <Field label={t('projectGoal.form.measuredBy')} hint={t('projectGoal.form.measuredByHint')} said={say('measuredBy')}>
              {props => <Textarea spellCheck={false} {...props} rows={2} className="font-mono" value={draft.measuredBy} placeholder="ci/**" onChange={event => change({ measuredBy: event.target.value })} data-testid="goal-form-measured-by" />}
            </Field>
            <Zone value={draft.timeZone} onChange={timeZone => change({ timeZone })} />
          </CollapsibleContent>
        </Collapsible>
        </SavingFields>
      </DialogBody>
      {failed !== null && !isChangedMeanwhile && <Problem>{t('projectGoal.form.notSaved', { reason: failed })}</Problem>}
      {failed === null && Object.keys(problems).length > 0 && <Problem>{t('projectGoal.form.lookAbove')}</Problem>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
        <Button type="submit" disabled={busy === 'save' || isChangedMeanwhile} data-testid="goal-form-save">
          {busy === 'save' && <Loader2 className="animate-spin" aria-hidden="true" />}
          {t(isNew ? 'projectGoal.set' : 'projectGoal.form.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

function Tried({ tried, isOfMap }: { tried: GoalTried | { problem: string }; isOfMap: boolean }) {
  const { t } = useTranslation()
  if ('problem' in tried) return <Problem>{tried.problem}</Problem>
  return (
    <div className="space-y-1">
      <div className="text-foreground">
        <span className="font-semibold tabular-nums">{tried.value}</span>{' '}
        <span className="text-secondary">{isOfMap ? t('projectGoal.form.triedNumber') : t('projectGoal.form.triedAt', { branch: tried.base, commit: tried.commit.slice(0, 8) })}</span>
      </div>
      {tried.all && tried.all.length > 1 && <div className="text-label-sm text-secondary">{t('projectGoal.values.of', { all: tried.all.join(', ') })}</div>}
      {tried.guards?.map(({ name, value }) => <div key={name} className="text-label-sm text-secondary">{name}: {value}</div>)}
      {!isOfMap && <div className="text-label-sm text-secondary">{tried.files.length ? t('projectGoal.form.triedFiles', { files: tried.files.join(', ') }) : t('projectGoal.form.triedNoFiles')}</div>}
    </div>
  )
}

// ─── The parts of the form ──────────────────────────────────────────────────

function Group({ title, hint, children }: { title: string; hint?: string | undefined; children: ReactNode }) {
  const id = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 rounded-lg p-4 inset-ring inset-ring-border" aria-describedby={hint ? id : undefined}>
      <legend className="contents"><span className="text-label-lg font-semibold text-foreground">{title}</span></legend>
      {hint && <p id={id} className="-mt-3 text-label-sm text-secondary wrap-anywhere">{hint}</p>}
      {children}
    </fieldset>
  )
}

interface FieldProps {
  id: string
  'aria-invalid'?: true
  'aria-describedby'?: string
}

function Field({ label, hint, said = null, children }: { label: string; hint?: string; said?: ReturnType<Say>; children: (props: FieldProps) => ReactNode }) {
  const id = useId()
  const described = [hint && `${id}-hint`, said?.id].filter(Boolean).join(' ')
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label font-medium text-foreground">{label}</label>
      {children({ id, ...(said ? { 'aria-invalid': true } : {}), ...(described ? { 'aria-describedby': described } : {}) })}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      {said && <Problem id={said.id}>{said.words}</Problem>}
    </div>
  )
}

interface MeasureFieldsProps {
  draft: MeasureDraft
  /** Before the name of a field: `guards.0.` */
  at: string
  say: Say
  sources: readonly LoadedSource[]
  /** Looks for a number of the company map. Null: none can measure a goal here. */
  find: FindNumbers | null
  mayCommand: boolean
  onChange: (patch: Partial<MeasureDraft>) => void
}

function MeasureFields({ draft, at, say, sources, find, mayCommand, onChange }: MeasureFieldsProps) {
  const { t } = useTranslation()
  return (
    <>
      <Choice label={t('projectGoal.form.kind')} value={draft.kind} options={[
        { value: 'command', label: t('projectGoal.form.command') }, { value: 'check', label: t('projectGoal.form.check') }, { value: 'source', label: t('projectGoal.form.source') },
        ...(find || draft.kind === 'map' ? [{ value: 'map' as const, label: t('projectGoal.form.map') }] : []),
      ]} onChange={kind => onChange({ kind })} />
      {draft.kind === 'command' && (
        <>
          <Field label={t('projectGoal.form.commandLabel')} hint={t('projectGoal.form.commandHint')} said={say(`${at}command`)}>
            {props => <Textarea {...props} rows={1} className="min-h-9 font-mono" spellCheck={false} value={draft.command} placeholder="bash ci/duration.sh" onChange={event => onChange({ command: event.target.value })} data-testid={`goal-form-${at}command`} />}
          </Field>
          {!mayCommand && <Problem>{t('projectGoal.form.noTerminal')}</Problem>}
        </>
      )}
      {draft.kind === 'check' && (
        <>
          <Field label={t('projectGoal.form.checkLabel')} hint={t('projectGoal.form.checkHint')} said={say(`${at}check`)}>
            {props => <Input {...props} value={draft.check} placeholder="build" onChange={event => onChange({ check: event.target.value })} data-testid={`goal-form-${at}check`} />}
          </Field>
          <Choice label={t('projectGoal.form.what')} value={draft.what} options={[{ value: 'minutes', label: t('projectGoal.form.minutes') }, { value: 'number', label: t('projectGoal.form.number') }]} onChange={what => onChange({ what })} />
        </>
      )}
      {draft.kind === 'map' && (find ? <GoalNumberFields draft={draft} at={at} said={say(`${at}number`)} find={find} onChange={onChange} /> : <Problem>{t('projectGoal.form.mapOff')}</Problem>)}
      {draft.kind === 'source' && (
        <>
          <Field label={t('projectGoal.form.sourceLabel')} hint={sources.length ? undefined : t('projectGoal.form.noSources')} said={say(`${at}source`)}>
            {({ id, ...props }) => sources.length > 0
              ? <div id={id} {...props} tabIndex={-1}><SettingsMenuSelect aria-label={t('projectGoal.form.sourceLabel')} value={draft.source} placeholder={t('projectGoal.form.chooseSource')} options={sources.map(({ config }) => ({ value: config.slug, label: config.name }))} onValueChange={source => onChange({ source })} /></div>
              : <Input id={id} {...props} value={draft.source} onChange={event => onChange({ source: event.target.value })} />}
          </Field>
          <Field label={t('projectGoal.form.toolLabel')} hint={t('projectGoal.form.toolHint')} said={say(`${at}tool`)}>
            {props => <Input spellCheck={false} {...props} className="font-mono" value={draft.tool} onChange={event => onChange({ tool: event.target.value })} data-testid={`goal-form-${at}tool`} />}
          </Field>
          <Field label={t('projectGoal.form.inputLabel')} hint={t('projectGoal.form.inputHint')} said={say(`${at}input`)}>
            {props => <Textarea {...props} rows={1} className="min-h-9 font-mono" spellCheck={false} value={draft.input} placeholder={'{"query": "errors"}'} onChange={event => onChange({ input: event.target.value })} />}
          </Field>
          <Field label={t('projectGoal.form.pathLabel')} hint={t('projectGoal.form.pathHint')} said={say(`${at}path`)}>
            {props => <Input spellCheck={false} {...props} className="font-mono" value={draft.path} placeholder="data.0.value" onChange={event => onChange({ path: event.target.value })} />}
          </Field>
        </>
      )}
    </>
  )
}

function GuardFields({ guard, index, say, sources, find, mayCommand, onChange, onRemove }: { guard: GuardDraft; index: number; say: Say; sources: readonly LoadedSource[]; find: FindNumbers | null; mayCommand: boolean; onChange: (patch: Partial<GuardDraft>) => void; onRemove: () => void }) {
  const { t } = useTranslation()
  const at = `guards.${index}.`
  return (
    <div className="flex flex-col gap-3 rounded-md bg-fill-hover/40 p-3" role="group" aria-label={t('projectGoal.form.guardNumber', { number: index + 1 })} data-testid="goal-form-guard">
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field label={t('projectGoal.form.guardName')} said={say(`${at}name`)}>
            {props => <Input {...props} value={guard.name} placeholder={t('projectGoal.form.guardExample')} onChange={event => onChange({ name: event.target.value })} data-testid={`goal-form-${at}name`} />}
          </Field>
        </div>
        <IconButton size="lg" aria-label={t('projectGoal.form.removeGuard', { number: index + 1 })} tooltip icon={<Trash2 className="size-4" />} onClick={onRemove} />
      </div>
      <MeasureFields draft={guard} at={at} say={say} sources={sources} find={find} mayCommand={mayCommand} onChange={onChange} />
      <div className="flex flex-wrap items-end gap-3">
        <Choice label={t('projectGoal.form.guardWay')} value={guard.way} options={[{ value: 'not_below', label: t('projectGoal.form.notBelow') }, { value: 'not_above', label: t('projectGoal.form.notAbove') }]} onChange={way => onChange({ way })} />
        <Field label={t('projectGoal.form.from')} said={say(`${at}from`)}>
          {props => <Input {...props} inputMode="decimal" className="w-44" value={guard.from} placeholder={t('projectGoal.form.fromNow')} onChange={event => onChange({ from: event.target.value })} />}
        </Field>
      </div>
    </div>
  )
}

function Weekday({ value, onChange }: { value: number; onChange: (day: number) => void }) {
  const { t, i18n } = useTranslation()
  const options = useMemo(() => {
    const name = new Intl.DateTimeFormat(i18n.resolvedLanguage, { weekday: 'long', timeZone: 'UTC' })
    // 4 January 2026 was a Sunday
    return WEEKDAYS.map(day => ({ value: String(day), label: name.format(Date.UTC(2026, 0, 4 + day)) }))
  }, [i18n.resolvedLanguage])
  return (
    <div>
      <div className="mb-1.5 text-label font-medium text-foreground">{t('projectGoal.form.onDay')}</div>
      <SettingsMenuSelect aria-label={t('projectGoal.form.onDay')} value={String(value)} options={options} onValueChange={day => onChange(Number(day))} />
    </div>
  )
}

function Zone({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  const { t } = useTranslation()
  const options = useMemo(() => {
    const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
    return [...new Set(['UTC', value, ...known])].sort().map(zone => ({ value: zone, label: zone.replaceAll('_', ' ') }))
  }, [value])
  return (
    <div>
      <div className="mb-1.5 text-label font-medium text-foreground">{t('projectGoal.form.zone')}</div>
      <SettingsMenuSelect aria-label={t('projectGoal.form.zone')} value={value} options={options} searchable onValueChange={onChange} />
    </div>
  )
}

/** The connected sources, for the choice. None while they are not read: then their name can be typed. */
function useSources(workspaceId: string): readonly LoadedSource[] {
  const [sources, setSources] = useState<readonly LoadedSource[]>([])
  useEffect(() => {
    let isLive = true
    window.electronAPI.getSources(workspaceId).then(all => { if (isLive) setSources(all.filter(({ config }) => config.enabled && config.type !== 'local')) }, () => {})
    return () => { isLive = false }
  }, [workspaceId])
  return sources
}
