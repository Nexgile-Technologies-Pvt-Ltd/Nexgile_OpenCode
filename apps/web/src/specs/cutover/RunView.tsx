/**
 * RPL-5: a rehearsal or the run itself, as the people of the night see it: how it stands against the plan, what is to be
 * done now with large buttons, what comes later and why it is still closed, what is over, and the log. A press of
 * anybody shows for everybody within two seconds: the project's events say that something was pressed, and while they
 * may be held up on the way the page asks again every few seconds itself. When the server cannot be reached the page
 * keeps what it last read, and says how old that is.
 */
import { useKeptMost } from '../../shell/kept-place'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, FileText, Flag, Play, Printer, StickyNote, TriangleAlert, Undo2, X } from 'lucide-react'
import type { CutoverActionBody, CutoverEntry, CutoverRun, CutoverStep, SpecProjectDetail } from '@nexgile/platform-client'
import { forecastOf, MINUTE, type CutoverForecast, type CutoverRunState } from '@nexgile/spec-model/cutover'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { DocumentFileButton } from '../doc-files'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath } from '../paths'
import { cutoverProblem, ENTRY_KEYS, modelOf, OUTCOME_KEYS, runNow, STATE_KEYS, stateOf, stepNow, undoList, type Closed, type CutoverProblem, type StepButton, type StepNow } from './model'
import { Boxed, KindBadge, StepTitle, StepWords, useLength, usePersonName, usePlanClock, useSend, useStepNames, type PlanClock, Who } from './parts'
import { QuestionDialog, type RunQuestion } from './run-dialogs'
import { Sheet } from './Sheet'

/** How often a run that goes on is read again without an event. */
export const RUN_REFRESH_MS = 5_000
/** How often the page looks at the clock. */
const TICK_MS = 10_000
/** Entries of the log that show at once. */
const LOG_ROWS = 30

const BUTTONS: Record<StepButton, { key: string; icon: typeof Play | null; primary: boolean }> = {
  start: { key: 'specs.cutover.press.start', icon: Play, primary: true },
  start_anyway: { key: 'specs.cutover.press.startAnyway', icon: null, primary: false },
  done: { key: 'specs.cutover.press.done', icon: Check, primary: true },
  problem: { key: 'specs.cutover.press.problem', icon: TriangleAlert, primary: false },
  solved: { key: 'specs.cutover.press.solved', icon: Check, primary: true },
  go: { key: 'specs.cutover.press.go', icon: Check, primary: true },
  no_go: { key: 'specs.cutover.press.noGo', icon: X, primary: false },
  undone: { key: 'specs.cutover.press.undone', icon: Undo2, primary: true },
  reopen: { key: 'specs.cutover.press.reopen', icon: null, primary: false },
}
/** The ones that are pressed again and again in the night: large enough for a thumb. */
const LARGE = 'min-h-14 w-full gap-2 text-label-lg'
const SMALL: ReadonlySet<StepButton> = new Set(['start_anyway', 'reopen'])

/** How the run stands against its plan: "18 min behind; the window still holds." */
export function forecastKey(f: Pick<CutoverForecast, 'behind' | 'spare'>): string {
  const holds = f.spare >= 0
  if (f.behind > 0) return holds ? 'specs.cutover.forecast.behindHolds' : 'specs.cutover.forecast.behindLate'
  if (f.behind < 0) return holds ? 'specs.cutover.forecast.aheadHolds' : 'specs.cutover.forecast.aheadLate'
  return holds ? 'specs.cutover.forecast.onTimeHolds' : 'specs.cutover.forecast.onTimeLate'
}

function ClosedLine({ closed, names }: { closed: Closed; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation()
  const text =
    closed.why === 'conditions'
      ? t('specs.cutover.closed.conditions', { count: closed.missing, formatted: formatNumber(closed.missing) })
      : t(closed.why === 'decision' ? 'specs.cutover.closed.decision' : 'specs.cutover.closed.steps', { count: closed.steps.length, steps: formatList(closed.steps.map((s) => names.get(s) ?? '')) })
  return <p className="text-label-sm text-foreground/80 wrap-anywhere" data-cutover-closed={closed.why}>{text}</p>
}

interface CardProps {
  step: CutoverStep
  number: number
  state: CutoverRunState
  now: StepNow
  forecast: CutoverForecast
  clock: PlanClock
  at: number
  names: ReadonlyMap<string, string>
  act(body: CutoverActionBody): Promise<void>
  onStale(): void
  onAsk(q: RunQuestion): void
}

/** The times of a step in the run: what happened, else what is expected. */
function TimeLine({ step, state, forecast, clock, at }: Pick<CardProps, 'step' | 'state' | 'forecast' | 'clock' | 'at'>) {
  const { t } = useTranslation()
  const length = useLength()
  const is = state.steps.get(step.id)!
  const planned = clock.range(forecast.planned.steps.get(step.id)!)
  const over = is.startedAt !== null && is.endedAt === null && is.state !== 'no_go' ? Math.floor((at - is.startedAt) / MINUTE) - step.minutes : 0
  return (
    <p className="text-label-sm text-foreground/80 wrap-anywhere">
      {is.startedAt === null ? null : is.endedAt === null ? <span className="font-medium text-foreground">{t('specs.cutover.run.since', { time: clock.full(is.startedAt) })} </span> : <span className="font-medium text-foreground">{t('specs.cutover.run.took', { time: clock.range({ start: is.startedAt, end: is.endedAt }) })} </span>}
      {over > 0 && <span className="font-medium text-foreground" data-cutover-over={over}>{t('specs.cutover.run.longer', { length: length(over) })} </span>}
      <span>{t('specs.cutover.run.planned', { time: planned })}</span>
      {is.undoneAt !== null && <span className="font-medium text-foreground"> {t('specs.cutover.file.undoneAt', { time: clock.full(is.undoneAt) })}</span>}
    </p>
  )
}

/** A step to be done now, or one that comes later: everything it says, and its buttons. */
export function RunStep({ step, number, state, now, forecast, clock, at, names, act, onStale, onAsk }: CardProps) {
  const { t } = useTranslation()
  const { busy, problem, send } = useSend(onStale)
  /** The tick that is on its way: it shows at once, and goes again when it is refused. */
  const [ticking, setTicking] = useState<{ condition: number; on: boolean } | null>(null)
  const is = state.steps.get(step.id)!
  const name = names.get(step.id)!
  const tick = (condition: number, on: boolean) => {
    setTicking({ condition, on })
    void send(() => act({ action: 'tick', stepId: step.id, condition, on })).then(() => setTicking(null))
  }
  const press = (b: StepButton) => {
    if (b === 'start_anyway') return onAsk({ ask: 'exception', step: step.id, open: now.closed && now.closed.why !== 'conditions' ? now.closed.steps : [] })
    if (b === 'start' && step.kind === 'no_return') return onAsk({ ask: 'no_return', step: step.id })
    if (b === 'problem' || b === 'solved' || b === 'go' || b === 'no_go') return onAsk({ ask: b, step: step.id })
    if (b === 'reopen') return void send(() => act({ action: 'reopen', stepId: step.id, from: is.state as 'running' | 'problem' | 'done' | 'no_go' }))
    void send(() => act({ action: b, stepId: step.id }))
  }
  const large = now.buttons.filter((b) => !SMALL.has(b))
  const small = now.buttons.filter((b) => SMALL.has(b))
  const blocked = (b: StepButton) => busy || (b === 'go' && now.closed?.why === 'conditions')
  return (
    <li className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 ${is.state === 'problem' ? 'border-destructive' : ''}`} data-cutover-run-step={number} data-cutover-state={is.state}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <h4 className="min-w-0 font-semibold wrap-anywhere"><StepTitle number={number} name={step.name} /></h4>
        <span className="flex flex-wrap items-center gap-2">
          {is.undoneAt !== null ? <span className="rounded border border-border px-1.5 py-0.5 text-label-sm font-medium">{t('specs.cutover.group.undone')}</span> : is.state !== 'waiting' && <span className={`rounded px-1.5 py-0.5 text-label-sm font-medium ${is.state === 'problem' || is.state === 'no_go' ? 'border border-destructive text-destructive' : 'bg-accent-tint text-accent'}`}>{t(STATE_KEYS[is.state])}</span>}
          <KindBadge kind={step.kind} />
        </span>
      </div>
      <p className="text-label-sm"><Who step={step} /></p>
      <TimeLine step={step} state={state} forecast={forecast} clock={clock} at={at} />
      <StepWords step={step} />
      {step.conditions.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy || !now.ticks}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.cutover.step.conditions')}</legend>
          {step.conditions.map((c, n) => (
            <label key={n} className="flex min-h-11 min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2 text-label-sm">
              <input type="checkbox" className="size-5 shrink-0" checked={ticking?.condition === n ? ticking.on : is.ticked.includes(n)} onChange={(event) => tick(n, event.target.checked)} data-cutover-tick={n} />
              <span className="min-w-0 wrap-anywhere">{c}</span>
            </label>
          ))}
        </fieldset>
      )}
      {now.closed && <ClosedLine closed={now.closed} names={names} />}
      {large.length > 0 && (
        <div className={`grid gap-2 ${large.length > 1 ? 'grid-cols-2' : ''}`}>
          {large.map((b) => {
            const { key, icon: Icon, primary } = BUTTONS[b]
            const Button = primary ? PrimaryButton : SecondaryButton
            // the first button is the one that brings the run on
            return <Button key={b} className={`${LARGE} ${large.length === 3 && b === large[0] ? 'col-span-2' : ''}`} disabled={blocked(b)} aria-disabled={blocked(b)} aria-label={t('specs.cutover.press.of', { button: t(key), step: name })} onClick={() => press(b)} data-cutover-press={b}>{Icon && <Icon aria-hidden="true" className="size-5 shrink-0" />}<span className="min-w-0 wrap-anywhere">{t(key)}</span></Button>
          })}
        </div>
      )}
      {small.length > 0 && <div className="flex flex-wrap gap-2">{small.map((b) => <SecondaryButton key={b} disabled={busy} aria-label={t('specs.cutover.press.of', { button: t(BUTTONS[b].key), step: name })} onClick={() => press(b)} data-cutover-press={b}>{t(BUTTONS[b].key)}</SecondaryButton>)}</div>}
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

function Group({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  if (count === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-cutover-group={id} data-count={count}>
      <h3 id={id} className="text-label-sm font-semibold">{title}</h3>
      <ol className="flex min-w-0 flex-col gap-3">{children}</ol>
    </section>
  )
}

/** One entry of the log in words. */
export function useEntryWords(steps: readonly CutoverStep[], names: ReadonlyMap<string, string>): (e: CutoverEntry) => string[] {
  const { t } = useTranslation()
  return (e) => {
    const step = e.stepId ? (names.get(e.stepId) ?? '') : ''
    const condition = e.condition === null ? '' : (steps.find((s) => s.id === e.stepId)?.conditions[e.condition] ?? '')
    const what = e.kind === 'note' && step ? t('specs.cutover.entry.noteOn', { step }) : t(ENTRY_KEYS[e.kind], { step, condition })
    return [what, ...(e.open.length > 0 ? [t('specs.cutover.entry.exception', { steps: formatList(e.open.map((s) => names.get(s) ?? '')) })] : []), ...(e.text ? [e.text] : [])]
  }
}

function Log({ run, names, clock }: { run: CutoverRun; names: ReadonlyMap<string, string>; clock: PlanClock }) {
  const { t } = useTranslation()
  const person = usePersonName()
  const words = useEntryWords(run.plan.steps, names)
  const [rows, setRows] = useKeptMost('cutover-log', LOG_ROWS)
  const newest = [...run.entries].reverse()
  return (
    <section aria-labelledby="cutover-log" className="flex min-w-0 flex-col gap-2" data-cutover-log={run.entries.length}>
      <h3 id="cutover-log" className="text-label-sm font-semibold">{t('specs.cutover.file.log')}</h3>
      {newest.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.cutover.file.noLog')}</p>}
      {newest.length > 0 && (
        <ol className={SPECS_LIST}>
          {newest.slice(0, rows).map((e) => (
            <li key={e.n} className="min-w-0 px-3 py-2 text-label-sm" data-cutover-entry={e.kind}>
              <p className="text-foreground/70">{clock.full(Date.parse(e.at))} · <span {...nameProps(person(e.by), 100)} /></p>
              {words(e).map((line, n) => <p key={n} className={`whitespace-pre-wrap wrap-anywhere ${n === 0 ? 'font-medium' : ''}`}>{line}</p>)}
            </li>
          ))}
        </ol>
      )}
      {newest.length > rows && <SecondaryButton className="self-start" onClick={() => setRows(newest.length)} data-cutover-log-more="">{t('specs.cutover.run.wholeLog', { count: newest.length, formatted: formatNumber(newest.length) })}</SecondaryButton>}
    </section>
  )
}

export function RunView({ org, project, client, planId, runId, seq, planHref, onEnded }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key'>; client: SpecsClient; planId: string; runId: string; seq: number; planHref: string; onEnded(): void }) {
  const { t } = useTranslation()
  const length = useLength()
  const person = usePersonName()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, planId, runId }), [org.orgId, project.id, planId, runId])
  const [run, setRun] = useState<CutoverRun | null>(null)
  const [problem, setProblem] = useState<CutoverProblem | null>(null)
  const [question, setQuestion] = useState<RunQuestion | null>(null)
  /** How far the server's clock is ahead of this one. */
  const skew = useRef(0)
  const [at, setAt] = useState(() => Date.now())
  const open = useRef(true)

  const put = useCallback((answer: CutoverRun) => {
    if (!open.current) return
    skew.current = Date.parse(answer.now) - Date.now()
    setAt(Date.now() + skew.current)
    // the log only grows, so the answer with fewer entries is the older one, whichever came last
    setRun((now) => (now && now.id === answer.id && now.entries.length > answer.entries.length ? now : answer))
    setProblem(null)
  }, [])
  const read = useCallback(async () => {
    try {
      put(await client.call('specs.cutover.run', { params }))
    } catch (error) {
      if (open.current) setProblem(cutoverProblem(error))
    }
  }, [client, params, put])
  useEffect(() => {
    open.current = true
    void read()
    return () => {
      open.current = false
    }
  }, [read, seq])
  const over = run?.endedAt != null
  usePeriodicRefresh(() => {
    if (!over) void read()
  }, RUN_REFRESH_MS)
  useEffect(() => {
    if (over) return
    const timer = setInterval(() => setAt(Date.now() + skew.current), TICK_MS)
    return () => clearInterval(timer)
  }, [over])

  const act = useCallback(
    async (body: CutoverActionBody) => {
      const answer = await client.call('specs.cutover.act', { params, body })
      put(answer)
      if (answer.endedAt !== null) onEnded()
    },
    [client, params, put, onEnded],
  )
  // only the answer to a question closes it: the one to a button pressed before can come while the next question is open
  const answered = async (body: CutoverActionBody) => {
    await act(body)
    if (open.current) setQuestion(null)
  }

  const state = useMemo(() => (run ? stateOf(run) : null), [run])
  const about = run && { startedAt: Date.parse(run.startedAt), rehearsal: run.kind === 'rehearsal', now: run.endedAt ? Date.parse(run.endedAt) : at }
  const forecast = run && state && about ? forecastOf(modelOf(run.plan), state, about) : null
  const clock = usePlanClock(run?.plan.timeZone ?? 'UTC', forecast && about ? [about.startedAt, about.now, forecast.end, forecast.planned.start, forecast.planned.end] : [0])
  const names = useStepNames(run?.plan.steps ?? [])
  const words = useEntryWords(run?.plan.steps ?? [], names)
  if (!run || !state || !forecast || !about) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.cutover.loading')} />

  const { steps } = run.plan
  const may = runNow(run, state)
  const real = run.kind === 'real'
  const back = state.phase === 'going_back' ? undoList(steps, state) : []
  const cards = steps.map((step, n) => ({ step, number: n + 1, now: stepNow(steps, state, step, run) }))
  const of = (place: StepNow['place']) => cards.filter((c) => c.now.place === place)
  // on the way back the steps are undone in the order of that list
  const inOrder = (list: typeof cards) => (back.length === 0 ? list : list.toSorted((a, b) => back.indexOf(a.step) - back.indexOf(b.step)))
  const ended = run.endedAt !== null
  const wentBack = state.phase === 'going_back' || state.outcome === 'went_back'
  const last = run.entries.at(-1)
  const common = { state, forecast, clock, at: about.now, names, act, onStale: () => void read(), onAsk: setQuestion }

  return (
    <div className="flex min-w-0 flex-col gap-4" data-cutover-run-view={run.kind} data-cutover-phase={state.phase}>
      <nav aria-label={t('specs.cutover.run.backLabel')}><ShellLink href={planHref} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.cutover.run.back')}</ShellLink></nav>
      <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`}>
        <div className="flex min-w-0 flex-col gap-1">
          <p className={`w-fit rounded px-1.5 py-0.5 text-label-sm font-semibold ${real ? 'bg-accent-solid text-on-accent' : 'border border-border'}`} data-cutover-run-kind={run.kind}>{t(real ? 'specs.cutover.run.real' : 'specs.cutover.run.rehearsal')}</p>
          <h2 className="text-label-lg font-semibold wrap-anywhere" {...nameProps(run.plan.name, 200)} />
          <p className="text-label-sm text-foreground/80 wrap-anywhere">{t('specs.cutover.file.startedBy', { time: clock.full(about.startedAt), name: person(run.startedBy) })}</p>
        </div>
        {ended ? (
          <p className="font-semibold" data-cutover-outcome={run.outcome}>
            {t('specs.cutover.file.ended', { time: clock.full(about.now), outcome: t(OUTCOME_KEYS[run.outcome!]) })}
            {run.outcome === 'done' && <> {t('specs.cutover.run.endedLine', { how: forecast.behind === 0 ? t('specs.cutover.file.onTime') : t(forecast.behind > 0 ? 'specs.cutover.file.behind' : 'specs.cutover.file.ahead', { length: length(forecast.behind) }) })}</>}
          </p>
        ) : state.phase === 'going_back' ? (
          <Boxed data-cutover-going-back={may.left}>{may.left === 0 ? t('specs.cutover.run.allUndone') : t('specs.cutover.run.goingBack', { count: may.left, formatted: formatNumber(may.left) })}</Boxed>
        ) : (
          <div>
            <p className="font-semibold" data-cutover-forecast={forecast.behind} data-cutover-spare={forecast.spare}>{t(forecastKey(forecast), { behind: length(forecast.behind), spare: length(forecast.spare) })}</p>
            <p className="text-label-sm text-foreground/80">{may.left === 0 ? t('specs.cutover.forecast.allOver') : `${t('specs.cutover.forecast.end', { time: clock.full(forecast.end) })} ${t('specs.cutover.forecast.left', { count: may.left, formatted: formatNumber(may.left), total: formatNumber(steps.length) })}`}</p>
          </div>
        )}
        {run.plan.contacts && (
          <details className="min-w-0 text-label-sm">
            <summary className="w-fit cursor-pointer font-medium">{t('specs.cutover.contacts')}</summary>
            <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{run.plan.contacts}</p>
          </details>
        )}
        {real && ended && (
          run.document
            ? <p className="flex min-w-0 items-center gap-1.5 text-label-sm" data-cutover-record=""><FileText aria-hidden="true" className="size-4 shrink-0" /><ShellLink href={designDocPath(org.slug, project.key, run.document.name)} className="min-w-0 text-accent wrap-anywhere hover:underline"><span {...nameProps(run.document.title, 200)} /></ShellLink></p>
            : <p className="text-label-sm text-foreground/80" data-cutover-record="none">{t('specs.cutover.run.noDocument')}</p>
        )}
        {(may.mayFinish || may.mayGoBack || may.mayNote || may.mayStop || (may.passed && !ended)) && (
          <div className="flex min-w-0 flex-wrap gap-2">
            {may.mayFinish && <PrimaryButton className="min-h-11 gap-2" onClick={() => setQuestion({ ask: 'finish' })} data-cutover-finish=""><Flag aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.press.finish')}</PrimaryButton>}
            {may.mayNote && <SecondaryButton className="min-h-11 gap-2" onClick={() => setQuestion({ ask: 'note', step: null })} data-cutover-note=""><StickyNote aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.press.note')}</SecondaryButton>}
            {(may.mayGoBack || may.passed) && !ended && <SecondaryButton className="min-h-11 gap-2" disabled={!may.mayGoBack} aria-disabled={!may.mayGoBack} aria-describedby={may.passed ? 'cutover-passed' : undefined} onClick={() => setQuestion({ ask: 'go_back', undo: undoList(steps, state).length })} data-cutover-go-back=""><Undo2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.press.goBack')}</SecondaryButton>}
            {may.mayStop && <SecondaryButton className="min-h-11" onClick={() => setQuestion({ ask: 'stop' })} data-cutover-stop="">{t('specs.cutover.press.stop')}</SecondaryButton>}
          </div>
        )}
        {may.passed && !ended && <p id="cutover-passed" className="text-label-sm text-foreground/80 wrap-anywhere" data-cutover-passed="">{t('specs.cutover.run.passed', { step: names.get(may.passed.id) })}</p>}
        {!run.enabled && <Boxed data-cutover-off="">{t('specs.cutover.off')}</Boxed>}
        {run.enabled && !ended && !run.mayRun && <p className="text-label-sm text-foreground/70" data-cutover-watching="">{t(run.mine.length > 0 ? 'specs.cutover.run.onlyMine' : 'specs.cutover.run.watching')}</p>}
      </div>
      {problem && !problem.silent && (
        <div role="alert" className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-destructive/60 px-3 py-2 text-label-sm" data-cutover-stale="">
          <p>{t('specs.cutover.run.notConnected', { time: clock.full(Date.parse(run.now)) })}</p>
          <SecondaryButton onClick={() => void read()}>{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      <p role="status" className="text-label-sm text-foreground/80 wrap-anywhere empty:hidden" data-cutover-last={last?.n ?? 0}>{last && !ended ? t('specs.cutover.run.last', { time: clock.full(Date.parse(last.at)), name: person(last.by), what: words(last)[0] }) : null}</p>

      <Group id="cutover-now" title={t(state.phase === 'going_back' ? 'specs.cutover.group.undo' : 'specs.cutover.group.now')} count={ended ? 0 : of('now').length}>{inOrder(of('now')).map((c) => <RunStep key={c.step.id} {...common} {...c} />)}</Group>
      <Group id="cutover-later" title={t(wentBack ? 'specs.cutover.group.nothingToUndo' : ended ? 'specs.cutover.group.notOver' : 'specs.cutover.group.later')} count={ended ? cards.length - of('over').length : of('later').length}>{(ended ? cards.filter((c) => c.now.place !== 'over') : of('later')).map((c) => <RunStep key={c.step.id} {...common} {...c} />)}</Group>
      <Group id="cutover-over" title={t(wentBack ? 'specs.cutover.group.undone' : 'specs.cutover.group.over')} count={of('over').length}>{of('over').map((c) => <RunStep key={c.step.id} {...common} {...c} />)}</Group>
      <Log run={run} names={names} clock={clock} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton className="gap-2" onClick={() => window.print()} data-cutover-print=""><Printer aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.print')}</SecondaryButton>
        <DocumentFileButton orgId={org.orgId} target={{ of: 'cutover', projectId: project.id, planId, runId }} />
      </div>
      <Sheet title={`${t(real ? 'specs.cutover.run.real' : 'specs.cutover.run.rehearsal')}: ${run.plan.name}`} plan={run.plan} schedule={forecast.planned} clock={clock} state={state} />
      {question && <QuestionDialog key={JSON.stringify(question)} question={question} steps={steps} real={real} act={answered} onClose={() => setQuestion(null)} onStale={() => void read()} />}
    </div>
  )
}
