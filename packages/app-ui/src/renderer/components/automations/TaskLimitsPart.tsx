/**
 * "At most" on the page of a task (AUT-5, docs/cloud/task-limits.md): what one run, an hour, a day and a month may use, what was used of it
 * and what was skipped, with **Raise for today**. An owner of the workspace changes it; everybody else sees it.
 *
 * Only the fields that somebody typed in are theirs: the others follow what the workspace says, also while the form is open. When somebody
 * else changed one that was typed in, the page says so before anything goes over it.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Hourglass, Info, PauseCircle } from 'lucide-react'
import { useToday } from '@nexgile/ui/each-minute'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { TaskLimits, TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { Info_Alert, Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { useRoleAllows, useSharedWorkspace } from '@/host'
import type { TaskLimitsState } from '@/hooks/useTaskLimits'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import { RaiseForToday } from './RaiseForToday'
import { twoWaysWords } from '@/lib/typed-number-words'
import { amountOf, changedMeanwhile, fieldText, fullChip, momentOf, MONEY, readDraft, type FieldProblem, type LimitNumber, type LimitsDraft } from './task-limit-fields'

const errorCode = (error: unknown): string | undefined => (error as { code?: string } | null)?.code

export interface TaskLimitsPartProps {
  workspaceId: string
  taskId: string
  limits: TaskLimitsState
  /** Messages that the platform skipped by itself since the task began, those that wait there, and whether anything there can start it. */
  outside?: { skipped: number; waiting: number; canStart: boolean } | null
}

/** Above the page of a task that is off: that it did that itself, and why. */
export function SwitchedItselfOff({ off, onSwitchOn }: { off: NonNullable<TaskLimitsView['off']>; onSwitchOn?: (() => void) | undefined }) {
  useToday()
  const { t, i18n } = useTranslation()
  return (
    <Info_Alert variant="info" icon={<PauseCircle aria-hidden />} data-testid="task-limits-off">
      <Info_Alert.Title>{t('automations.limits.off.title', { when: momentOf(off.at, i18n.resolvedLanguage) })}</Info_Alert.Title>
      <Info_Alert.Description>{t(`automations.limits.off.${off.why}`, { count: off.count })}</Info_Alert.Description>
      {onSwitchOn && <Button size="sm" variant="secondary" className="mt-2" onClick={onSwitchOn} data-testid="task-limits-on">{t('automations.limits.off.on')}</Button>}
    </Info_Alert>
  )
}

export function TaskLimitsPart(props: TaskLimitsPartProps) {
  const { t } = useTranslation()
  const { view, loading, error, refresh } = props.limits
  // an automation that starts no runs has no limits, nor has a workspace of an earlier version
  if (!view && !loading && error === null) return null
  return (
    <Info_Section title={t('automations.limits.title')} description={t('automations.limits.hint')}>
      <div className="@container px-3.5 py-3" data-testid="task-limits">
        {view ? (
          <Limits key={props.taskId} {...props} view={view} />
        ) : loading ? (
          <p role="status" className="text-label-sm text-secondary">{t('automations.limits.loading')}</p>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <Problem>{t('automations.limits.notRead')}</Problem>
            <Button size="sm" variant="secondary" onClick={() => void refresh()}>{t('automations.limits.tryAgain')}</Button>
          </div>
        )}
      </div>
    </Info_Section>
  )
}

export function Problem({ children, ...rest }: { children: ReactNode; id?: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-label-sm text-destructive" {...rest}>
      <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  )
}

function Limits({ workspaceId, taskId, limits: state, outside = null, view: said }: TaskLimitsPartProps & { view: TaskLimitsView }) {
  useToday()
  const { t, i18n } = useTranslation()
  // it got its address or a trigger just now: the workspace hears of it with the first message, and has the stricter standards from then on
  const view = useMemo(() => (outside?.canStart && !said.chosen && said.outside ? { ...said, limits: said.outside } : said), [said, outside?.canStart])
  const { limits } = view
  const mayChange = useRoleAllows(RPC_CHANNELS.automations.SET_LIMITS)
  const mayRaise = useRoleAllows(RPC_CHANNELS.automations.RAISE_LIMITS)
  const isShared = useSharedWorkspace()
  const [draft, setDraft] = useState<LimitsDraft | null>(null)
  const [theirs, setTheirs] = useState<Array<LimitNumber | 'whenFull'>>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [raising, setRaising] = useState(false)
  const [open, setOpen] = useState(false)
  const running = useRef(false)
  const form = useRef<HTMLFormElement>(null)

  // Somebody else changed what this person is typing in: they are told, and save over it only after that
  const meanwhile = draft ? changedMeanwhile(limits, draft).join() : ''
  useEffect(() => {
    if (!meanwhile) return
    setTheirs(before => [...new Set([...before, ...(meanwhile.split(',') as Array<LimitNumber | 'whenFull'>)])])
    setDraft(before => before && { ...before, base: limits })
  }, [meanwhile, limits])

  const { next, problems, isChanged } = readDraft(limits, draft)
  const language = i18n.resolvedLanguage
  const amount = (value: number) => amountOf(value, language)

  const type = (name: LimitNumber, text: string) => {
    setProblem(null)
    setDraft(before => ({ base: limits, ...before, numbers: { ...before?.numbers, [name]: text } }))
  }
  const discard = () => {
    setDraft(null)
    setTheirs([])
    setProblem(null)
  }
  /** One change at a time: a second press while the first is under way does nothing. */
  const change = async (work: () => Promise<TaskLimitsView>, done: () => void) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      state.show(await work())
      done()
    } catch (error) {
      if (errorCode(error) === 'TASK_LIMITS_CHANGED') await state.refresh()
      setProblem(t(errorCode(error) === 'TASK_LIMITS_CHANGED' ? 'automations.limits.changed' : 'automations.limits.notSaved', { reason: ipcErrorMessage(error) }))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const save = (chosen: TaskLimits) => change(() => window.electronAPI.setTaskLimits(workspaceId, taskId, chosen, limits), discard)
  const submit = () => {
    const [first] = Object.keys(problems)
    if (first) {
      if (first === 'atOnce' || first === 'offAfter') setOpen(true)
      form.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus()
      return
    }
    if (isChanged) void save(next)
  }

  const chip = fullChip(view, outside?.skipped ?? null, outside?.waiting)
  const used: Partial<Record<LimitNumber, string>> = {
    perHour: t('automations.limits.soFar', { count: view.use.hour.runs }),
    perDay: t('automations.limits.soFar', { count: view.use.day.runs }),
    ...(view.use.working > 0 ? { atOnce: t('automations.limits.atWork', { count: view.use.working }) } : {}),
  }
  const field = (name: LimitNumber) => (
    <LimitField
      key={name}
      name={name}
      value={limits[name]}
      text={draft?.numbers[name]}
      used={used[name]}
      problem={problems[name]}
      onType={mayChange ? text => type(name, text) : undefined}
      busy={busy}
    />
  )
  const month = view.use.month.usd
  const monthLimit = view.raised?.monthUsd !== undefined ? view.raised.monthUsd : limits.monthUsd

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {view.unreadable && (
        <Info_Alert variant="error" icon={<CircleAlert aria-hidden />} data-testid="task-limits-unreadable">
          <Info_Alert.Description className="mt-0">{t(limits.monthUsd === null && limits.runUsd === null ? 'automations.limits.unreadable' : 'automations.limits.unreadableMoney')}</Info_Alert.Description>
        </Info_Alert>
      )}
      {view.before && (
        <Info_Alert variant="warning" icon={<Info aria-hidden />} data-testid="task-limits-new">
          <Info_Alert.Title>{t('automations.limits.before.title')}</Info_Alert.Title>
          <Info_Alert.Description>
            {view.before.runs === 0 ? t('automations.limits.before.never') : t('automations.limits.before.used', { count: view.before.runs, amount: amount(view.before.usd) })} {t('automations.limits.before.room')}
          </Info_Alert.Description>
          {mayChange && !isChanged && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={busy} aria-busy={busy || undefined} onClick={() => void save(limits)} data-testid="task-limits-keep">{t('automations.limits.before.keep')}</Button>
              <Button size="sm" variant="ghost" onClick={() => form.current?.querySelector('input')?.focus()}>{t('automations.limits.before.change')}</Button>
            </div>
          )}
        </Info_Alert>
      )}

      <form
        ref={form}
        noValidate
        className="flex min-w-0 flex-col gap-3"
        onSubmit={event => {
          event.preventDefault()
          submit()
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || !draft || busy) return
          event.stopPropagation()
          discard()
        }}
      >
        <Fields>{(['runUsd', 'perHour', 'perDay', 'monthUsd'] as const).map(field)}</Fields>

        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-label text-foreground tabular-nums" data-testid="task-limits-month">
            {monthLimit === null ? t('automations.limits.month', { spent: amount(month) }) : t('automations.limits.monthOf', { spent: amount(month), limit: amount(monthLimit) })}
          </span>
          {monthLimit !== null && (
            <div
              role="meter"
              aria-label={t('automations.limits.field.monthUsd')}
              aria-valuemin={0}
              aria-valuemax={Math.max(monthLimit, 0.01)}
              aria-valuenow={Math.min(Math.max(monthLimit, 0.01), month)}
              aria-valuetext={t('automations.limits.monthOf', { spent: amount(month), limit: amount(monthLimit) })}
              className="h-1.5 overflow-hidden rounded-full bg-sunken"
            >
              <div className={cn('h-full rounded-full', month >= monthLimit ? 'bg-destructive-solid' : 'bg-accent-solid')} style={{ width: `${Math.min(100, Math.max(monthLimit === 0 ? 100 : (month / monthLimit) * 100, month > 0 ? 2 : 0))}%` }} />
            </div>
          )}
          {view.withoutPrice && <p className="text-label-sm text-secondary">{t('automations.limits.withoutPrice')}</p>}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <span role="status" className="flex min-w-0 flex-1 basis-48 flex-col items-start gap-1">
            {chip ? (
              <>
                <span className="inline-flex min-h-5 max-w-full items-center rounded-xs bg-info-tint px-1.5 text-label-sm font-medium text-info" data-testid="task-limits-full" data-full={chip.by}>
                  {t(`automations.limits.full.${chip.by}`)}{chip.count > 0 && `: ${t(chip.waits ? 'automations.limits.waiting' : 'automations.limits.skipped', { count: chip.count })}`}
                </span>
                {chip.until && <span className="text-label-sm text-secondary">{t('automations.limits.roomAt', { when: momentOf(chip.until, language) })}</span>}
              </>
            ) : view.skipped.day > 0 ? (
              <span className="text-label-sm text-secondary" data-testid="task-limits-skipped">{t('automations.limits.skippedToday', { count: view.skipped.day })}</span>
            ) : null}
          </span>
          {mayRaise && <Button type="button" size="sm" variant="secondary" onClick={() => setRaising(true)} data-testid="task-limits-raise">{t('automations.limits.raise')}</Button>}
        </div>
        {view.raised && (
          <Info_Alert variant="success" inline icon={<Hourglass aria-hidden />} data-testid="task-limits-raised">
            <Info_Alert.Description className="mt-0">
              {t('automations.limits.raisedUntil', { when: momentOf(view.raised.until, language) })}{' '}
              {(['perHour', 'perDay', 'monthUsd'] as const).flatMap(name => {
                const value = view.raised![name]
                return value === undefined ? [] : [`${t(`automations.limits.field.${name}`)}: ${value === null ? t('automations.limits.none') : name === 'monthUsd' ? t('automations.limits.dollars', { amount: amount(value) }) : value}`]
              }).join(' · ')}
            </Info_Alert.Description>
            {mayRaise && <Button type="button" size="sm" variant="ghost" className="mt-1 -ml-2" disabled={busy} onClick={() => void change(() => window.electronAPI.raiseTaskLimits(workspaceId, taskId, null), () => {})} data-testid="task-limits-raise-end">{t('automations.limits.endNow')}</Button>}
          </Info_Alert>
        )}

        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="link" className="min-h-6 self-start pointer-coarse:min-h-8" data-testid="task-limits-more">{t(open ? 'automations.limits.less' : 'automations.limits.more')}</Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <Fields>
              {field('atOnce')}
              {field('offAfter')}
              <WhenFull value={next.whenFull} busy={busy} onChange={mayChange ? whenFull => { setProblem(null); setDraft(before => ({ base: limits, numbers: {}, ...before, whenFull })) } : undefined} />
            </Fields>
          </CollapsibleContent>
        </Collapsible>

        {theirs.length > 0 && isChanged && (
          <Info_Alert variant="info" inline icon={<Info aria-hidden />} role="status" data-testid="task-limits-theirs">
            <Info_Alert.Description className="mt-0">
              {t('automations.limits.theirs')}{' '}
              {theirs.map(name => `${t(`automations.limits.field.${name}`)}: ${name === 'whenFull' ? t(`automations.limits.whenFull.${limits.whenFull}`) : fieldText(name, limits[name]) || t(name === 'offAfter' ? 'automations.limits.never' : 'automations.limits.none')}`).join(' · ')}
            </Info_Alert.Description>
          </Info_Alert>
        )}
        {problem && <Problem>{problem}</Problem>}
        {mayChange && draft && isChanged && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={busy} aria-busy={busy || undefined} data-testid="task-limits-save">{t(busy ? 'automations.limits.saving' : 'automations.limits.save')}</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={discard}>{t('automations.limits.discard')}</Button>
          </div>
        )}
        {!mayChange && isShared && <p className="text-label-sm text-secondary">{t('automations.limits.ownersOnly')}</p>}
      </form>

      {raising && <RaiseForToday workspaceId={workspaceId} taskId={taskId} view={view} hasSkipped={chip !== null && !chip.waits && chip.count > 0} hasMessages={outside !== null} onRaised={raised => { state.show(raised); setRaising(false) }} onClose={() => setRaising(false)} />}
    </div>
  )
}

/** Two beside each other, and one below the other where the column is narrow. */
const Fields = ({ children }: { children: ReactNode }) => <div className="grid min-w-0 gap-x-3 gap-y-3 @xs:grid-cols-2">{children}</div>

/** What is wrong with a field, in words. */
export function useProblemText(): (problem: FieldProblem) => string {
  const { t, i18n } = useTranslation()
  return problem => (problem.typed !== undefined && twoWaysWords(t, problem.typed)) || t(`automations.limits.problem.${problem.key}`, { max: problem.max === undefined ? '' : amountOf(problem.max, i18n.resolvedLanguage) })
}

interface LimitFieldProps {
  name: LimitNumber
  value: number | null
  /** What was typed; undefined while nobody did. */
  text: string | undefined
  used?: string | undefined
  problem?: FieldProblem | undefined
  busy: boolean
  /** Not set: the person sees it only. */
  onType?: ((text: string) => void) | undefined
}

export function LimitField({ name, value, text, used, problem, busy, onType }: LimitFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const problemText = useProblemText()
  const isMoney = MONEY.has(name)
  const unit = isMoney ? t('automations.limits.unit.dollars') : name === 'offAfter' ? t('automations.limits.unit.inARow') : null
  const none = t(name === 'offAfter' ? 'automations.limits.never' : 'automations.limits.none')
  const typed = text ?? fieldText(name, value)
  const label = <span className="min-w-0 text-label-sm text-secondary">{t(`automations.limits.field.${name}`)}</span>
  const soFar = used && <span className="shrink-0 text-label-sm text-tertiary tabular-nums" id={`${id}-used`}>{used}</span>
  if (!onType) {
    return (
      <div className="flex min-w-0 flex-col gap-0.5" data-limit={name}>
        <span className="flex flex-wrap items-baseline justify-between gap-x-2">{label}{soFar}</span>
        <span className="text-label text-foreground tabular-nums">{value === null ? none : [fieldText(name, value), unit].filter(Boolean).join(' ')}</span>
      </div>
    )
  }
  return (
    <div className="@container flex min-w-0 flex-col gap-1" data-limit={name}>
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <label htmlFor={id} className="min-w-0">{label}</label>
        {soFar}
        {/* beside a long amount there is no room for it in a narrow field */}
        {isMoney && typed.trim() && <span aria-hidden className="shrink-0 text-label-sm text-tertiary @[11rem]:hidden">{unit}</span>}
      </span>
      <div className="relative min-w-0">
        <Input
          id={id}
          name={name}
          value={typed}
          inputMode={isMoney ? 'decimal' : 'numeric'}
          autoComplete="off"
          maxLength={16}
          readOnly={busy}
          placeholder={none}
          aria-invalid={problem ? true : undefined}
          aria-describedby={[unit && `${id}-unit`, used && `${id}-used`, problem && `${id}-problem`].filter(Boolean).join(' ') || undefined}
          className={cn('tabular-nums', unit && typed.trim() && (isMoney ? '@[11rem]:pr-20' : 'pr-20'))}
          onChange={event => onType(event.target.value)}
        />
        {unit && <span id={`${id}-unit`} className={cn('pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-label-sm text-tertiary', isMoney && '@max-[11rem]:hidden', !typed.trim() && 'sr-only')}>{unit}</span>}
      </div>
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problemText(problem)}</p>}
    </div>
  )
}

function WhenFull({ value, busy, onChange }: { value: TaskLimits['whenFull']; busy: boolean; onChange?: ((value: TaskLimits['whenFull']) => void) | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const label = t('automations.limits.field.whenFull')
  return (
    <div className="flex min-w-0 flex-col gap-1 @xs:col-span-2 @md:col-span-1" data-limit="whenFull">
      {onChange ? <label htmlFor={id} className="text-label-sm text-secondary">{label}</label> : <span className="text-label-sm text-secondary">{label}</span>}
      {onChange ? (
        <select id={id} name="whenFull" value={value} disabled={busy} className="field-surface h-control-lg w-full min-w-0 truncate rounded-md px-2 text-base text-foreground md:text-label" onChange={event => onChange(event.target.value as TaskLimits['whenFull'])}>
          {(['skip', 'wait'] as const).map(one => <option key={one} value={one}>{t(`automations.limits.whenFull.${one}`)}</option>)}
        </select>
      ) : (
        <span className="text-label text-foreground">{t(`automations.limits.whenFull.${value}`)}</span>
      )}
    </div>
  )
}
