/** Where the time of a run went (SEE-1): the numbers at the top, a line for each step with the first word as a mark, and the calls of the models. */
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import { useAnswer, useTexts } from '../../state/console.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import { WeekOfModels } from '../../models/pages/WeekOfModels.tsx'
import { OVER } from '../follow.ts'
import { amountIn, lengthIn, tagOf } from '../lengths.ts'
import type { RunEventView } from '../types.ts'
import { type CallOfModel, type LineOfTime, linesOfTime, NamesAt, numbersAtTop, otherTries, pauseAfter, stoppedText, type TimesOfRun, whyText } from '../where-time-went.ts'
import type { Words } from '../words.ts'

type Run = Answer<'runs.get'>
const EVERY_MS = 3000
/** Before somebody asks for the others. */
const FIRST_LINES = 40
const FIRST_CALLS = 100
const FIRST_TRIES = 5

/** Of the parts that the model, the tools and the people are, each has a colour of its own, and says in words what it is as well. */
const INKS: Record<LineOfTime['part'], string> = {
  model: 'bg-[var(--figure-1)]',
  tool: 'bg-[var(--figure-3)]',
  rule: 'bg-[var(--figure-5)]',
  person: 'bg-[var(--figure-4)]',
  queue: 'bg-[var(--figure-before)]',
  wait: 'bg-[var(--figure-before)]',
}
const PARTS = ['model', 'tool', 'rule', 'person', 'queue', 'wait'] as const
const CARD = 'min-w-0 rounded-lg border bg-paper px-4 py-3'

export function RunTimes({ area, run, events, words }: { area: AreaOfMe; run: Run; events: readonly RunEventView[]; words: Words }) {
  const texts = useTexts()
  const { t, language } = texts
  const known = useAnswer('runs.times', { params: { area: area.id, run: run.id } }, OVER.has(run.state) ? {} : { every: EVERY_MS })
  const { data, refresh } = known
  // the last answer can be older than the end
  useEffect(() => void refresh(), [run.state])
  const names = useMemo(() => new NamesAt(run, words, data?.inner ?? []), [run.id, words, data?.inner])
  if (!data) return <div className="mb-8"><KnownPart known={known} isSecond /></div>
  const { models, calls } = data
  return (
    <div className="mb-8 grid grid-cols-[minmax(0,1fr)] gap-4">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
        {numbersAtTop(texts, data).map(({ id, value, name }) => (
          // the number stands first for the eye, and its name for whoever hears it
          <div key={id} data-number={id} className={`flex flex-col-reverse justify-end ${CARD} px-3!`}>
            <dt className="text-label text-secondary">{name}</dt>
            <dd className="text-title font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {data.isCut && <Notice>{t('times.cut', { time: lengthIn(language, data.ms) })}</Notice>}
      {models.notMeasured > 0 && <Notice>{models.notMeasured === models.calls ? t('times.notMeasured.all') : t('times.notMeasured.some', { count: models.notMeasured })}</Notice>}
      <WhereItWent times={data} names={names} words={words} />
      {calls.length > 0 && (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 min-[87.5rem]:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
          <Calls area={area.id} run={run.id} times={data} names={names} events={events} />
          <WeekOfModels area={area} asked={calls} />
        </div>
      )}
    </div>
  )
}

const DIAMOND = 'size-2 rotate-45 bg-foreground ring-2 ring-paper forced-color-adjust-none'

function WhereItWent({ times, names, words }: { times: TimesOfRun; names: NamesAt; words: Words }) {
  const texts = useTexts()
  const { t, language } = texts
  const [isWhole, setWhole] = useState(false)
  const lines = useMemo(() => linesOfTime(texts, times, names, words), [texts, times, names, words])
  if (lines.length === 0) return null
  const { ms } = times
  const parts = PARTS.filter((part) => lines.some((line) => line.part === part))
  const hasFirstWord = lines.some(({ marks }) => marks.length > 0)
  const isLong = lines.length > FIRST_LINES + 5
  return (
    <section aria-labelledby="where-it-went" className={CARD}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="where-it-went" className="font-semibold">
          {t('times.title')}
        </h2>
        <ul aria-hidden="true" className="flex flex-wrap gap-x-3 gap-y-1 text-label text-secondary">
          {parts.map((part) => (
            <li key={part} className="inline-flex items-center gap-1.5">
              <span className={`size-2.5 rounded-xs forced-color-adjust-none ${INKS[part]}`} />
              {t(`times.part.${part}`)}
            </li>
          ))}
          {hasFirstWord && (
            <li className="inline-flex items-center gap-2">
              <span className={DIAMOND} />
              {t('times.part.firstWord')}
            </li>
          )}
        </ul>
      </div>
      <ul className="grid gap-y-1.5 text-label">
        {(isLong && !isWhole ? lines.slice(0, FIRST_LINES) : lines).map((line) => (
          <Line key={line.key} line={line} whole={ms} />
        ))}
      </ul>
      {/* where the line of time begins and ends */}
      <div aria-hidden="true" className="mt-1 gap-x-3 text-label-sm text-secondary sm:grid sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_4.5rem]">
        <div className="col-start-2 flex justify-between border-t border-subtle pt-0.5 tabular-nums">
          <span>0</span>
          <span>{lengthIn(language, ms)}</span>
        </div>
      </div>
      {isLong && !isWhole && (
        <Button className="mt-2" onClick={() => setWhole(true)}>
          {t('times.rows.all', { count: lines.length })}
        </Button>
      )}
      {times.moreRows > 0 && <p className="mt-2 text-label text-secondary">{t('times.rows.more', { count: times.moreRows })}</p>}
      <p className="mt-2 text-label text-secondary">{t('times.atOnce')}</p>
    </section>
  )
}

function Line({ line: { label, place, part, spans, marks, ms, said }, whole }: { line: LineOfTime; whole: number }) {
  const { language } = useTexts()
  const [isOver, setOver] = useState(false)
  const at = (time: number): string => `${whole === 0 ? 0 : (time / whole) * 100}%`
  return (
    <li data-part={part} className="relative gap-x-3 sm:grid sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_4.5rem] sm:items-center" onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}>
      <span className="min-w-0 wrap-anywhere">
        {visible(label)}
        {place !== null && <span className="text-secondary"> {visible(place)}</span>}
        <span className="sr-only">: {said}</span>
      </span>
      <span aria-hidden="true" className="relative block h-5 rounded-xs bg-fill-hover">
        {spans.map(([from, to]) => (
          <span key={from} className={`absolute inset-y-0 min-w-0.5 rounded-xs forced-color-adjust-none ${INKS[part]}`} style={{ left: `min(${at(from)}, 100% - 2px)`, width: at(to - from) }} />
        ))}
        {marks.map((time) => (
          <span key={time} data-first-word="" className={`absolute top-1/2 -mt-1 -ml-1 ${DIAMOND}`} style={{ left: at(time) }} />
        ))}
        {isOver && (
          <span className="pointer-events-none absolute bottom-full z-10 mb-1 rounded-md border bg-paper px-2 py-1 whitespace-nowrap shadow-elev-1" style={{ left: at(spans[0]![0]), transform: `translateX(-${at(spans[0]![0])})` }}>
            {said}
          </span>
        )}
      </span>
      <span className="text-end text-secondary tabular-nums max-sm:block">{lengthIn(language, ms)}</span>
    </li>
  )
}

function Calls({ area, run, times: { calls, moreCalls }, names, events }: { area: string; run: string; times: TimesOfRun; names: NamesAt; events: readonly RunEventView[] }) {
  const texts = useTexts()
  const { t, language } = texts
  const [soMany, setShown] = useOpened('calls', FIRST_CALLS)
  const shown = useLinesShown(soMany)
  const columns = useMemo((): Column[] => (['call', 'firstWord', 'speed', 'in', 'cached', 'thinking', 'out', 'stopped'] as const).map((id) => ({ id, name: t(`times.calls.${id}`) })), [t])
  const tries = useMemo(() => otherTries(texts, calls, names), [texts, calls, names])
  const paused = useMemo(() => calls.reduce((sum, call) => sum + (pauseAfter(calls, call) ?? 0), 0), [calls])
  const thoughts = useMemo(() => new Map(events.map((event) => [event.number, event])), [events])
  const count = (tokens: number, isEstimated = false): string => {
    const number = tokens.toLocaleString(tagOf(language))
    return isEstimated ? t('times.calls.about', { count: number }) : number
  }
  const notTold = <Pill>{t('times.notTold')}</Pill>
  const notMeasured = <span className="whitespace-normal text-secondary">{t('times.notMeasured')}</span>
  /** What a vendor does not tell is never 0. */
  const told = (call: CallOfModel, value: ReactNode | null): ReactNode => (call.tokens === null ? '–' : (value ?? (call.isMeasured ? notTold : notMeasured)))
  return (
    <section aria-labelledby="calls-of-model" className="min-w-0">
      <h2 id="calls-of-model" className="mb-2 font-semibold">
        {t('times.calls.title')}
      </h2>
      <Table label={t('times.calls.title')} columns={columns} look="numbers">
        {calls.slice(0, shown).map((call) => {
          const { run: of, number, step, model, tokens, firstWordMs, ms, wordsInSecond, thinkingUsd, stopped, failure, isMeasured, thought } = call
          const workflow = names.workflow(of)
          const pause = pauseAfter(calls, call)
          return (
            <Row key={`${of} ${number}`}>
              <RowName className="min-w-32">
                {visible(names.step(of, step))}
                {workflow !== null && <span className="text-secondary"> {t('times.row.inside', { workflow: visible(workflow) })}</span>}
                <span className="block text-secondary">{model ? visible(model.model) : t('times.calls.nobody')}</span>
                {thought !== null && (of === run ? <Thought view={thoughts.get(thought)} /> : <Link to={areaPath(area, 'runs', of)} className="underline underline-offset-2">{t('times.thought')}</Link>)}
              </RowName>
              <Cell of="firstWord" className="whitespace-nowrap">
                {!isMeasured ? notMeasured : firstWordMs === null ? <span className="whitespace-normal">{t('times.calls.noWord')}</span> : lengthIn(language, firstWordMs)}
                {ms !== null && <span className="block text-secondary">{t('times.calls.of', { time: lengthIn(language, ms) })}</span>}
              </Cell>
              <Cell of="speed">{!isMeasured ? notMeasured : wordsInSecond !== null ? wordsInSecond.toLocaleString(tagOf(language), { maximumFractionDigits: wordsInSecond < 10 ? 1 : 0 }) : firstWordMs === null ? '–' : t('times.calls.atOnce')}</Cell>
              <Cell of="in" className="whitespace-nowrap">{tokens ? count(tokens.input, tokens.estimated) : '–'}</Cell>
              <Cell of="cached">{told(call, tokens?.cached == null ? null : <span className="whitespace-nowrap">{count(tokens.cached)}</span>)}</Cell>
              <Cell of="thinking">{told(call, tokens?.thinking == null ? null : (
                <>
                  <span className="whitespace-nowrap">{count(tokens.thinking)}</span>
                  {thinkingUsd !== null && tokens.thinking > 0 && <> · <span className="whitespace-nowrap">{amountIn(language, thinkingUsd)}</span></>}
                </>
              ))}</Cell>
              <Cell of="out" className="whitespace-nowrap">{tokens ? count(tokens.output, tokens.estimated) : '–'}</Cell>
              <Cell of="stopped">
                {/* no word is broken to make the column narrower */}
                <span className="wrap-break-word">
                  {failure === 'canceled' ? t('times.calls.cut') : failure !== null ? <span className="text-destructive">{t('times.calls.failed', { why: whyText(texts, failure) })}</span> : stopped !== null ? visible(stoppedText(texts, stopped)) : isMeasured ? notTold : notMeasured}
                  {pause !== null && <span className="block text-secondary">{t('times.calls.again', { time: lengthIn(language, pause) })}</span>}
                </span>
              </Cell>
            </Row>
          )
        })}
      </Table>
      {calls.length > shown && (
        <Button className="mt-2" onClick={() => setShown(shown + FIRST_CALLS)}>
          {t('runs.long.more', { count: Math.min(FIRST_CALLS, calls.length - shown) })}
        </Button>
      )}
      <div className="mt-2 space-y-1 text-label text-secondary wrap-anywhere">
        {tries.slice(0, FIRST_TRIES).map((sentence, index) => (
          <p key={index}>{visible(sentence)}</p>
        ))}
        {paused >= 1_000 && <p>{t('times.calls.paused', { time: lengthIn(language, paused) })}</p>}
        {tries.length > FIRST_TRIES && <p>{t('times.calls.insteadMore', { count: tries.length - FIRST_TRIES })}</p>}
        {moreCalls > 0 && <p>{t('times.calls.more', { count: moreCalls })}</p>}
      </div>
    </section>
  )
}

/** Only where the area keeps it. It is a text of the case, so not everybody may read it. */
function Thought({ view }: { view: RunEventView | undefined }) {
  const { t } = useTexts()
  const event = view?.event
  if (event?.type !== 'model.thought') return null
  return (
    <details>
      <summary className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('times.thought')}</summary>
      <p className="mt-1 max-h-96 overflow-auto rounded-md bg-sunken p-3 whitespace-pre-wrap" tabIndex={0} role="group" aria-label={t('times.thought')}>
        {view!.values !== 'shown' ? t('times.thought.hidden') : event.text === null ? t('times.thought.held') : visible(event.text)}
      </p>
      {event.isCut && <p className="mt-1 text-secondary">{t('times.thought.cut')}</p>}
    </details>
  )
}
