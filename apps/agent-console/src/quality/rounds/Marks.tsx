/** What the judges of a round say: how far it is, the average of each judge beside that of the daily sample or of another round, and how the marks are spread. */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useId } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { clockIn, momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import type { Act } from '../../ui/act.tsx'
import { HIGHEST, LOWEST, problemText, scoreIn } from '../results.ts'
import { CARD } from '../../ui/card.ts'
import { averageText, doneOf, isMuchLower, isShare, type JudgeOfRound, type Round, type RoundPage, stateText } from './words.ts'

const SCALE = Array.from({ length: HIGHEST - LOWEST + 1 }, (_, index) => LOWEST + index)

interface MarksProps {
  area: string
  page: RoundPage
  timeZone: string
  act: Act<RoundPage>
  /** What stands beside the marks. */
  compare: ReactNode
  /** The runs below, of this judge alone. */
  pathOf(judge: string): string
}

export function Marks({ area, page: { round, beside }, timeZone, act, compare, pathOf }: MarksProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const id = useId()
  const { done, all } = doneOf(round)
  const isWorking = round.state === 'working'
  const state = stateText(texts, round)
  // each step of the bar would be too much for whoever hears the page: a quarter is news, and the end is
  useHeard(() => state, { when: `${round.state} ${round.problem} ${Math.floor((done / Math.max(1, all)) * 4)}`, isAside: true })
  const other = beside.round
  return (
    <section aria-labelledby={id} data-marks className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('rounds.marks')}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <p data-state className="text-label text-secondary tabular-nums">{state}</p>
          {round.mayStop && (
            <Button
              disabled={act.isBusy}
              onClick={() => void act.run(() => client('quality_rounds.stop', { params: { area, round: round.id } }), { isDone: ({ round: now }) => now.state !== 'working' || now.isEnding, said: t('rounds.heard.stopped') })}
            >
              {t('rounds.stop')}
            </Button>
          )}
        </div>
      </div>
      {act.trouble}
      <div role="progressbar" aria-label={t('rounds.progress')} aria-valuemin={0} aria-valuemax={all} aria-valuenow={done} aria-valuetext={state} className="mt-2 h-2 overflow-hidden rounded-full bg-fill-selected forced-colors:border">
        <div className="h-full rounded-full bg-accent-solid transition-[width] motion-reduce:transition-none forced-colors:bg-[Highlight]" style={{ width: `${all === 0 ? 0 : (done / all) * 100}%` }} />
      </div>
      {isWorking && !round.isEnding && round.problem !== null && (
        <div className="mt-3" data-waits>
          <Notice title={t('rounds.waits')}>
            <p>
              {round.problem === 'stopped' ? t('rounds.waits.stopped') : problemText(texts, round.problem)}{' '}
              {round.nextAt !== null && t('rounds.waits.until', { at: sayWhen(language, round.nextAt, timeZone) })}
            </p>
          </Notice>
        </div>
      )}
      {round.judged === 0 ? (
        <p className="mt-3 text-label text-secondary">{t(isWorking ? 'rounds.marks.notYet' : 'rounds.marks.none')}</p>
      ) : (
        <>
          <p className="mt-3 text-label">
            <span className="text-2xl font-semibold tabular-nums">{scoreIn(language, round.average!)}</span> {t('rounds.average', { most: HIGHEST })}
            {' · '}{t('rounds.low', { count: round.low })}
            {round.critical > 0 && <> · <span className="font-medium text-destructive">{t('rounds.critical', { count: round.critical })}</span></>}
          </p>
          {compare}
          <ul className="mt-3 grid gap-x-6 gap-y-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
            {round.judges.map((judge) => <OneJudge key={judge.id} judge={judge} hasBeside={(other ?? beside.sample).average !== null} beside={(other ? other.judges : beside.sample.judges).find((one) => one.id === judge.id)} other={other?.name ?? null} path={pathOf(judge.id)} />)}
          </ul>
        </>
      )}
      <Ends round={round} />
    </section>
  )
}

/** `at 00:10`, and with its day when that is another one. */
const sayWhen = (language: Parameters<typeof clockIn>[0], at: string, timeZone: string): string => (Date.parse(at) - serverNow() < 12 * 3_600_000 ? clockIn(language, Date.parse(at), timeZone) : momentIn(language, Date.parse(at), timeZone))

function OneJudge({ judge, hasBeside, beside, other, path }: { judge: JudgeOfRound; /** There is something to compare with at all. */ hasBeside: boolean; beside: { judged: number; average: number | null } | undefined; other: string | null; path: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { average, title, low, critical, noResult, notFor, problem, spread } = judge
  const than = beside?.average ?? null
  const isLower = isMuchLower(average, than)
  return (
    <li data-judge={judge.id} className="min-w-0 text-label">
      <p className="wrap-anywhere">
        {average === null ? null : <strong className="text-label-lg font-semibold tabular-nums">{averageText(language, judge, average)} </strong>}
        {visible(title)}
      </p>
      {average !== null && hasBeside && (
        <p className="mt-1">
          <span className={`inline-block max-w-full rounded-2xl px-2.5 py-0.5 font-medium wrap-anywhere ${isLower ? 'bg-info-tint text-info' : 'bg-fill-selected'}`}>
            {than === null ? t(other === null ? 'rounds.beside.newJudge' : 'rounds.beside.notThere') : other === null ? t('rounds.beside.sample', { score: averageText(language, judge, than) }) : t('rounds.beside.round', { name: visible(other), score: averageText(language, judge, than) })}
            {/* and not by its colour alone */}
            {isLower && ` · ${t('rounds.beside.lower')}`}
          </span>
        </p>
      )}
      {average !== null && <Spread judge={judge} spread={spread} />}
      <p className="mt-1 text-secondary">
        {low > 0 ? <Link to={path} className="underline underline-offset-2">{t('rounds.judge.low', { count: low })}</Link> : average !== null && t('rounds.judge.noneLow')}
        {critical > 0 && <span className="font-medium text-destructive"> · {t('rounds.critical', { count: critical })}</span>}
      </p>
      {noResult > 0 && <p className="text-secondary">{t('rounds.judge.noResult', { count: noResult, why: problemText(texts, problem) })}</p>}
      {notFor > 0 && <p className="text-secondary">{t('rounds.judge.notFor', { count: notFor })}</p>}
    </li>
  )
}

/** Five small bars, each with its number above it: how many of its marks were 1, 2, 3, 4 and 5. Of a judge that says yes or no only the ends. */
export function Spread({ judge, spread }: { judge: Pick<JudgeOfRound, 'least' | 'most'>; spread: readonly number[] }) {
  const { t, language } = useTexts()
  const most = Math.max(1, ...spread)
  const isYesNo = judge.least === 0 && judge.most === 1
  const nameOf = (score: number): string => (isYesNo ? t(score === LOWEST ? 'quality.result.no' : 'quality.result.yes') : isShare(judge) ? averageText(language, judge, score) : String(score))
  const bars = SCALE.map((score, index) => ({ score, count: spread[index] ?? 0 })).filter(({ score }) => !isYesNo || score === LOWEST || score === HIGHEST)
  return (
    <div role="img" aria-label={t('rounds.spread', { list: bars.map(({ score, count }) => t('rounds.spread.one', { mark: nameOf(score), count })).join(', ') })} data-spread className="mt-2 flex max-w-52 items-end gap-0.5">
      {bars.map(({ score, count }) => (
        <span key={score} className="flex min-w-0 flex-1 flex-col items-stretch text-center text-label-sm text-secondary">
          {count > 0 && <span className="tabular-nums">{count.toLocaleString(language)}</span>}
          <span className={`w-full rounded-t-sm ${count === 0 ? 'h-px bg-control' : 'bg-accent-solid forced-colors:bg-[CanvasText]'}`} style={count === 0 ? undefined : { height: `${Math.max(0.16, (count / most) * 2)}rem` }} />
          <span className="tabular-nums">{nameOf(score)}</span>
        </span>
      ))}
    </div>
  )
}

/** What has no mark, and why. */
function Ends({ round: { noResult, leftOver, gone } }: { round: Round }) {
  const { t } = useTexts()
  const lines = [noResult > 0 && t('rounds.ends.noResult', { count: noResult }), leftOver > 0 && t('rounds.ends.leftOver', { count: leftOver }), gone > 0 && t('rounds.ends.gone', { count: gone })].filter((line) => line !== false)
  return lines.length === 0 ? null : (
    <ul data-without-mark className="mt-3 space-y-0.5 text-label text-secondary">
      {lines.map((line) => <li key={line}>{line}</li>)}
    </ul>
  )
}
