/**
 * The workbench on which an agent works (TOL-4), as it is now: its shell with the last commands, how much of its limits it has used, what it may reach, and
 * what goes out of it. Whoever may takes it over here, runs commands of their own and gives it back. Below stands everything that was done on it.
 */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { type Answer, ApiError } from '../../api/client.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { plainWord, type TextKey, type TextValues, withLateTexts } from '../../i18n/index.ts'
import type { InboxPlace } from '../../inbox/pages/parts.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed as NotRead } from '../../ui/Page.tsx'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { amountIn, clockOf, lengthIn } from '../lengths.ts'
import type { Times } from '../times.ts'
import { type Acts, memoryWords, packagesWords, withNewest, type Workbench } from '../workbench.ts'
import type { AsksOnBenchProps } from './AsksOnBench.tsx'
import { DoneOnIt } from './DoneOnIt.tsx'
import { Repositories } from './Repositories.tsx'
import { Shell } from './Shell.tsx'
import { WorkFolder } from './WorkFolder.tsx'

export interface WorkbenchViewProps {
  area: InboxPlace['area']
  /** Whoever reads the page. */
  me: InboxPlace['me']
  run: string
  /** Shown on the page of this approval, which needs no way to itself. */
  question?: string
  /** The run can go on. */
  isGoing: boolean
  times: Times
  /** Stops the run. */
  stop: ReactNode
  /** A stop holds it now. */
  isHeld: boolean
  /** Asks for the new events of the run at once. */
  ask(): Promise<void>
}

/** Only when its agent waits for a person, and that person can say yes or no right here. */
const ASKS = { path: 'runs/workbench/asks', load: async () => (await withLateTexts(import('./AsksOnBench.tsx'), 'content.kind', 'files', 'inbox.agent', 'inbox.ask', 'inbox.change', 'inbox.decide', 'inbox.done', 'inbox.field', 'inbox.files', 'inbox.hand', 'inbox.limit', 'inbox.lost', 'inbox.no', 'inbox.problem', 'inbox.values', 'inbox.when', 'workbenches')).AsksOnBench }

/** As often as it does something, about once a second. */
const WATCHED_MS = 1000
const QUIET_MS = 5000

export function WorkbenchView({ area, run, isGoing, stop, ...rest }: WorkbenchViewProps) {
  const { t } = useTexts()
  const isAtWork = (last: Answer<'runs.workbenches'> | undefined): boolean => last === undefined || last.workbenches.some(({ state }) => state !== 'over')
  const known = useAnswer('runs.workbenches', { params: { area: area.id, run } }, { every: (last) => (isGoing && isAtWork(last) ? WATCHED_MS : isGoing ? QUIET_MS : 5 * 60_000) })
  // it is over a moment before the run is, and the last word comes with that
  useEffect(() => {
    if (!isGoing) void known.refresh()
  }, [isGoing])
  if (known.error && !known.data) return <NotRead error={known.error} />
  if (!known.data) return <p className="text-label text-secondary">{t('workbenches.loads')}</p>
  const { workbenches } = known.data
  // it stands beside what is at work now
  const live = workbenches.findLast(({ state }) => state !== 'over')
  const apart = !live && stop && <div className="mt-4">{stop}</div>
  if (workbenches.length === 0) return <><Notice>{t(isGoing ? 'workbenches.none' : 'workbenches.none.over')}</Notice>{apart}</>
  return (
    <div className="space-y-10">
      {workbenches.map((workbench) => (
        <OneWorkbench key={workbench.step} workbench={workbench} area={area} run={run} isGoing={isGoing} at={known.at} refresh={known.refresh} stop={workbench === live && stop} {...rest} />
      ))}
      {apart}
    </div>
  )
}

const STATES: Record<Workbench['state'] | 'held', readonly [TextKey, PillTone]> = {
  held: ['workbenches.state.held', 'none'],
  works: ['workbenches.state.works', 'info'], asks: ['workbenches.state.asks', 'info'], taken: ['workbenches.state.taken', 'info'], waits: ['workbenches.state.waits', 'none'], over: ['workbenches.state.over', 'none'],
}

type OneProps = WorkbenchViewProps & { workbench: Workbench; at: number | null; refresh(): Promise<void> }

function OneWorkbench({ workbench, area, me, run, question, isGoing, isHeld, times, stop, ask, at, refresh }: OneProps) {
  const { t, language } = useTexts()
  const id = useId()
  const now = useNow(1000)
  const { step, title, image, takenBy, running, place, approval, mayTake } = workbench
  const state = isHeld && workbench.state !== 'over' ? 'held' : workbench.state
  const done = useActs(area.id, run, workbench, at)
  const isMine = state === 'taken' && takenBy?.id === me.id
  // the clock goes on between two answers
  const clock = clockOf(workbench.activeMs + (state === 'works' && at !== null ? Math.max(0, now - at) : 0))
  const [says, tone] = Object.hasOwn(STATES, state) ? STATES[state] : [null, 'none' as const]
  // a newer Runtime may have a state that this page does not know: its own word stands there
  const inState = (values: TextValues): string => (says === null ? plainWord(state) : t(says, values))
  /** This person has just given it back, and nobody is asked for anything since then. */
  const wasMine = useRef(false)
  if (state !== 'works' && state !== 'waits') wasMine.current = isMine
  const isGiven = wasMine.current && !isMine
  const stands = inState({ who: visible(takenBy?.name ?? t('inbox.somebody')) })
  // also when the answer to their press got lost
  useHeard(() => (isMine ? t('workbenches.taken') : isGiven ? t('workbenches.given') : stands), { when: isMine ? 'mine' : isGiven ? 'given' : `${state} ${approval ?? ''}` })
  const memory = memoryWords({ language }, workbench.memory ?? 0, workbench.memoryMb)
  const disk = memoryWords({ language }, workbench.bytes, workbench.diskMb)
  const cost = amountIn(language, workbench.costUsd)
  const again = async (): Promise<void> => {
    void ask()
    await refresh()
  }
  const asked = approval !== null && approval !== question && state === 'asks' ? { id: approval, isAction: workbench.asksFor === 'action' } : null
  /** The question that this person has answered, until they know what became of the answer. */
  const [kept, setKept] = useState<string | null>(null)
  const action = asked?.isAction ? asked.id : kept
  return (
    <section aria-labelledby={id} data-workbench={step}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={id} className="mr-auto min-w-0 text-title break-words">{visible(title)}</h2>
        <Pill tone={tone}>{stands}</Pill>
        {isGoing && state !== 'over' && <Ways workbench={workbench} area={area.id} run={run} isMine={isMine} isHeld={isHeld} stop={stop} at={at} refresh={again} />}
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 rounded-xl border bg-paper p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="mr-auto text-label-lg font-semibold">{t('workbenches.title')}</h3>
            <Pill tone="good">{t('workbenches.kernel')}</Pill>
            <Pill>{t(`workbenches.image.${image}`)}</Pill>
          </div>
          <Shell title={title} acts={done.known?.acts ?? []} running={running} isOpen={state === 'works' || isMine} place={place} />
          {isMine && <OwnCommand step={step} area={area.id} run={run} isBusy={running.some(({ by }) => by?.id === me.id)} at={at} refresh={again} />}
          <ul aria-label={t('workbenches.limits')} className="mt-3 flex flex-wrap gap-2 text-label tabular-nums">
            {[
              t('workbenches.limit.commands', { count: workbench.commands, most: workbench.mostCommands }), t('workbenches.limit.time', { clock, most: lengthIn(language, workbench.mostMs) }),
              workbench.mostUsd === null ? t('workbenches.limit.cost.none', { cost }) : t('workbenches.limit.cost', { cost, most: amountIn(language, workbench.mostUsd) }),
              workbench.memory === null ? t('workbenches.limit.memory.none', memory) : t('workbenches.limit.memory', memory), t('workbenches.limit.disk', disk),
            ].map((chip) => <li key={chip} className="max-w-full rounded-full bg-sunken px-3 py-0.5 break-words">{chip}</li>)}
          </ul>
          <Reaches workbench={workbench} />
          {state === 'waits' && isGoing && <p className="mt-3 text-label text-secondary">{t('workbenches.waits.more')}</p>}
        </div>
        <div className="min-w-0 space-y-4">
          {workbench.repositories.length > 0 && <Repositories repositories={workbench.repositories} isGoing={isGoing && state !== 'over'} />}
          {action !== null && <OpenPage<AsksOnBenchProps> key={action} page={ASKS} area={area} me={me} approval={action} repositories={workbench.repositories} times={times} refresh={again} hold={(isHeld) => setKept(isHeld ? action : null)} />}
          {asked !== null && !asked.isAction && (
            <Notice title={t('workbenches.asks')}>
              <p>{t('workbenches.asks.more')}</p>
              <p className="mt-2"><Link to={areaPath(area.id, 'inbox', asked.id)} className="font-medium underline underline-offset-2">{t(workbench.mayDecide ? 'workbenches.asks.decide' : 'workbenches.asks.look')}</Link></p>
            </Notice>
          )}
          <WorkFolder of={id} area={area.id} run={run} workbench={workbench} times={times} />
        </div>
      </div>
      <DoneOnIt of={id} area={area.id} run={run} files={workbench.files} times={times} {...done} />
    </section>
  )
}

/** What its commands get to outside, in one paragraph. */
function Reaches({ workbench: { sites, packages, allowed, refused, repositories } }: { workbench: Workbench }) {
  const texts = useTexts()
  const { t } = texts
  const hasGit = repositories.length > 0
  return (
    <p className="mt-3 flex gap-2 text-label">
      <Icon name="globe" className="mt-0.5" />
      <span className="min-w-0 break-words" data-reaches>
        {sites.length === 0 ? t(hasGit ? 'workbenches.reaches.onlyGit' : 'workbenches.reaches.nothing') : <>{t('workbenches.reaches')} <strong className="font-semibold">{sites.map(visible).join(', ')}</strong>{hasGit && ` ${t('workbenches.reaches.andGit')}`}.</>}
        {hasGit && ` ${t('workbenches.reaches.writes')}`}
        {packages.length > 0 && ` ${t(packages.some(({ names }) => names.includes('*')) ? 'workbenches.packages.may' : 'workbenches.packages', { packages: packagesWords(texts, packages) })}`}
        {allowed.length > 0 && ` ${t('workbenches.allowed', { packages: allowed.map(({ name, from }) => `${visible(name)} (${from})`).join(', ') })}`}
        {refused > 0 && ` ${t('workbenches.refused.count', { count: refused })}`}
      </span>
    </p>
  )
}

/** So many of the newest are asked for after each act, and so many of the earlier ones when somebody wants to see them. */
const [NEWEST, EARLIER] = [20, 100]

export interface Done {
  known: Acts | null
  failure: ApiError | Lost | null
  /** The page of earlier ones is on its way. */
  isAsked: boolean
  earlier(): void
}

/** What was done on it, the newest first. It asks for the new ones as soon as the workbench says that there are some. */
function useActs(area: string, run: string, { step, acts, commands, state, running, refused, approval }: Workbench, at: number | null): Done {
  const { client } = useConsole()
  const [known, setKnown] = useState<Acts | null>(null)
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  const [isAsked, setAsked] = useState(false)
  const get = (query: { before?: number; limit: number }) => client('runs.workbench_acts', { params: { area, run }, query: { step, ...query } })
  useEffect(() => {
    let isPast = false
    get({ limit: known === null ? EARLIER : NEWEST }).then(
      (page) => {
        if (isPast) return
        setKnown((before) => withNewest(before, page))
        setFailure(null)
      },
      (error: unknown) => void (isPast || setFailure(failureOf(error))),
    )
    return () => void (isPast = true)
    // after a failure, with the next answer about the workbench
  }, [area, run, step, acts, commands, state, running.length, refused, approval, failure === null ? 0 : at])
  const earlier = async (): Promise<void> => {
    const last = known?.acts.at(-1)?.number
    if (last === undefined || isAsked) return
    setAsked(true)
    try {
      const page = await get({ before: last, limit: EARLIER })
      setKnown((now) => (now === null || now.acts.at(-1)?.number !== last ? now : { acts: [...now.acts, ...page.acts], hasMore: page.hasMore }))
      setFailure(null)
    } catch (error) {
      setFailure(failureOf(error))
    }
    setAsked(false)
  }
  return { known, failure, isAsked, earlier: () => void earlier() }
}

const REFUSALS: Readonly<Record<string, TextKey>> = {
  taken: 'workbenches.no.taken', over: 'workbenches.no.over', stopped: 'workbenches.no.stopped', away: 'workbenches.no.away', not_asked: 'workbenches.no.notAsked', not_taken: 'workbenches.no.notTaken', busy: 'workbenches.no.busy',
  nothing_runs: 'workbenches.no.nothingRuns', refused: 'workbenches.no.refused', no_workbench: 'workbenches.no.over', no_run: 'workbenches.no.over', no_folder: 'workbenches.no.noFolder',
}

/** What went wrong with a press, in words. `at`: when the page heard last what holds. */
function Failed({ failure, at, unsure = 'plans.unsure' }: { failure: ApiError | Lost | null; at: number | null; unsure?: TextKey }) {
  const { t } = useTexts()
  const no = failure instanceof ApiError ? REFUSALS[failure.reason ?? ''] : undefined
  return (
    <>
      <div role="alert" className="mt-2 empty:hidden">
        {failure instanceof Lost && <NoAnswer text={unsure} at={at} lost={failure} />}
        {no && <Notice kind="bad">{t(no)}</Notice>}
      </div>
      {failure instanceof ApiError && !no && <ErrorNotice error={failure} />}
    </>
  )
}

/** To take it over, to give it back and to stop. */
function Ways({ workbench: { step, state, mayTake }, area, run, isMine, isHeld, stop, at, refresh }: { workbench: Workbench; area: string; run: string; isMine: boolean; isHeld: boolean; stop: ReactNode; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  const [isBusy, setBusy] = useState(false)
  // it was done after all, or by now it is another press
  useEffect(() => setFailure(null), [isMine])
  const send = async (id: 'runs.take_workbench' | 'runs.give_workbench_back'): Promise<void> => {
    if (isBusy) return
    setBusy(true)
    setFailure(null)
    try {
      await client(id, { params: { area, run }, body: { step } })
    } catch (error) {
      setFailure(failureOf(error))
    }
    await refresh()
    setBusy(false)
  }
  return (
    <>
      {mayTake && !isHeld && !isMine && state !== 'taken' && <Button disabled={isBusy} onClick={() => void send('runs.take_workbench')}>{t('workbenches.take')}</Button>}
      {isMine && <Button look="main" disabled={isBusy} onClick={() => void send('runs.give_workbench_back')}>{t('workbenches.giveBack')}</Button>}
      {stop}
      <div className="basis-full empty:hidden">
        {isMine && <p className="text-label text-secondary">{t('workbenches.mine')}</p>}
        {failure && <Failed failure={failure} at={at} />}
      </div>
    </>
  )
}

/** The next command of whoever has taken it over. One runs at a time. */
function OwnCommand({ step, area, run, isBusy, at, refresh }: { step: string; area: string; run: string; /** Their last one is still at work. */ isBusy: boolean; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const [command, setCommand] = useState('')
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  const [isSent, setSent] = useState(false)
  const nameOf = useRef(namesOfRequests())
  const send = async (act: { do: 'run'; command: string } | { do: 'stop' }): Promise<void> => {
    if (isSent) return
    setSent(true)
    setFailure(null)
    const body = { step, act }
    try {
      await client('runs.use_workbench', { params: { area, run }, body }, { idempotencyKey: nameOf.current(body), timeoutMs: 60_000 })
      nameOf.current = namesOfRequests()
      if (act.do === 'run') setCommand('')
      voice.say(t(act.do === 'run' ? 'workbenches.command.sent' : 'workbenches.command.stopped'))
    } catch (error) {
      const failed = failureOf(error)
      // the same command after no answer is the same request, and every other one is a new one
      if (failed instanceof ApiError) nameOf.current = namesOfRequests()
      setFailure(failed)
    }
    await refresh()
    setSent(false)
  }
  const run_ = (event: FormEvent): void => {
    event.preventDefault()
    if (command.trim() !== '' && !isBusy) void send({ do: 'run', command })
  }
  return (
    <form onSubmit={run_} className="mt-3 text-label" data-own-command>
      <label htmlFor={id} className="block font-semibold">{t('workbenches.command')}</label>
      <p id={`${id}-more`} className="mb-2 text-secondary">{t(isBusy ? 'workbenches.command.busy' : 'workbenches.command.more')}</p>
      <div className="flex flex-wrap gap-2">
        <input id={id} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={20_000} value={command} aria-describedby={`${id}-more`} onChange={(event) => setCommand(event.target.value)} className={`${FIELD} flex-1 basis-60 font-mono text-mono-ui`} />
        <Button type="submit" look="main" aria-disabled={isSent || isBusy || command.trim() === ''}>{t('workbenches.command.run')}</Button>
        {isBusy && <Button aria-disabled={isSent} onClick={() => void send({ do: 'stop' })}>{t('workbenches.command.stop')}</Button>}
      </div>
      <Failed failure={failure} at={at} unsure="workbenches.command.unsure" />
    </form>
  )
}
