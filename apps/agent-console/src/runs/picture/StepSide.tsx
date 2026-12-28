/** Beside the picture of a run: everything about the step that is chosen, in the round that is chosen. */
import { isLoop, type PictureStep, type RunOnPicture, type ChosenRounds } from '@nexgile/agent-picture'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type ReactNode, useId, useMemo } from 'react'
import { areaPath } from '../../state/address.ts'
import type { Known } from '../../state/answers.ts'
import { useAnswer, useConnection, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { sizeOf } from '../../ui/FormField.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { lengthIn } from '../lengths.ts'
import { StoryView } from '../pages/StoryView.tsx'
import { moneyIn } from '../pages/StepsView.tsx'
import type { RunIndex } from '../run-index.ts'
import { storyOf } from '../story.ts'
import type { Times } from '../times.ts'
import type { RunEventView, ValueState } from '../types.ts'
import { shortened, type Words } from '../words.ts'
import { stepInWorkflow, type RunSoFar, type RunTime, triesOf } from './run-times.ts'
import { kindWord, nameOf, roundWords, stateWord, whyWords } from './words.ts'

/** So many values stand on the page. The page with every event has all of them. */
const MOST_VALUES = 60

export interface StepSideProps {
  area: string
  run: string
  step: PictureStep
  on: RunOnPicture<RunTime>
  soFar: RunSoFar
  /** Those until the moment that is shown. */
  events: readonly RunEventView[]
  chosen: ChosenRounds
  onRounds(chosen: ChosenRounds): void
  inner: ReadonlyMap<string, string>
  /** What stands below that which went into a step that has asked a business system to do something: this is the receipt of it. */
  below?: ((action: string, wasDone: boolean) => ReactNode) | undefined
  words: Words
  times: Times
}

export function StepSide({ area, run, step, on, soFar, events, chosen, onRounds, inner, below, words, times }: StepSideProps) {
  const { t, language } = useTexts()
  const heading = useId()
  const standing = on.standing(step, chosen)
  const { state, times: all, earlier } = standing
  const one = all.length === 1 ? all[0]! : null
  const loops = [...on.loopsOf(step), ...(isLoop(step) ? [step] : [])]
  // nobody has the rounds of a loop here that was taken over: they stand in the run that did it
  const taken = state === 'taken' && !one ? on.loopsOf(step).find((loop) => on.standing(loop, chosen).times.some(({ isTaken }) => isTaken)) : undefined
  const about = [
    kindWord(t, step), stateWord(t, state), standing.tookMs === null ? null : t(all.length > 1 ? 'picture.tookAll' : one?.endedAt === null ? 'picture.tookSoFar' : 'picture.took', { time: lengthIn(language, standing.tookMs) }),
    one && !one.isTaken && t('picture.began', { at: times.time(new Date(one.startedAt).toISOString()) }),
  ].filter((text) => text !== null)
  return (
    <section aria-labelledby={heading} className="min-w-0 rounded-lg border bg-paper p-4" data-step-side={step.id}>
      <h2 id={heading} className="text-lg font-semibold break-words">
        <bdi>{visible(nameOf(t, step))}</bdi>
      </h2>
      <p className="text-label text-secondary">{about.join(' · ')}</p>
      {loops.map((loop) => (
        <RoundChooser key={loop.key} loop={loop} on={on} chosen={chosen} onRounds={onRounds} />
      ))}
      {one ? (
        <OneTime area={area} run={run} one={one} holdsOthers={step.lanes.length > 0} innerRun={inner.get(one.key)} events={events} index={soFar.index} below={below} words={words} times={times} />
      ) : all.length > 1 ? (
        <ManyTimes step={step} on={on} times={all} onRounds={onRounds} words={words} />
      ) : taken ? (
        <TakenOver area={area} run={run} stepKey={on.standing(taken, chosen).times[0]!.key} step={step.id} loop={nameOf(t, taken)} index={soFar.index} />
      ) : (
        <p className="mt-3 text-label">{t(soFar.overAt === null ? 'picture.notYet' : 'picture.never')}</p>
      )}
      {earlier.length > 0 && <p className="mt-3 text-label text-secondary">{t('picture.earlier', { count: earlier.length })}</p>}
    </section>
  )
}

/** Which round of a loop is shown. With 500 of them it is one field, and two buttons to the round beside it. */
export function RoundChooser({ loop, on, chosen, onRounds }: Pick<StepSideProps, 'on' | 'chosen' | 'onRounds'> & { loop: PictureStep }) {
  const { t, language } = useTexts()
  const rounds = useMemo(() => on.rounds(loop, chosen), [on, loop, chosen])
  const id = useId()
  if (rounds.length === 0) return null
  const round = chosen.get(loop.key)
  const choose = (next: number | undefined): void => {
    const all = new Map(chosen)
    if (next === undefined) all.delete(loop.key)
    else all.set(loop.key, next)
    onRounds(all)
  }
  const at = rounds.findIndex(({ number }) => number === round)
  const failed = rounds.find(({ state }) => state === 'failed')
  const beside = (by: 1 | -1) => rounds[round === undefined ? (by === 1 ? 0 : rounds.length) : at + by]
  const go = (by: 1 | -1, label: string, sign: string) => {
    const to = beside(by)
    return (
      <Button aria-label={label} title={label} disabled={!to} onClick={() => choose(to!.number)} className="px-3">
        {sign}
      </Button>
    )
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-label" data-rounds={loop.id}>
      <label htmlFor={id} className="w-full text-secondary">
        {t('picture.round.of', { step: nameOf(t, loop) })}
      </label>
      <select id={id} value={round ?? ''} onChange={(event) => choose(event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value))} className="min-h-9 min-w-0 flex-1 rounded-lg border border-control bg-paper px-2 text-label-sm pointer-coarse:min-h-11">
        <option value="">{t('picture.round.all', { count: rounds.length })}</option>
        {rounds.map(({ number, state, tookMs }) => (
          <option key={number} value={number}>
            {[t('picture.round.one', { number }), stateWord(t, state), ...(tookMs === null ? [] : [lengthIn(language, tookMs)])].join(' · ')}
          </option>
        ))}
      </select>
      {go(-1, t('picture.round.before'), '‹')}
      {go(1, t('picture.round.after'), '›')}
      {failed && failed.number !== round && <Button onClick={() => choose(failed.number)}>{t('picture.round.failed', { number: failed.number })}</Button>}
    </div>
  )
}

/** A step that was done in several rounds: how they went, and the way to one of them. */
function ManyTimes({ step, on, times, onRounds, words }: Pick<StepSideProps, 'step' | 'on' | 'onRounds' | 'words'> & { times: readonly RunTime[] }) {
  const { t, language } = useTexts()
  const roundsOf = (time: RunTime): ChosenRounds => new Map(on.loopsOf(step).map(({ key }, depth) => [key, time.rounds[depth]!]))
  const longest = times.reduce<RunTime | null>((found, time) => ((on.lengthOf(time) ?? -1) > (found === null ? -1 : (on.lengthOf(found) ?? -1)) ? time : found), null)
  const states = [...Map.groupBy(times, ({ state }) => state)]
  return (
    <>
      <ul className="mt-3 text-label">
        {states.map(([state, all]) => (
          <li key={state}>{t('picture.count.state', { count: all.length, state: stateWord(t, state) })}</li>
        ))}
      </ul>
      {isLoop(step) && <p className="mt-1 text-label">{roundWords(words, on, step, new Map())}</p>}
      <p className="mt-3 text-label text-secondary">{t('picture.round.choose')}</p>
      {longest && <Button className="mt-2" onClick={() => onRounds(roundsOf(longest))}>{t('picture.round.longest', { rounds: longest.rounds.join('.'), time: lengthIn(language, on.lengthOf(longest) ?? 0) })}</Button>}
    </>
  )
}

function OneTime({ area, run, one, holdsOthers, innerRun, events, index, below, words, times }: Pick<StepSideProps, 'area' | 'run' | 'events' | 'below' | 'words' | 'times'> & { one: RunTime; index: RunIndex; /** What it did is what the steps in it did. */ holdsOthers: boolean; innerRun: string | undefined }) {
  const { t, language } = useTexts()
  const { calls, tokens, models, costUsd, failures, problem, output, outputValues, outputBytes, hasGap, retries } = one
  const story = useMemo(() => (holdsOthers ? [] : storyOfStep(events, index, one.key, words)), [events, index, one.key, words, holdsOthers])
  const tries = triesOf(one)
  const all = calls === 0 ? [] : [
    ...models.map((model) => visible(model)), t('picture.models.calls', { count: calls }), t('picture.models.tokens', { count: tokens.input + tokens.output }), `${moneyIn(language).format(Number(costUsd))} USD`,
  ]
  return (
    <>
      {hasGap && (
        <div className="mt-3">
          <Notice kind="bad" title={t('picture.gap.short')}>{t('picture.gap.more')}</Notice>
        </div>
      )}
      {innerRun !== undefined && (
        <p className="mt-3 text-label">
          <Link to={areaPath(area, 'runs', innerRun, 'picture')} className="font-medium underline underline-offset-2">
            {t('picture.inner')}
          </Link>
        </p>
      )}
      {one.isTaken && <TakenOver area={area} run={run} stepKey={one.key} step={one.step} index={index} />}
      {!holdsOthers && one.state !== 'skipped' && <WentIn area={area} run={run} stepKey={one.key} isTaken={one.isTaken} below={below && ((action) => below(action, one.state === 'done' || one.isTaken))} words={words} />}
      {!holdsOthers && outputValues !== null && one.state !== 'skipped' && (problem === null || output !== null) && (
        <Part title={t('picture.out')}>
          <Values value={output} state={outputValues} bytes={outputBytes} words={words} />
        </Part>
      )}
      {problem && (
        <Part title={t('picture.failed.why')}>
          <p className="text-label break-words text-destructive">{whyWords(words, problem)}</p>
          {problem.message !== '' && problem.message !== whyWords(words, problem) && <p className="mt-1 text-label break-words text-secondary">{visible(shortened(problem.message))}</p>}
        </Part>
      )}
      {tries > 1 && (
        <Part title={t('picture.tries', { count: tries })}>
          <ol className="list-inside list-decimal text-label break-words">
            {failures.map(({ number, problem: why }) => (
              <li key={number}>{whyWords(words, why)}</li>
            ))}
            {tries > failures.length && <li>{stateWord(t, one.state)}</li>}
          </ol>
        </Part>
      )}
      {retries > 0 && <p className="mt-3 text-label text-secondary">{t('runs.steps.retries', { count: retries })}</p>}
      {all.length > 0 && (
        <Part title={t('picture.models')}>
          <p className="text-label break-words">{all.join(' · ')}</p>
        </Part>
      )}
      {story.length > 0 && (
        <Part title={t('picture.story')}>
          <StoryView items={story} times={times} isWhole={false} eventsPath={areaPath(area, 'runs', run, 'events')} />
        </Part>
      )}
    </>
  )
}

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-label font-semibold text-secondary">{title}</h3>
      {children}
    </div>
  )
}

/** What the record tells about one step alone. */
function storyOfStep(events: readonly RunEventView[], index: RunIndex, key: string, words: Words): ReturnType<typeof storyOf> {
  const own = events.filter(({ event }) => {
    const step = index.stepOf(event)
    return step !== null && stepInWorkflow(step) === key
  })
  const end = events.findLast(({ event }) => event.type === 'run.finished')
  // with the end of the run, a step that never ended is not told as if it went on
  return storyOf(end && index.finished ? [...own, end] : own, words).filter((item) => item.kind === 'group' || item.number !== end?.number)
}

/** This run repeats another one and has a result from it: who has done the step, and the way there. `loop`: the loop around the step that was taken over as a whole. */
function TakenOver({ area, run, stepKey, step, loop, index }: { area: string; run: string; stepKey: string; step: string; loop?: string; index: RunIndex }) {
  const { t } = useTexts()
  // the run before may have taken it over too: the Runtime knows who did it. Whoever may not see the values of cases gets to the run before.
  const { data } = useAnswer('runs.step_input', { params: { area, run }, query: { step: stepKey } }, { every: 60_000 })
  const from = data?.taken?.run ?? index.repeats?.run
  return (
    <p className="mt-3 text-label break-words" data-taken={from}>
      {loop === undefined ? t('picture.taken.step') : t('picture.taken.loop', { step: visible(loop) })}{' '}
      {from !== undefined && (
        <Link to={`${areaPath(area, 'runs', from, 'picture')}?step=${encodeURIComponent(step)}`} className="font-medium underline underline-offset-2">
          {t('picture.taken.open')}
        </Link>
      )}
    </p>
  )
}

interface WentInProps extends Pick<StepSideProps, 'words'> {
  area: string
  run: string
  stepKey: string
  /** No event of this run has what came out. */
  isTaken: boolean
  below: ((action: string) => ReactNode) | undefined
}

function WentIn({ area, run, stepKey, isTaken, below, words }: WentInProps) {
  const { t } = useTexts()
  // what a step was given never changes, unless a person lets it go again
  const known = useAnswer('runs.step_input', { params: { area, run }, query: { step: stepKey } }, { every: 60_000 })
  const { data } = known
  return (
    <>
      <Part title={t('picture.in')}>
        <KnownPart known={known} isSecond>
          {data && <Values value={data.input as Json} state={data.values} words={words} />}
        </KnownPart>
        <ComesLater known={known} />
      </Part>
      {data && data.action !== null && below?.(data.action)}
      {isTaken && data && (
        <Part title={t('picture.out')}>
          <Values value={(data.taken?.output ?? null) as Json} state={data.values} words={words} />
        </Part>
      )}
    </>
  )
}

/** The page says already that the Runtime does not answer. This part has nothing to show until then, and a heading without a word looks like nothing went in. */
export function ComesLater({ known: { data, error } }: { known: Known<unknown> }) {
  const { t } = useTexts()
  const { awaySince } = useConnection()
  return awaySince !== null && data === undefined && error === null && <p className="text-label text-secondary italic">{t('picture.in.later')}</p>
}

/** A value with its fields below each other, or why it is not there. */
export function Values({ value, state, bytes = 0, words }: { value: Json; state: ValueState; bytes?: number; words: Words }) {
  const { t, language } = useTexts()
  if (state !== 'shown') return <p className="text-label text-secondary italic">{t(`runs.values.${state}`, { size: sizeOf(language, bytes) })}</p>
  const { leaves, count } = words.leaves(value, MOST_VALUES)
  if (leaves.length === 0) return <p className="text-label text-secondary">{t('picture.nothing')}</p>
  return (
    <>
      <dl className="divide-y divide-subtle text-label">
        {leaves.map(({ name, value: said }, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-1.5">
            <dt className="break-words text-secondary">{visible(name)}</dt>
            <dd className="break-words">{visible(said)}</dd>
          </div>
        ))}
      </dl>
      {count > leaves.length && <p className="mt-1 text-label text-secondary">{t('runs.fact.more', { count: count - leaves.length })}</p>}
    </>
  )
}
