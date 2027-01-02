/**
 * The page **Goal** of a workstream (AUT-7, docs/cloud/workstream-goals.md): the measured values as a line with the pull requests on it, what was tried
 * with its effect, what is planned, and the money of the week. It takes the place of the chat's messages; the message box stays below it.
 *
 * Whoever may change the workspace sets, pauses, changes and ends the goal here, and nowhere else. The others see the same without the buttons.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleCheck, CircleSlash, Loader2, Pause, Play, RotateCw, Search, Table2, Target, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { withUnit, type GoalAction, type GoalFile, type GoalView } from '@nexgile/shared/threads/goals'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { useMoreLines } from '@nexgile/ui/page-search'
import { Info_Alert, Info_Badge } from '@/components/info'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { CHAT_LAYOUT } from '@/config/layout'
import { peekAppHost, useRoleAllows } from '@/host'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import { GoalChannels } from './GoalChannels'
import { GoalChart } from './GoalChart'
import { GoalDialog } from './GoalDialog'
import { changedMeaning, changedMeasure, isUnderWay, lastProblem, plannedRows, pointsOf, searchedRows, sofar, stepsOf, triedRows, type GoalPoint, type GoalSteps, type TriedRow } from './goal-page-data'
import { useGoalWords, useNotCounted, useRoundTime, useTargetWords } from './goal-words'
import type { WorkstreamGoalState } from './use-goal'

export interface GoalPageProps {
  workspaceId: string
  projectId: string
  projectSlug: string
  state: WorkstreamGoalState
  chat: readonly ProjectChatEntry[]
  projectName: string
  /** The channels of chat programs in which it lives (AUT-8). */
  channels: ReadonlyArray<{ id: string; room: string }>
  threads: ReadonlyMap<string, ThreadRecord>
  onOpenThread: (threadId: string) => void
  /** Back to the chat, at this entry of it. */
  onOpenChat: (entryId?: string) => void
}

const Card = ({ className, children, ...rest }: { className?: string; children: ReactNode; 'data-testid'?: string; 'aria-label'?: string; 'aria-labelledby'?: string }) => (
  <section className={cn('rounded-lg bg-raised p-4 shadow-elev-1 wrap-anywhere', className)} {...rest}>{children}</section>
)

/** The page itself; `side`: "This week" and "Planned" stand in it too, because there is no room beside it. */
export function GoalPage({ side, ...props }: GoalPageProps & { side: ReactNode }) {
  const { t } = useTranslation()
  const { state } = props
  const { view, error } = state
  const goalGuide = peekAppHost()?.goalGuide
  return (
    <div className="@container/goal relative min-h-0 flex-1 overflow-y-auto" data-testid="goal-page">
      <div className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto flex min-h-full w-full min-w-0 flex-col gap-4 px-4 py-4 @min-[600px]/goal:px-6 @min-[600px]/goal:py-6')}>
        {error !== null && !view?.file ? (
          // That there was no goal a while ago says nothing now
          <NotRead error={error} onAgain={state.refresh} />
        ) : view ? (
          <>
            {error !== null && <NotRead error={error} onAgain={state.refresh} />}
            {view.file ? <Goal key={view.file.goal.id} {...props} view={view} file={view.file} side={side} /> : <NoGoal {...props} view={view} />}
            <Past view={view} />
            {goalGuide && <a href={goalGuide} target="_blank" rel="noreferrer noopener" className="w-fit rounded-sm text-label text-accent underline underline-offset-2" data-goal-guide="">{t('projectGoal.guide')}</a>}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center gap-2 text-label text-tertiary" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            {t('projectGoal.loading')}
          </div>
        )}
      </div>
    </div>
  )
}

function NotRead({ error, onAgain }: { error: unknown; onAgain: () => Promise<void> }) {
  const { t } = useTranslation()
  return (
    <Info_Alert variant="error" role="alert" data-testid="goal-not-read">
      <Info_Alert.Description>{t('projectGoal.notRead', { reason: ipcErrorMessage(error) })}</Info_Alert.Description>
      <Button size="sm" variant="secondary" className="mt-2" onClick={() => void onAgain()}>{t('projectGoal.tryAgain')}</Button>
    </Info_Alert>
  )
}

/** Nothing there yet: what a goal is, and the first step. */
function NoGoal({ workspaceId, projectId, projectSlug, state, view }: GoalPageProps & { view: GoalView }) {
  const { t } = useTranslation()
  const maySet = useRoleAllows(RPC_CHANNELS.threads.SET_GOAL)
  const [isOpen, setIsOpen] = useState(false)
  const missing = 'missing' in view.place ? view.place.missing : null
  return (
    <div className="my-auto flex flex-col items-center gap-3 py-12 text-center" data-testid="goal-empty">
      <Target className="size-6 text-tertiary" aria-hidden="true" />
      <h2 className="text-label-lg font-medium text-foreground">{t('projectGoal.empty.title')}</h2>
      <p className="max-w-md text-label text-secondary">{t('projectGoal.empty.text')}</p>
      {missing !== null && <Missing why={missing} />}
      {maySet
        ? <Button size="lg" onClick={() => setIsOpen(true)} data-testid="goal-set">{t('projectGoal.set')}</Button>
        : <p className="max-w-md text-label text-tertiary">{t('projectGoal.empty.others')}</p>}
      <GoalDialog open={isOpen} onOpenChange={setIsOpen} workspaceId={workspaceId} projectId={projectId} projectSlug={projectSlug} state={state} goal={null} />
    </div>
  )
}

const Missing = ({ why }: { why: string }) => {
  const { t } = useTranslation()
  return (
    <Info_Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />} className="text-left" data-testid="goal-no-place">
      <Info_Alert.Description>{t('projectGoal.noPlace', { reason: why })}</Info_Alert.Description>
    </Info_Alert>
  )
}

/** One press, one action: a second one while the first is under way does nothing. */
function useGoalAction({ workspaceId, projectSlug, state }: Pick<GoalPageProps, 'workspaceId' | 'projectSlug' | 'state'>, version: number) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<GoalAction | null>(null)
  const isRunning = useRef(false)
  const act = async (action: GoalAction): Promise<void> => {
    if (isRunning.current) return
    isRunning.current = true
    setBusy(action)
    try {
      state.show(await window.electronAPI.threads.actOnGoal(workspaceId, projectSlug, action, version))
    } catch (error) {
      toast.error(t('projectGoal.notDone'), { description: ipcErrorMessage(error) })
      // Somebody else may have changed it meanwhile
      await state.refresh()
    } finally {
      isRunning.current = false
      setBusy(null)
    }
  }
  return { busy, act }
}

function Goal({ view, file, side, ...props }: GoalPageProps & { view: GoalView; file: GoalFile; side: ReactNode }) {
  const { workspaceId, projectId, projectSlug, state } = props
  const { t } = useTranslation()
  const { goal } = file
  const [isOpen, setIsOpen] = useState(false)
  const maySet = useRoleAllows(RPC_CHANNELS.threads.SET_GOAL)
  const mayAct = useRoleAllows(RPC_CHANNELS.threads.ACT_ON_GOAL)
  const { busy, act } = useGoalAction(props, goal.version)
  const words = useGoalWords(goal)
  const steps = useMemo(() => stepsOf(file), [file])
  const points = useMemo(() => pointsOf(file, steps), [file, steps])
  const { state: stands } = goal
  const now = sofar(goal, points, t)
  const target = useTargetWords()(goal)

  const end = async () => {
    if (await confirmDialog({ title: t('projectGoal.end.title'), description: t('projectGoal.end.text'), confirmLabel: t('projectGoal.end.confirm'), destructive: true })) await act('end')
  }

  return (
    <>
      <Card aria-labelledby="goal-title" data-testid="goal-card" className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 @min-[600px]/goal:flex-row @min-[600px]/goal:items-start">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 id="goal-title" className="text-title font-semibold text-foreground" data-testid="goal-title">
              {goal.title}
              {stands !== 'active' && (
                <Info_Badge color={goal.over?.why === 'reached' ? 'success' : 'default'} className="ml-2 align-middle" data-testid="goal-state">
                  {t(stands === 'paused' ? 'projectGoal.paused' : `projectGoal.over.${goal.over?.why ?? 'ended'}`)}
                </Info_Badge>
              )}
            </h2>
            <p className="text-label text-secondary" data-testid="goal-how">
              {words.measure.before}{words.measure.code && <> <code className="font-mono text-label-sm">{words.measure.code}</code></>}{words.measure.after}
              {[words.until, ...words.guards].filter(Boolean).map(part => <span key={part}>{'\u00a0· '}{part}</span>)}
            </p>
          </div>
          <div className="flex flex-none flex-wrap gap-2">
            {stands !== 'over' && mayAct && (
              <Button variant="secondary" disabled={busy !== null} onClick={() => void act(stands === 'paused' ? 'resume' : 'pause')} data-testid={stands === 'paused' ? 'goal-resume' : 'goal-pause'}>
                {stands === 'paused' ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
                {t(stands === 'paused' ? 'projectGoal.resume' : 'projectGoal.pause')}
              </Button>
            )}
            {maySet && <Button variant={stands === 'over' ? 'primary' : 'secondary'} onClick={() => setIsOpen(true)} data-testid="goal-change">{t(stands === 'over' ? 'projectGoal.setNext' : 'projectGoal.change')}</Button>}
            {stands !== 'over' && mayAct && <Button variant="secondary" disabled={busy !== null} onClick={() => void end()} data-testid="goal-end">{t('projectGoal.endIt')}</Button>}
          </div>
        </div>
        <Notices view={view} file={file} mayAct={mayAct} busy={busy} act={act} onOpenChat={props.onOpenChat} />
        {now && (
          <p className="text-label text-foreground" data-testid="goal-now">
            {t(now.by ? now.isBetter ? 'projectGoal.nowBetter' : 'projectGoal.nowNot' : 'projectGoal.now', { value: now.now, target, by: now.by ?? '' })}
          </p>
        )}
        {points.length > 0
          ? <GoalChart goal={goal} points={points} steps={steps} />
          : <p className="rounded-md bg-fill-hover px-3 py-6 text-center text-label text-secondary" data-testid="goal-no-values">{t(isUnderWay(file) || view.isMeasuring ? 'projectGoal.measuring' : 'projectGoal.noValues')}</p>}
        {points.some(({ not }) => not) && <p className="flex items-center gap-1.5 text-label-sm text-tertiary"><CircleSlash className="size-3 text-info" aria-hidden="true" />{t('projectGoal.chart.notCounted')}</p>}
        {file.values.length > 0 && <Values file={file} steps={steps} />}
      </Card>
      {side}
      <Tried rows={useMemo(() => triedRows(file, t, steps), [file, t, steps])} steps={steps} threads={props.threads} onOpenThread={props.onOpenThread} />
      <GoalDialog open={isOpen} onOpenChange={setIsOpen} workspaceId={workspaceId} projectId={projectId} projectSlug={projectSlug} state={state} goal={goal} />
    </>
  )
}

function Notices({ view, file, mayAct, busy, act, onOpenChat }: { view: GoalView; file: GoalFile; mayAct: boolean; busy: GoalAction | null; act: (action: GoalAction) => Promise<void>; onOpenChat: GoalPageProps['onOpenChat'] }) {
  const { t } = useTranslation()
  const { goal } = file
  const files = changedMeasure(file)
  const meanings = changedMeaning(file)
  const problem = lastProblem(file)
  const isActive = goal.state === 'active'
  if (goal.over) {
    const isReached = goal.over.why === 'reached'
    return goal.over.why === 'ended' ? null : (
      <Info_Alert variant={isReached ? 'success' : 'info'} icon={isReached ? <CircleCheck aria-hidden="true" /> : undefined} data-testid="goal-over">
        <Info_Alert.Description>{t(`projectGoal.overText.${goal.over.why}`)}</Info_Alert.Description>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => onOpenChat()}>{t('projectGoal.readReport')}</Button>
      </Info_Alert>
    )
  }
  return (
    <>
      {goal.state === 'paused' && <p className="text-label text-secondary" data-testid="goal-paused">{t('projectGoal.pausedText')}{goal.pausedBecause && ` ${goal.pausedBecause}`}</p>}
      {'missing' in view.place && <Missing why={view.place.missing} />}
      {meanings && (
        <Info_Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />} data-testid="goal-changed-meaning">
          <Info_Alert.Title>{t('projectGoal.changedMeasure.title')}</Info_Alert.Title>
          <Info_Alert.Description>{t('projectGoal.changedMeaning.text', { count: meanings.length, names: meanings.map(name => t('projectGoal.changedMeaning.name', { name })).join(', ') })}</Info_Alert.Description>
          {mayAct && <Button size="sm" variant="secondary" className="mt-2" disabled={busy !== null} onClick={() => void act('count_from_now')} data-testid="goal-count-from-now">{t('projectGoal.changedMeasure.count')}</Button>}
        </Info_Alert>
      )}
      {files && (
        <Info_Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />} data-testid="goal-changed-measure">
          <Info_Alert.Title>{t('projectGoal.changedMeasure.title')}</Info_Alert.Title>
          <Info_Alert.Description>{t(files.length ? 'projectGoal.changedMeasure.text' : 'projectGoal.changedMeasure.textNoFiles', { files: files.join(', ') })}</Info_Alert.Description>
          {mayAct && <Button size="sm" variant="secondary" className="mt-2" disabled={busy !== null} onClick={() => void act('count_from_now')} data-testid="goal-count-from-now">{t('projectGoal.changedMeasure.count')}</Button>}
        </Info_Alert>
      )}
      {problem !== null && !('missing' in view.place) && (
        <Info_Alert variant="warning" icon={<TriangleAlert aria-hidden="true" />} data-testid="goal-problem">
          <Info_Alert.Title>{t('projectGoal.problem')}</Info_Alert.Title>
          <Info_Alert.Description><span className="whitespace-pre-wrap">{problem}</span></Info_Alert.Description>
          {mayAct && isActive && !isUnderWay(file) && <Button size="sm" variant="secondary" className="mt-2" disabled={busy !== null} onClick={() => void act('round_now')} data-testid="goal-again">{t('projectGoal.tryAgain')}</Button>}
        </Info_Alert>
      )}
    </>
  )
}

// ─── Every value, with how it was measured ──────────────────────────────────

const ROWS = 50

function Values({ file, steps }: { file: GoalFile; steps: GoalSteps }) {
  const { t, i18n } = useTranslation()
  const [isShown, setIsShown] = useState(false)
  const [most, setMost] = useMoreLines(ROWS)
  const notCounted = useNotCounted()
  const { goal, values } = file
  const when = useMemo(() => new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short', timeZone: goal.timeZone }), [i18n.resolvedLanguage, goal.timeZone])
  const rows = useMemo(() => [...values].reverse(), [values])
  return (
    <div className="space-y-2">
      <Button size="sm" variant="ghost" aria-expanded={isShown} onClick={() => setIsShown(on => !on)} data-testid="goal-values-toggle">
        <Table2 aria-hidden="true" />
        {t(isShown ? 'projectGoal.values.hide' : 'projectGoal.values.show', { count: values.length })}
      </Button>
      {isShown && (
        <div className="max-h-80 overflow-auto rounded-md border border-separator" tabIndex={0} role="group" aria-label={t('projectGoal.values.title')} data-testid="goal-values">
          <table className="w-full border-collapse text-label-sm">
            <caption className="sr-only">{t('projectGoal.values.title')}</caption>
            <thead className="sticky top-0 bg-raised text-left text-tertiary">
              <tr>
                {[`projectGoal.stepHead.${steps.word}`, 'projectGoal.values.value', 'projectGoal.values.when', 'projectGoal.values.commit', 'projectGoal.values.how'].map(key => (
                  <th key={key} scope="col" className="border-b border-separator px-2 py-1.5 font-medium whitespace-nowrap">{t(key)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="align-top">
              {rows.slice(0, most).map(value => (
                <tr key={value.id} className="border-b border-separator last:border-b-0" data-goal-value={value.not?.why ?? 'counts'}>
                  <td className="px-2 py-1.5 tabular-nums">{steps.of(value.round)}</td>
                  <td className="px-2 py-1.5 tabular-nums">
                    <span className="whitespace-nowrap">{withUnit(value.value, goal.unit)}</span>
                    {value.all && value.all.length > 1 && <span className="block text-tertiary">{t('projectGoal.values.of', { all: value.all.map(one => withUnit(one, '')).join(', ') })}</span>}
                    {value.not && <span className="block text-info">{notCounted(value.not)}</span>}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{when.format(Date.parse(value.at))}</td>
                  <td className="px-2 py-1.5 font-mono whitespace-nowrap">{value.commit.slice(0, 8)}{value.pr && <> <PrLink pr={value.pr} /></>}</td>
                  <td className="min-w-40 px-2 py-1.5 text-secondary">{value.measured}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > most && <Button size="sm" variant="ghost" className="m-1" onClick={() => setMost(count => count + ROWS)}>{t('projectGoal.showMore', { count: Math.min(ROWS, rows.length - most) })}</Button>}
        </div>
      )}
    </div>
  )
}

const PrLink = ({ pr }: { pr: NonNullable<GoalPoint['pr']> }) => (
  <a href={pr.url} target="_blank" rel="noopener noreferrer" className="-my-1 inline-flex min-h-6 min-w-6 items-center text-accent underline decoration-1 underline-offset-2">#{pr.number}</a>
)

// ─── What was tried ─────────────────────────────────────────────────────────

const TRIED = 20
/** From so many on they can be searched. */
const SEARCHED = 10

function Tried({ rows, steps, threads, onOpenThread }: { rows: TriedRow[]; steps: GoalSteps; threads: GoalPageProps['threads']; onOpenThread: GoalPageProps['onOpenThread'] }) {
  const { t } = useTranslation()
  const [words, setWords] = useState('')
  const [most, setMost] = useMoreLines(TRIED)
  const found = useMemo(() => searchedRows(rows, words), [rows, words])
  return (
    <Card aria-labelledby="goal-tried" data-testid="goal-tried" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="goal-tried" className="flex-1 text-label-lg font-semibold text-foreground">{t('projectGoal.tried.title')}</h3>
        {rows.length > SEARCHED && (
          <div className="relative w-full @min-[600px]/goal:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden="true" />
            <Input type="search" className="pl-8" value={words} aria-label={t('projectGoal.tried.search')} placeholder={t('projectGoal.tried.search')} onChange={event => { setWords(event.target.value); setMost(TRIED) }} />
          </div>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-label text-secondary">{t('projectGoal.tried.none')}</p>
      ) : found.length === 0 ? (
        <p className="text-label text-secondary" role="status">{t('projectGoal.tried.notFound')}</p>
      ) : (
        <table className="w-full border-collapse text-label">
          <thead className="text-left text-label-sm text-tertiary">
            <tr className="border-b border-separator">
              <th scope="col" className="w-14 py-1.5 pr-2 font-medium">{t(`projectGoal.stepHead.${steps.word}`)}</th>
              <th scope="col" className="py-1.5 pr-2 font-medium">{t('projectGoal.tried.work')}</th>
              <th scope="col" className="w-2/5 py-1.5 font-medium">{t('projectGoal.tried.effect')}</th>
            </tr>
          </thead>
          <tbody className="align-top">
            {found.slice(0, most).map(row => (
              <tr key={row.threadId} className="border-b border-separator last:border-b-0" data-goal-tried={row.effect.kind}>
                <td className="py-2 pr-2 text-secondary tabular-nums">{row.step}</td>
                <td className="py-2 pr-2">
                  <WorkTitle title={row.title} isStrong={row.effect.kind === 'better' && !row.takenBack} threadId={row.threadId} threads={threads} onOpenThread={onOpenThread} />
                  {row.pr && <> <PrLink pr={row.pr} /></>}
                </td>
                <td className="py-2"><Effect row={row} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {found.length > most && <Button size="sm" variant="ghost" onClick={() => setMost(count => count + ROWS)}>{t('projectGoal.showMore', { count: Math.min(ROWS, found.length - most) })}</Button>}
    </Card>
  )
}

/** Opens its thread, while that is still there. */
function WorkTitle({ title, isStrong = false, threadId, threads, onOpenThread }: { title: string; isStrong?: boolean; threadId: string; threads: GoalPageProps['threads']; onOpenThread: GoalPageProps['onOpenThread'] }) {
  const look = cn('text-left text-foreground', isStrong && 'font-medium')
  if (!threads.has(threadId)) return <span className={look}>{title}</span>
  return <button type="button" className={cn(look, 'rounded-xs hover:underline')} onClick={() => onOpenThread(threadId)}>{title}</button>
}

function Effect({ row: { effect, takenBack, files } }: { row: TriedRow }) {
  const { t } = useTranslation()
  const pill = 'h-auto min-h-5 py-0.5 whitespace-normal'
  const back = takenBack ? t('projectGoal.effect.takenBack') : ''
  if (effect.kind === 'better') return takenBack ? <Info_Badge className={pill}>{t('projectGoal.effect.betterBack', { by: effect.by })}</Info_Badge> : <span className="tabular-nums">{effect.by}</span>
  if (effect.kind === 'worse') return <Info_Badge color="warning" className={pill}>{t('projectGoal.effect.worse', { by: effect.by })}{back}</Info_Badge>
  if (effect.kind === 'none') return <Info_Badge className={pill}>{t('projectGoal.effect.none')}</Info_Badge>
  if (effect.kind === 'unknown') return <Info_Badge className={pill}>{t('projectGoal.effect.unknown')}{back}</Info_Badge>
  if (effect.kind === 'nothing') return <Info_Badge className={pill}>{t('projectGoal.effect.nothing')}{back}</Info_Badge>
  return (
    <>
      <Info_Badge color="warning" className={pill}>{effect.kind === 'guard' ? t('projectGoal.effect.guard', { name: effect.guard }) : t('projectGoal.effect.changedMeasure')}{back}</Info_Badge>
      {files.length > 0 && <span className="mt-1 block font-mono text-label-sm text-tertiary">{files.join(', ')}</span>}
    </>
  )
}

// ─── Beside it: this week, what is planned, and its channels ──────────────────────────────

export function GoalSide({ view, isTitled, ...props }: GoalPageProps & { view: GoalView & { file: GoalFile }; isTitled: boolean }) {
  return (
    <>
      <Week {...props} view={view} isTitled={isTitled} />
      <Planned {...props} file={view.file} />
      <GoalChannels channels={props.channels} chat={props.chat} projectName={props.projectName} onOpenChat={props.onOpenChat} />
    </>
  )
}

function Week({ view, isTitled, ...props }: GoalPageProps & { view: GoalView & { file: GoalFile }; isTitled: boolean }) {
  const { t } = useTranslation()
  const { file, spentUsd, withoutPrice, weekEndsAt, nextAt } = view
  const { goal } = file
  const mayAct = useRoleAllows(RPC_CHANNELS.threads.ACT_ON_GOAL)
  const { busy, act } = useGoalAction(props, goal.version)
  const time = useRoundTime(goal.timeZone)
  const used = Math.min(1, spentUsd / goal.weeklyUsd)
  const isUsedUp = spentUsd >= goal.weeklyUsd * 0.995
  const runs = isUnderWay(file) || view.isMeasuring
  const most = Number.isInteger(goal.weeklyUsd) ? String(goal.weeklyUsd) : goal.weeklyUsd.toFixed(2)
  const spent = t('projectGoal.week.spent', { spent: spentUsd.toFixed(2), most })
  const isNotKnown = withoutPrice && spentUsd === 0
  return (
    <Card data-testid="goal-week" {...(isTitled ? { 'aria-labelledby': 'goal-week' } : { 'aria-label': t('projectGoal.week.title') })} className="space-y-3">
      {isTitled && <h3 id="goal-week" className="text-label-lg font-semibold text-foreground">{t('projectGoal.week.title')}</h3>}
      <div className="space-y-1.5">
        <div className="text-label text-foreground" data-testid="goal-spent">{isNotKnown ? t('projectGoal.week.notKnown') : spent}</div>
        {!isNotKnown && <div className="h-2 overflow-hidden rounded-full bg-fill-pressed" role="progressbar" aria-label={t('projectGoal.week.money')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used * 100)} aria-valuetext={spent}>
          <div className={cn('h-full rounded-full', isUsedUp ? 'bg-info-solid' : 'bg-accent-solid')} style={{ width: `${used * 100}%` }} />
        </div>}
        {withoutPrice && <p className="text-label-sm text-secondary" data-testid="goal-without-price">{t('projectGoal.week.withoutPrice', { most })}</p>}
      </div>
      {isUsedUp && goal.state === 'active' && weekEndsAt && <p className="text-label-sm text-info">{t('projectGoal.week.usedUp', { time: time(weekEndsAt) })}</p>}
      {goal.state === 'active' && (runs ? (
        <div className="flex items-center gap-2 text-label text-secondary" role="status" data-testid="goal-under-way">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          {t(view.isMeasuring ? 'projectGoal.week.measures' : 'projectGoal.week.underWay', { number: file.rounds.at(-1)?.n ?? 1 })}
        </div>
      ) : nextAt && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-label" data-testid="goal-next">
          <span className="text-secondary">{t('projectGoal.week.next')}</span>
          <span className="font-medium text-foreground">{time(nextAt)}</span>
        </div>
      ))}
      <p className="text-label-sm text-tertiary">{t(goal.state === 'over' ? 'projectGoal.week.over' : goal.state === 'paused' ? 'projectGoal.week.paused' : 'projectGoal.week.stops')}</p>
      {goal.state === 'active' && mayAct && !runs && (
        <Button size="sm" variant="secondary" disabled={busy !== null || 'missing' in view.place} onClick={() => void act('round_now')} data-testid="goal-round-now">
          <RotateCw aria-hidden="true" />
          {t('projectGoal.week.now')}
        </Button>
      )}
    </Card>
  )
}

function Planned({ file, chat, threads, onOpenThread, onOpenChat }: GoalPageProps & { file: GoalFile }) {
  const { t } = useTranslation()
  const rows = useMemo(() => plannedRows(file, chat), [file, chat])
  return (
    <Card aria-labelledby="goal-planned" data-testid="goal-planned" className="space-y-1">
      <h3 id="goal-planned" className="text-label-lg font-semibold text-foreground">{t('projectGoal.planned.title')}</h3>
      {rows.length === 0 ? (
        <p className="text-label text-secondary">{t(file.goal.state === 'over' ? 'projectGoal.planned.over' : 'projectGoal.planned.none')}</p>
      ) : (
        <ul>
          {rows.map(row => (
            <li key={row.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-separator py-2 text-label last:border-b-0" data-goal-planned={row.kind}>
              <span className="min-w-32 flex-1">
                {row.kind === 'asks'
                  ? <button type="button" className="rounded-xs text-left text-foreground hover:underline" onClick={() => onOpenChat(row.cardId)}>{row.title}</button>
                  : <><WorkTitle title={row.title} threadId={row.threadId} threads={threads} onOpenThread={onOpenThread} />{row.pr && <> <PrLink pr={row.pr} /></>}</>}
              </span>
              <Info_Badge color={row.kind === 'asks' || row.kind === 'waits' ? 'warning' : 'default'}>{t(row.kind === 'waits' && !row.pr ? 'projectGoal.planned.waitsForPerson' : `projectGoal.planned.${row.kind}`)}</Info_Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Past({ view: { past } }: { view: GoalView }) {
  const { t, i18n } = useTranslation()
  const [isShown, setIsShown] = useState(false)
  const day = useMemo(() => new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' }), [i18n.resolvedLanguage])
  if (past.length === 0) return null
  return (
    <div data-testid="goal-past">
      <Button size="sm" variant="ghost" aria-expanded={isShown} onClick={() => setIsShown(on => !on)}>
        <ChevronRight className={cn('transition-transform duration-micro', isShown && 'rotate-90')} aria-hidden="true" />
        {t('projectGoal.past.title', { count: past.length })}
      </Button>
      {isShown && (
        <ul className="mt-1 space-y-1 pl-2">
          {past.map(({ id, title, over, setAt, unit, best }) => (
            <li key={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-foreground">
              <span className="min-w-0 wrap-anywhere">{title}</span>
              <Info_Badge color={over?.why === 'reached' ? 'success' : 'default'}>{t(`projectGoal.over.${over?.why ?? 'ended'}`)}</Info_Badge>
              <span className="text-label-sm text-tertiary">
                {day.format(Date.parse(setAt))}{over && ` – ${day.format(Date.parse(over.at))}`}{best !== undefined && ` · ${t('projectGoal.past.best', { value: withUnit(best, unit) })}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
