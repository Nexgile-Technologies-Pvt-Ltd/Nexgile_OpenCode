/**
 * The score of an agent day by day, on the whole scale, so that a small fall does not look like a large one. It shows with the mouse or a finger
 * what the table below it has in words, so a screen reader hears one sentence and reads the table.
 */
import { type ReactNode, useMemo, useState } from 'react'
import { daysOf } from '../../agents/cost.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn, shortDayIn } from '../../ui/time.ts'
import { nounsOf, type WorkKind } from '../kinds.ts'
import { HIGHEST, LOWEST, problemText, scoreIn } from '../results.ts'
import { countOf, gapsOf, namesOf, type OneRelease, placeOfLimit, type ScoreDay, type ScoreDays, spanIn } from '../words.ts'

const LINES = [1, 2, 3, 4, 5]
/** Up to here each day has its name below it. */
const MANY_DAYS = 14
/** So close to each other two releases get one name, on a wide page and on a phone. Their share of the width. */
const NAME_NEEDS = { wide: 0.14, narrow: 0.36 }
const MODEL_NEEDS = { wide: 0.2, narrow: 0.55 }
const heightOf = (score: number): number => ((score - LOWEST) / (HIGHEST - LOWEST)) * 100

export function ScoreChart({ data, kind }: { data: ScoreDays; kind: WorkKind }) {
  const texts = useTexts()
  const { t, language } = texts
  const { from, to, timeZone, warnUnder } = data
  const [over, setOver] = useState<number | null>(null)
  const days = useMemo(() => daysOf({ from, to }), [from, to])
  const byDay = useMemo(() => new Map(data.days.map((day) => [day.day, day])), [data.days])
  const scores = days.map((day) => byDay.get(day)?.average ?? null)
  const judged = data.days.filter(({ average }) => average !== null)
  const releases = data.releases.map(({ version, day, at }): OneRelease => ({ version, at: Math.max(0, (days.indexOf(day) + shareOfDay(at, timeZone)) / days.length) }))
  // another model behind the same name: a line of its own above the releases, because nobody here has made it
  const models = data.models.map(({ model, day, at }): OneRelease => ({ version: model, at: Math.max(0, (days.indexOf(day) + shareOfDay(at, timeZone)) / days.length) }))
  const label = judged.length === 0
    ? t('quality.chart.none', { ...nounsOf(texts, kind), from: dayIn(language, from), to: dayIn(language, to) })
    : judged.length === 1
      ? t('quality.chart.day', { day: dayIn(language, judged[0]!.day), score: scoreIn(language, judged[0]!.average!) })
      : t('quality.chart', { from: dayIn(language, judged[0]!.day), to: dayIn(language, judged.at(-1)!.day), first: scoreIn(language, judged[0]!.average!), last: scoreIn(language, judged.at(-1)!.average!), count: data.releases.length })
  const dayAt = (index: number): number => ((index + 0.5) / days.length) * 100
  const limit = warnUnder === null ? null : { score: warnUnder, ...placeOfLimit(scores, warnUnder) }
  return (
    <div role="img" aria-label={label} data-chart className="text-label text-secondary">
      <div className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 ${models.length > 0 ? 'pt-11' : 'pt-6'}`}>
        {/* boxes without a height, so that the middle of each text is at its line */}
        <div className="flex h-44 flex-col-reverse justify-between text-end">
          {LINES.map((line) => (
            <span key={line} className="flex h-0 items-center justify-end tabular-nums">
              {line}
            </span>
          ))}
        </div>
        <div className="relative h-44 touch-pan-y" onPointerLeave={() => setOver(null)}>
          <div className="absolute inset-0 flex flex-col-reverse justify-between">
            {LINES.map((line) => (
              <div key={line} className={`border-t ${line === LOWEST ? 'border-control' : 'border-subtle'}`} />
            ))}
          </div>
          {/* days on which nobody could judge: a gap that says so, and never a low score */}
          {gapsOf(data.days).map((gap) => {
            const first = days.indexOf(gap.from)
            return <div key={gap.from} data-gap className="absolute inset-y-0 bg-fill-hover" style={{ left: `${(first / days.length) * 100}%`, width: `${((days.indexOf(gap.to) - first + 1) / days.length) * 100}%` }} />
          })}
          {releases.map(({ version, at }, index) => (
            <div key={`${version} ${index}`} className="absolute -top-5 bottom-0 border-s border-dashed border-control" style={{ left: `${at * 100}%` }} />
          ))}
          <Names releases={releases} needs={NAME_NEEDS.wide} className="-top-6 max-sm:hidden" />
          <Names releases={releases} needs={NAME_NEEDS.narrow} className="-top-6 sm:hidden" />
          {models.map(({ version, at }, index) => (
            <div key={`${version} ${index}`} data-model-line className="absolute -top-10 bottom-0 border-s-2 border-dotted border-foreground/60" style={{ left: `${at * 100}%` }} />
          ))}
          <Names releases={models} needs={MODEL_NEEDS.wide} className="-top-11 max-sm:hidden" ofModels />
          <Names releases={models} needs={MODEL_NEEDS.narrow} className="-top-11 sm:hidden" ofModels />
          {limit !== null && (
            <div className="absolute inset-x-0 border-t-2 border-dashed border-info-solid" style={{ bottom: `${heightOf(limit.score)}%` }}>
              <span className={`absolute whitespace-nowrap text-info ${limit.isAtStart ? 'start-0' : 'end-0'} ${limit.isAbove ? 'bottom-0.5' : 'top-0.5'}`}>{t('quality.chart.limit', { limit: scoreIn(language, limit.score) })}</span>
            </div>
          )}
          {over !== null && <div className="absolute inset-y-0 border-s border-control" style={{ left: `${dayAt(over)}%` }} />}
          <Line scores={scores} />
          {scores.map((score, index) =>
            // a day that stands alone, the newest one, and the one below the mouse
            score !== null && (over === index || isAlone(scores, index) || scores.slice(index + 1).every((later) => later === null)) ? (
              <span key={days[index]} className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent-solid ring-2 ring-paper" style={{ left: `${dayAt(index)}%`, bottom: `${heightOf(score)}%` }} />
            ) : null,
          )}
          <div className="absolute inset-0 flex">
            {days.map((day, index) => (
              <div key={day} data-day={day} onPointerEnter={() => setOver(index)} onPointerDown={() => setOver(index)} className="min-w-0 flex-1" />
            ))}
          </div>
          {over !== null && <Tip kind={kind} day={days[over]!} known={byDay.get(days[over]!)} releases={data.releases.filter(({ day }) => day === days[over]).map(({ version }) => version)} models={data.models.filter(({ day }) => day === days[over])} at={dayAt(over)} />}
        </div>
        <Days days={days} />
      </div>
    </div>
  )
}

const isAlone = (scores: ReadonlyArray<number | null>, index: number): boolean => (scores[index - 1] ?? null) === null && (scores[index + 1] ?? null) === null

/** It goes only from one day with a score to the next one beside it. */
function Line({ scores }: { scores: ReadonlyArray<number | null> }) {
  const path = scores.map((score, index) => (score === null ? '' : `${(scores[index - 1] ?? null) === null ? 'M' : 'L'}${((index + 0.5) / scores.length) * 100} ${100 - heightOf(score)}`)).join('')
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible text-accent-solid">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Releases that came close to each other are counted: their names are in the table. */
function Names({ releases, needs, className, ofModels = false }: { releases: readonly OneRelease[]; needs: number; className: string; ofModels?: boolean }) {
  const { t } = useTexts()
  const [one, many] = ofModels ? (['quality.chart.model', 'quality.chart.models'] as const) : (['quality.chart.release', 'quality.chart.releases'] as const)
  return namesOf(releases, needs).map(({ version, at, isAtEnd, count }) => (
    <span key={`${version} ${at}`} className={`absolute max-w-40 truncate px-1.5 ${isAtEnd ? '-translate-x-full' : ''} ${className}`} style={{ left: `${at * 100}%` }}>
      {count === 1 ? t(one, { version: visible(version) }) : t(many, { count })}
    </span>
  ))
}

/** Below the middle of each day, as many as there is room for. */
function Days({ days }: { days: readonly string[] }) {
  const { language } = useTexts()
  // by the width of the chart and not of the page: beside a card it is as narrow on a tablet as on a phone
  const named = [
    { step: Math.ceil(days.length / 4), hidden: '@max-md:hidden' },
    { step: Math.ceil(days.length / (MANY_DAYS / 2)), hidden: '@md:@max-3xl:hidden' },
    { step: Math.ceil(days.length / MANY_DAYS), hidden: '@3xl:hidden' },
  ].map(({ step, hidden }) => ({ step: Math.max(1, step), hidden }))
  // counted from the newest one, which always has its name
  const isNamed = (index: number, each: number): boolean => (days.length - 1 - index) % each === 0
  return (
    <div data-days className="@container relative col-start-2 mt-2 h-5">
      {days.map((day, index) =>
        named.some(({ step }) => isNamed(index, step)) ? (
          <span key={day} className={`absolute -translate-x-1/2 whitespace-nowrap ${named.flatMap(({ step, hidden }) => (isNamed(index, step) ? [] : [hidden])).join(' ')}`} style={{ left: `${((index + 0.5) / days.length) * 100}%` }}>
            {shortDayIn(language, day)}
          </span>
        ) : null,
      )}
    </div>
  )
}

/** Moved back by the same share as it stands from the left, it never leaves the chart. */
function Tip({ kind, day, known, releases, models, at }: { kind: WorkKind; day: string; known: ScoreDay | undefined; releases: readonly string[]; models: ScoreDays['models']; at: number }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <div className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-64 rounded-md border bg-paper px-2 py-1 shadow-elev-1" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>
      <p>{dayIn(language, day)}</p>
      <p className="font-semibold text-foreground">{known?.average == null ? t('quality.day.none') : t('quality.result.score', { score: scoreIn(language, known.average) })}</p>
      <p>{dayText(texts, known, kind)}</p>
      {releases.map((version) => (
        <p key={version} className="wrap-anywhere">{t('quality.chart.release', { version: visible(version) })}</p>
      ))}
      {models.map(({ model, version }) => (
        <p key={`${model} ${version}`} className="wrap-anywhere">{t('quality.model.now', { model: visible(model), version: visible(version) })}</p>
      ))}
      {known !== undefined && known.critical > 0 && <p className="font-medium text-destructive">{t('quality.judges.critical', { ...nounsOf(texts, kind, known.critical), count: known.critical })}</p>}
      {known?.warned != null && <p>{t('quality.day.warned')}</p>}
    </div>
  )
}

/** `20 of 412 runs judged`, or why there is no score. */
export function dayText(texts: ReturnType<typeof useTexts>, day: ScoreDay | undefined, kind: WorkKind): string {
  const { t } = texts
  if (!day || day.runs === 0) return t(`quality.day.noRuns.${kind}`)
  if (day.judged > 0) return countOf(texts, 'quality.day.judged', kind, day)
  if (day.chosen === 0) return t('quality.day.notChosen', { ...nounsOf(texts, kind, day.runs), count: day.runs })
  return day.waits > 0 && day.problem === null ? t('quality.day.waits', { ...nounsOf(texts, kind, day.waits), count: day.waits }) : problemText(texts, day.problem)
}

/** Below the chart, for whoever does not point at it. The newest first. */
export function Gaps({ days, most = 3 }: { days: readonly ScoreDay[]; most?: number }) {
  const texts = useTexts()
  const { t, language } = texts
  const gaps = gapsOf(days).toReversed()
  if (gaps.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-label">
      {gaps.slice(0, most).map((gap) => (
        <li key={gap.from}>
          <span className="font-medium">{spanIn(language, gap)}:</span> {gap.isOver ? `${t('quality.gap')} ${problemText(texts, gap.problem)}` : `${t('quality.gap.waits')} ${gap.problem === null ? '' : problemText(texts, gap.problem)}`}
        </li>
      ))}
      {gaps.length > most && <li className="text-secondary">{t('quality.gap.more', { count: gaps.length - most })}</li>}
    </ul>
  )
}

/** On which days another model began to answer behind a name of the settings, for whoever does not point at the chart. The newest first. */
export function ModelChanges({ models, children, most = 3 }: { models: ScoreDays['models']; /** The way to the page of the models. */ children?: ReactNode; most?: number }) {
  const { t, language } = useTexts()
  if (models.length === 0) return null
  const all = models.toReversed().map(({ day, model, version, before, judges }) => (
    <li key={`${day} ${model} ${version}`} className="wrap-anywhere">
      <span className="font-medium">{dayIn(language, day)}:</span> {t(judges ? 'quality.model.judges' : 'quality.model.changed', { model: visible(model), version: visible(version), before: visible(before) })}
    </li>
  ))
  return (
    <div data-model-changes className="mt-3 space-y-1 text-label">
      <ul className="space-y-1">{all.slice(0, most)}</ul>
      {all.length > most && (
        <details>
          <summary className="cursor-pointer text-secondary pointer-coarse:py-2">{t('quality.model.more', { count: all.length - most })}</summary>
          <ul className="mt-1 space-y-1">{all.slice(most)}</ul>
        </details>
      )}
      {children}
    </div>
  )
}

/** How much of its day was over then, from 0 to 1, by the clock of the area. */
export function shareOfDay(at: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(Date.parse(at))
  const of = (type: string): number => Number(parts.find((part) => part.type === type)!.value)
  return (of('hour') * 60 + of('minute')) / 1440
}
