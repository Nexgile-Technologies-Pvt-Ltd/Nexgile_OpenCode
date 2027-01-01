/**
 * The plan of a step that plans its own work (FLW-7), as it grows: each job with its workers, every version with its reason, and what every part has
 * cost. An operator stops one worker here, or says something to the planner. It is made from the events that the page has already.
 */
import { stateOfJob, type ToldVersion, type ToldWorker } from '@nexgile/agent-spec/plans'
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice, ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { amountIn, lengthIn, tagOf } from '../lengths.ts'
import { isOpen, jobState, type PartCost, partsOf, plansOf, type PlanStage, type ShownPlan, type ShownState } from '../plan.ts'
import type { Tone } from '../sentence.ts'
import type { Times } from '../times.ts'
import type { PlanOfStep, RunEventView } from '../types.ts'
import { shortened, type Words } from '../words.ts'
import { LongList } from './LongList.tsx'
import { Dot } from './StateMark.tsx'

export interface PlanViewProps {
  area: AreaOfMe
  /** The id of the person who reads the page. */
  me: string
  run: string
  /** The run can go on. */
  isGoing: boolean
  events: readonly RunEventView[]
  words: Words
  times: Times
  /** Asks for new events at once. */
  ask(): Promise<void>
  /** When the page heard last what holds, and the events are all there. */
  at: number | null
}

export function PlanView({ events, words, ...rest }: PlanViewProps) {
  const { t } = useTexts()
  const plans = useMemo(() => plansOf(events, words), [events, words])
  if (plans.length === 0) return <Notice>{t('plans.none')}</Notice>
  return (
    <div className="max-w-4xl space-y-8">
      {plans.map((plan) => (
        <OnePlan key={plan.key} plan={plan} words={words} {...rest} />
      ))}
    </div>
  )
}

type OnePlanProps = Omit<PlanViewProps, 'events'> & { plan: ShownPlan }

const STAGES: Record<PlanStage, PillTone> = { plans: 'info', waits: 'info', works: 'info', looks: 'info', whole: 'info', done: 'good', failed: 'bad', over: 'none' }

function OnePlan({ plan, area, words, times, ...rest }: OnePlanProps) {
  const { t } = useTexts()
  const id = useId()
  const { told, stage, limits, begun, atWork } = plan
  const canAct = rest.isGoing && isOpen(stage)
  const last = told.versions.at(-1)
  const values = { count: atWork, begun, most: limits?.max ?? '' }
  const says = stage === 'works' ? t(limits ? 'plans.stage.works.of' : 'plans.stage.works', values) : t(`plans.stage.${stage}`)
  // it goes on by itself, so whoever listens hears that there is another plan, and how it stands
  useHeard(() => [last && last.version > 1 ? t('plans.heard.changed', { version: last.version }) : '', says].join(' ').trim(), { when: `${last?.version ?? 0} ${stage}`, isAside: true })
  return (
    <section aria-labelledby={id} data-plan={plan.key}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <h2 id={id} className="text-title break-words">
          {visible(plan.title)}
          {plan.place && <span className="text-secondary"> · {t('runs.steps.place', { place: plan.place })}</span>}
        </h2>
        <Pill tone={STAGES[stage]}>{says}</Pill>
      </div>
      {limits && <Limits limits={limits} />}
      <div className="mt-4 rounded-xl border bg-paper">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-subtle px-4 py-3">
          <h3 className="text-label-lg font-semibold">{t('plans.title')}</h3>
          <span className="text-label text-secondary">{last ? madeWords(t, told.versions, times) : isOpen(stage) ? t('plans.stage.plans') : t('plans.noPlan')}</span>
        </div>
        {told.plan.jobs.length > 0 && (
          <LongList items={told.plan.jobs} keyOf={({ id: job }) => job} className="divide-y divide-subtle">
            {(job) => <Job job={job} plan={plan} area={area} words={words} times={times} canStop={canAct && maySee({ needs: 'runs.stop_worker' }, area.roles)} {...rest} />}
          </LongList>
        )}
        <Row tone={WHOLE[stage][1]} title={t('plans.whole')} pill={t(WHOLE[stage][0])} look={PILLS[WHOLE[stage][1]]} />
      </div>
      <Ended plan={plan} words={words} />
      {canAct && stage !== 'waits' && last && maySee({ needs: 'runs.tell_plan' }, area.roles) && <Tell plan={plan} area={area} {...rest} />}
      <History plan={plan} words={words} times={times} />
      <Costs plan={plan} />
    </section>
  )
}

type T = ReturnType<typeof useTexts>['t']

/** `made 09:12 · changed once` */
function madeWords(t: T, versions: readonly ToldVersion[], times: Times): string {
  const changed = versions.filter(({ version, enough }) => version > 1 && !enough).length
  return [t('plans.made', { at: times.time(versions[0]!.at) }), ...(changed > 0 ? [t('plans.changed', { count: changed })] : [])].join(' · ')
}

/** What the step has to bring, and what it may use up at most. */
function Limits({ limits: { goal, max, atOnce, rounds, money, tokens, timeoutMs } }: { limits: PlanOfStep }) {
  const { t, language } = useTexts()
  const number = new Intl.NumberFormat(tagOf(language))
  const amount = new Intl.NumberFormat(tagOf(language), { style: 'currency', currency: money.currency, currencyDisplay: 'code' }).format(money.amount as `${number}`)
  const chips = [
    t('plans.limit.workers', { count: max, atOnce }), t('plans.limit.money', { amount }), tokens !== undefined && t('plans.limit.tokens', { tokens: number.format(tokens) }),
    t('plans.limit.rounds', { count: rounds }), timeoutMs !== undefined && t('plans.limit.time', { time: lengthIn(language, timeoutMs) }),
  ].filter((chip) => chip !== false)
  return (
    <>
      <p className="mt-2 text-label break-words text-secondary">{visible(goal)}</p>
      <ul aria-label={t('plans.limits')} className="mt-2 flex flex-wrap gap-2">
        {chips.map((chip) => (
          <li key={chip} className="rounded-full border border-subtle bg-paper px-3 py-0.5 text-label">
            {chip}
          </li>
        ))}
      </ul>
    </>
  )
}

const TONES: Record<ShownState, Tone> = { waits: 'plain', works: 'waiting', done: 'good', partly: 'waiting', failed: 'bad', stopped: 'plain', out: 'plain', broken: 'plain', not_begun: 'plain' }
const PILLS: Record<Tone, PillTone> = { plain: 'none', good: 'good', waiting: 'info', bad: 'bad' }
const stateWord = (t: T, state: ShownState): string => (state === 'broken' ? t('runs.steps.state.canceled') : state === 'not_begun' ? t('plans.notBegun') : t(`runs.job.${state}`))
/** The last line of the plan: everything is put together. */
const WHOLE: Record<PlanStage, readonly [TextKey, Tone]> = {
  plans: ['runs.job.waits', 'plain'], waits: ['runs.job.waits', 'plain'], works: ['runs.job.waits', 'plain'], looks: ['runs.job.waits', 'plain'], whole: ['runs.job.works', 'waiting'],
  done: ['runs.job.done', 'good'], failed: ['runs.job.failed', 'bad'], over: ['plans.notBegun', 'plain'],
}

function Row({ tone, title, pill, look }: { tone: Tone; title: string; pill: string; look: PillTone }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-t border-subtle px-4 py-2 text-label-lg first:border-t-0">
      <Dot tone={tone} />
      <span className="min-w-0 flex-1 basis-32 break-words">{title}</span>
      <Pill tone={look}>{pill}</Pill>
    </div>
  )
}

type JobProps = Omit<OnePlanProps, 'at'> & { at: number | null; job: ShownPlan['told']['plan']['jobs'][number]; canStop: boolean }

/** One job. Its workers stand in it, for whoever opens it. */
function Job({ job, plan, canStop, ...rest }: JobProps) {
  const { t } = useTexts()
  const [isShown, setShown] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const isThere = isShown || isSearched
  const state = jobState(job, plan.stage)
  const pill = [stateWord(t, state), ...(job.workers > 0 ? [t('plans.workers', { count: job.workers })] : [])].join(' · ')
  const { now, before } = isThere ? partsOf(job, plan.told) : { now: [], before: [] }
  // a job without shares that has not begun: its own line says it already
  const told = now.filter(({ part, by, problem }) => part !== '' || by !== null || problem !== null)
  const titleOf = (id: string): string => plan.told.plan.jobs.find((one) => one.id === id)?.title ?? id
  return (
    <li>
      <details open={isShown} onToggle={(event) => setShown(event.currentTarget.open)} data-job={job.id} data-state={stateOfJob(job)}>
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-label-lg hover:bg-fill-hover">
          <Dot tone={TONES[state]} />
          <span className="min-w-0 flex-1 basis-32 break-words">{visible(job.title)}</span>
          <Pill tone={PILLS[TONES[state]]}>{pill}</Pill>
        </summary>
        {isThere && (
          <div className="space-y-3 border-t border-subtle bg-sunken px-4 py-3 text-label sm:pl-9">
            {job.what && <p className="break-words whitespace-pre-wrap">{visible(shortened(job.what, 1000))}</p>}
            {job.needs.length > 0 && <p className="break-words text-secondary">{t('plans.needs', { jobs: rest.words.list(job.needs.map((id) => rest.words.quoted(titleOf(id)))) })}</p>}
            <p className="break-words text-secondary">{job.tools.length > 0 ? t('plans.tools', { tools: rest.words.list(job.tools.map((name) => rest.words.toolOfModel(name))) }) : t('plans.tools.none')}</p>
            {told.length > 0 && (
              <LongList items={told} keyOf={({ part, worker }) => `${worker ?? ''} ${part}`} className="space-y-2">
                {({ part, state: has, by, problem }) =>
                  by ? (
                    <Worker worker={by} plan={plan} canStop={canStop} {...rest} />
                  ) : (
                    <li className="flex flex-wrap items-baseline gap-x-2 rounded-lg border border-subtle bg-paper px-3 py-2">
                      {part && <span className="font-medium break-words">{visible(part)}</span>}
                      <span className="text-secondary">{isOpen(plan.stage) && has === 'waits' && !job.isOut ? t('runs.job.waits') : t('plans.notBegun')}</span>
                      {problem && <span className="basis-full break-words text-secondary">{visible(problem.message)}</span>}
                    </li>
                  )
                }
              </LongList>
            )}
            {before.length > 0 && (
              <>
                <h4 className="font-semibold">{t('plans.before')}</h4>
                <LongList items={before} keyOf={({ number }) => number} className="space-y-2">
                  {(worker) => <Worker worker={worker} plan={plan} canStop={canStop} {...rest} />}
                </LongList>
              </>
            )}
          </div>
        )}
      </details>
    </li>
  )
}

const WORKER_TONES: Record<ToldWorker['state'], Tone> = { works: 'waiting', done: 'good', failed: 'bad', stopped: 'plain' }

function Worker({ worker, plan, canStop, area, run, words, times, ask, at }: Omit<JobProps, 'job'> & { worker: ToldWorker }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { number, step, part, isStopped, startedAt, endedAt, result, missing, problem } = worker
  const name = t('runs.worker', { number })
  const isBroken = worker.state === 'works' && !isOpen(plan.stage)
  const cost = plan.cost.of.get(number)
  const took = endedAt === null ? null : lengthIn(language, Date.parse(endedAt) - Date.parse(startedAt))
  const line = [
    isBroken ? t('runs.steps.state.canceled') : worker.state !== 'works' ? t(`runs.job.${worker.state}`) : isStopped ? t('plans.worker.stops') : plan.waiting.has(number) ? t('plans.worker.waits') : t('runs.job.works'),
    took === null ? t('plans.worker.since', { at: times.time(startedAt) }) : t('plans.worker.took', { time: took }), ...(cost ? [costWords(t, language, cost)] : []),
  ]
  // for a worker that a person has stopped, the words of the program say nothing more
  const said = problem && [words.problem(problem), problem.code === 'not_wanted' ? '' : visible(problem.message)].filter(Boolean).join(' ')
  return (
    <li data-worker={number} className="rounded-lg border border-subtle bg-paper px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Dot tone={isBroken ? 'plain' : WORKER_TONES[worker.state]} />
        <span className="min-w-0 flex-1 basis-32 break-words">
          <span className="font-medium">{name}</span>
          {part && <span> · {visible(part)}</span>}
          <span className="block text-secondary">{line.join(' · ')}</span>
        </span>
        {canStop && worker.state === 'works' && !isStopped && (
          <ReasonDialog
            label={t('plans.stop')}
            named={t('plans.stop.of', { worker: name })}
            title={t('plans.stop.title', { worker: name })}
            confirm={t('plans.stop')}
            confirmLook="danger"
            reasonLabel={null}
            send={() => client('runs.stop_worker', { params: { area: area.id, run }, body: { step } })}
            failed={({ error, isHeard }) =>
              error?.reason === 'over' ? <Notice kind="bad">{t('plans.stop.over')}</Notice> : error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'plans.unsure')}</Notice>
            }
            refresh={() => void ask()}
            at={at}
            hasArrived={() => isStopped}
            said={() => t('plans.stopped', { worker: name })}
            onDone={() => void ask()}
            goesAway={() => document.querySelector<HTMLElement>(`[data-worker="${number}"]`)?.closest('details')?.querySelector('summary') ?? null}
          >
            <p className="text-label">{t('plans.stop.more')}</p>
          </ReasonDialog>
        )}
      </div>
      {said && <p className="mt-1 break-words">{said}</p>}
      {result && <p className="mt-1 break-words whitespace-pre-wrap">{visible(shortened(result, 1200))}</p>}
      {missing.length > 0 && <Missing lines={missing} />}
    </li>
  )
}

function Missing({ lines }: { lines: readonly string[] }) {
  const { t } = useTexts()
  return (
    <div className="mt-1">
      <p className="font-medium">{t('runs.fact.missing')}</p>
      <LongList items={lines.map((text, index) => ({ text, index }))} keyOf={({ index }) => index} className="list-disc ps-5">
        {({ text }) => <li className="break-words">{visible(text)}</li>}
      </LongList>
    </div>
  )
}

/** Why nobody works on it any more, and what is missing. */
function Ended({ plan: { told: { ended }, stage, problem }, words }: { plan: ShownPlan; words: Words }) {
  const { t } = useTexts()
  if (problem)
    return (
      <div className="mt-4">
        <Notice kind="bad" title={words.problem(problem)}>
          <p className="break-words whitespace-pre-line">{visible(problem.message)}</p>
          {ended && ended.missing.length > 0 && <Missing lines={ended.missing} />}
        </Notice>
      </div>
    )
  if (!ended) return null
  return (
    <div className="mt-4">
      <Notice kind={ended.complete ? (stage === 'done' ? 'good' : 'info') : 'info'} title={t(`runs.scored.plan.${ended.stopped}`)}>
        {ended.complete ? <p>{t('plans.complete')}</p> : ended.missing.length > 0 ? <Missing lines={ended.missing} /> : <p>{t('plans.incomplete')}</p>}
      </Notice>
    </div>
  )
}

const LONGEST = 2000

/** A person says something to the planner. The field keeps the text until it is there. */
function Tell({ plan, area, me, run, ask, at }: Omit<OnePlanProps, 'words' | 'times'>) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const [written, setWritten] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [state, setState] = useState<{ before: number; failure: Lost | ApiError | null } | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const nameOf = useRef(namesOfRequests())
  const failure = state?.failure ?? null
  const done = (): void => {
    setState(null)
    setWritten('')
    nameOf.current = namesOfRequests()
    voice.say(t('plans.told'))
  }
  // the answer got lost, and the record says that the words came
  const hasArrived = state !== null && failure instanceof Lost && plan.told.words.slice(state.before).some(({ person }) => person === me)
  useEffect(() => {
    if (hasArrived) done()
  }, [hasArrived])
  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const words = written.trim()
    setMissing(words === '')
    if (words === '') return field.current?.focus()
    if (state && !failure) return
    // how many there were before the first try: one of this person after them is this one, whatever a check has made of its words
    const before = state?.before ?? plan.told.words.length
    setState({ before, failure: null })
    try {
      const body = { step: plan.key, words }
      await client('runs.tell_plan', { params: { area: area.id, run }, body }, { idempotencyKey: nameOf.current(body) })
      done()
    } catch (error) {
      setState({ before, failure: failureOf(error) })
    }
    void ask()
  }
  const no = failure instanceof ApiError ? REFUSALS[failure.reason ?? ''] : undefined
  return (
    <form onSubmit={(event) => void send(event)} className="mt-4 text-label">
      <label htmlFor={id} className="block font-semibold">
        {t('plans.tell')}
      </label>
      <p id={`${id}-hint`} className="mb-2 text-secondary">
        {t('plans.tell.more')}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <textarea
          ref={field}
          id={id}
          rows={2}
          maxLength={LONGEST}
          value={written}
          aria-describedby={isMissing ? `${id}-missing ${id}-hint` : `${id}-hint`}
          aria-invalid={isMissing}
          onChange={(event) => setWritten(event.target.value)}
          className={`${FIELD} flex-1 basis-72`}
        />
        <Button type="submit" disabled={state !== null && failure === null}>
          {t('plans.tell.send')}
        </Button>
      </div>
      {isMissing && (
        <p id={`${id}-missing`} role="alert" className="mt-1 font-medium text-destructive">
          {t('plans.tell.missing')}
        </p>
      )}
      <div role="alert" className="mt-2 empty:hidden">
        {failure instanceof Lost && <NoAnswer text="plans.unsure" at={at} lost={failure} />}
        {no && (
          <Notice kind="bad">
            <p>{t(no)}</p>
            {failure instanceof ApiError && failure.say !== null && <p className="mt-2 break-words whitespace-pre-line">{visible(failure.say)}</p>}
          </Notice>
        )}
      </div>
      {failure instanceof ApiError && !no && <ErrorNotice error={failure} />}
    </form>
  )
}

const REFUSALS: Readonly<Record<string, TextKey>> = { over: 'plans.tell.over', content_refused: 'runs.problem.content', too_long: 'plans.tell.tooLong', bad_character: 'plans.tell.badCharacter' }

/** Every version of the plan with its reason, and between them what people have said. */
function History({ plan: { told, cost }, words, times }: Pick<OnePlanProps, 'plan' | 'words' | 'times'>) {
  const { t } = useTexts()
  const id = useId()
  const lines = [
    ...told.versions.map((one) => ({ at: one.at, key: `version ${one.version}`, title: t(one.enough ? 'plans.version.enough' : one.version === 1 ? 'plans.version.first' : 'plans.version', { version: one.version }), text: one.why, missing: one.missing })),
    ...told.words.map((one, index) => ({ at: one.at, key: `words ${index}`, title: t('plans.said', { who: words.person(one.person) }), text: one.words, missing: [] })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  if (lines.length === 0) return null
  return (
    <section aria-labelledby={id} className="mt-6" data-planner-calls={cost.planner.calls}>
      <h3 id={id} className="mb-2 text-label-lg font-semibold">
        {t('plans.history')}
      </h3>
      <LongList items={lines} keyOf={({ key }) => key} className="space-y-3 border-s-2 border-subtle ps-4 text-label">
        {({ at, title, text, missing }) => (
          <li>
            <p>
              <span className="font-medium">{title}</span> <span className="text-secondary tabular-nums">{times.time(at)}</span>
            </p>
            {text && <p className="break-words whitespace-pre-wrap">{visible(text)}</p>}
            {missing.length > 0 && <Missing lines={missing} />}
          </li>
        )}
      </LongList>
    </section>
  )
}

const costWords = (t: T, language: 'en' | 'de', { usd, calls, unpriced }: PartCost): string =>
  calls === unpriced ? t('plans.cost.unpriced', { count: unpriced }) : [amountIn(language, usd), ...(unpriced > 0 ? [t('plans.cost.unpriced', { count: unpriced })] : [])].join(' + ')

function Costs({ plan: { cost } }: { plan: ShownPlan }) {
  const { t, language } = useTexts()
  if (cost.all.calls === 0) return null
  const rows = ([['plans.cost.planner', cost.planner], ['plans.cost.workers', cost.workers], ['plans.cost.whole', cost.whole], ['plans.cost.all', cost.all]] as const).filter(([, { calls }]) => calls > 0)
  return (
    <div className="mt-6 max-w-xl overflow-x-auto rounded-lg border bg-paper" tabIndex={0} role="region" aria-label={t('plans.cost')}>
      <table className="w-full text-left text-label">
        <caption className="border-b border-subtle px-3 py-2 text-left text-label-lg font-semibold">{t('plans.cost')}</caption>
        <thead className="text-secondary">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{t('plans.cost.for')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('runs.steps.models')}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">{t('plans.cost.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, part]) => (
            <tr key={name} className="border-t border-subtle last:font-semibold">
              <th scope="row" className="px-3 py-2 font-[inherit]">{t(name)}</th>
              <td className="px-3 py-2 text-right tabular-nums">{part.calls}</td>
              <td className="px-3 py-2 text-right tabular-nums">{costWords(t, language, part)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
