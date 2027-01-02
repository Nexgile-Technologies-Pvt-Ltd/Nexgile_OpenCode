/**
 * `areas/<area>/cost` in an area with the reports of its use (docs/agents/usage.md): what its agents did in any days, by one thing or by two, beside the days
 * before, with files for a spreadsheet and the address for a finance program. All that somebody chooses stands in the address.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { StopButton } from '../../agents/pages/StopButton.tsx'
import { maySetStops, useStops } from '../../agents/pages/StopsThatHold.tsx'
import { dollarsIn } from '../../agents/words.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { dayIn } from '../../ui/time.ts'
import { Said, useHeard } from '../../ui/Voice.tsx'
import type { Answer } from '../../api/client.ts'
import { type Asked, askedOf, type Column, columnsOf, columnsShown, columnsToAsk, daysAsked, maySeePeople, namesPeople, queryOf } from '../asked.ts'
import { daysIn, groupedIn, isBeingMade, isUsed, type Report, timeIn } from '../report.ts'
import { BesideRuns } from './BesideRuns.tsx'
import { ForPrograms } from './ForPrograms.tsx'
import { PlannedCard } from './PlannedCard.tsx'
import { ToBill } from './ToBill.tsx'
import { SaveUse } from './SaveUse.tsx'
import { UseBar } from './UseBar.tsx'
import { UseTable } from './UseTable.tsx'

const EVERY_MS = 60_000
/** What is over does not change any more. */
const OVER_EVERY_MS = 3_600_000
/** Of a report that takes the database a while. */
const LONG_EVERY_MS = 600_000
/** Until it is made. */
const BEING_MADE_EVERY_MS = 3_000
/** Until the Runtime has begun to count. */
const BEGINNING_EVERY_MS = 5_000
const WAITS_MS = 30_000

export interface UseProps extends Pick<ConsolePageProps, 'area' | 'me'> {
  /** What stands around the report: what has to be known first, and the limits. */
  around(parts: { report: ReactNode; cards: ReactNode; /** Its question waits for the report: what stands below it would move. */ last: ReactNode }): ReactNode
}

/** The area has these reports since a moment ago, and the Runtime looks once a minute what it has to count: nothing is wrong, and nobody has to press anything. */
function Beginning({ error, ask }: { error: unknown; ask: () => Promise<void> }) {
  const { t } = useTexts()
  const { answers } = useConsole()
  // the page speaks about it, and has not to say that a part of it is missing
  useLayoutEffect(() => answers.says(error, true), [answers, error])
  useEffect(() => {
    const timer = setInterval(() => void (document.visibilityState === 'visible' && ask()), BEGINNING_EVERY_MS)
    return () => clearInterval(timer)
  }, [ask])
  return (
    <Said isAnswer>
      <Notice title={t('usage.beginning')} data-not-yet="">
        {t('usage.beginning.more')}
      </Notice>
    </Said>
  )
}

export function Use({ area, me, around }: UseProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address, memory } = useConsole()
  usePlace()
  const wanted = askedOf(address.query())
  // an address from somebody who may see the people of this area
  const isClosed = namesPeople(wanted) && !maySeePeople(area)
  const asked: Asked = isClosed ? { ...wanted, by: wanted.by === 'person' ? 'agent' : wanted.by, then: wanted.by === 'person' || wanted.then === 'person' ? null : wanted.then } : wanted
  const chosen = asked.columns ?? columnsOf(memory.get('useColumns'))
  const days = daysAsked(asked.time)
  const query = { ...days, beside: asked.beside, by: asked.by, ...(asked.then !== null && { then: asked.then }), columns: columnsToAsk(chosen, asked.by) }
  const key = queryOf({ ...asked, columns: null })
  /** It took so long that it was made while the page waited. */
  const long = useRef<string | null>(null)
  const known: Shown<Answer<'usage.report'>> = useAnswer('usage.report', { params: { area: area.id }, query }, {
    timeoutMs: WAITS_MS, waits: isClosed || days === null,
    every: (last) => (!last ? EVERY_MS : isBeingMade(last) ? BEING_MADE_EVERY_MS : last.days.to < last.today ? OVER_EVERY_MS : long.current === key ? LONG_EVERY_MS : EVERY_MS),
  })
  const { data } = known
  const report = data && !isBeingMade(data) ? data : null
  if (data && isBeingMade(data)) long.current = key
  // what is chosen stays above the table while the next answer is on its way
  const last = useRef<Report | null>(null)
  if (report) last.current = report
  const about = report ?? last.current
  const columns = columnsShown(chosen, about?.hasSaves ?? false)
  const stops = useStops(area.id)
  const box = useRef<HTMLHeadingElement>(null)
  const time = timeIn(texts, asked.time)
  useHeard(() => (report ? t('usage.shown', { time, by: groupedIn(texts, asked), amount: dollarsIn(language, report.total.costUsd) }) : null), { when: key })
  const go = (more: Partial<Asked>): void => address.go(`${areaPath(area.id, 'cost')}?${queryOf({ ...wanted, ...(isClosed && { by: asked.by, then: asked.then }), ...more })}`)
  const choose = (next: readonly Column[] | null): void => {
    memory.set('useColumns', next?.join() ?? '')
    go({ columns: next })
  }
  return (
    <Page
      title={t('usage.title')}
      actions={
        <div className="flex flex-wrap gap-2">
          <SaveUse area={area.id} query={query} columns={columns} report={!isClosed && report?.isComplete && report.lines.some(isUsed) ? report : null} isLong={long.current === key} />
          <Button onClick={() => box.current?.focus()}>{t('usage.programs')}</Button>
          {maySetStops(area.roles) && (
            <span data-tour-at="stop" className="inline-flex">
              <StopButton area={area.id} me={me} targets={[{ covers: 'area', id: null, name: t('agents.stop.covers.area', { name: area.name }), openRuns: null }]} stops={stops} onStopped={() => void stops.refresh()} />
            </span>
          )}
        </div>
      }
    >
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('usage.what')}</p>
      <UseBar area={area} asked={asked} isClosed={isClosed} about={about} columns={columns} go={go} onColumns={choose} />
      {around({
        report: isClosed ? (
          <Notice>{t('usage.people.closed')}</Notice>
        ) : days === null ? (
          <Notice>{t('usage.days.choose')}</Notice>
        ) : known.error?.code === 'not_found' && known.error.reason === 'too_old' ? (
          <Notice title={t('usage.gone.days')}>{t('usage.gone.days.more')}</Notice>
        ) : known.error?.reason === 'still_counting' ? (
          <Beginning error={known.error} ask={known.refresh} />
        ) : (
          <KnownPart known={known}>
            {data && isBeingMade(data) && (
              <Said>
                <Notice title={t('usage.being')} data-not-yet="">
                  {t('usage.being.more')}
                </Notice>
              </Said>
            )}
            {report && (
              <div data-tour-at="spent" className="space-y-4">
                <BeforeTable area={area} asked={asked} columns={columns} report={report} />
                {report.lines.some(isUsed) ? (
                  <UseTable key={key} area={area} asked={asked} columns={columns} report={report} />
                ) : (
                  <Notice title={t('usage.none')}>{t(report.days.to < report.today ? 'usage.none.over' : 'usage.none.now')}</Notice>
                )}
                <Notes area={area.id} asked={asked} columns={columns} report={report} />
              </div>
            )}
          </KnownPart>
        ),
        cards: (
          <>
            <PlannedCard area={area} me={me} asked={asked} columns={chosen} />
            <ForPrograms area={area} heading={box} asked={asked} />
          </>
        ),
        last: report && <BesideRuns area={area} from={report.days.from} to={report.days.to} />,
      })}
    </Page>
  )
}

interface OfReport {
  asked: Asked
  columns: readonly Column[]
  report: Report
}

/** What somebody has to know before they read the numbers. */
function BeforeTable({ area, asked, columns, report }: OfReport & Pick<ConsolePageProps, 'area'>) {
  const texts = useTexts()
  const { t, language } = texts
  const { by, then } = asked
  const { lines, total, people, isCut, isComplete, beside, days, keptFrom, hasSaves } = report
  const mayChange = area.features?.includes('settings') && maySee({ needs: 'settings.set' }, area.roles)
  const toSettings = mayChange && (
    <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
      {t('usage.noCentres.to')}
    </Link>
  )
  const isWithoutCentres = by === 'cost_centre' && lines.length > 0 && lines.every(({ about }) => about.by === 'cost_centre' && about.costCentre === '')
  return (
    <>
      <p className="text-label text-secondary">
        {beside?.isKnown ? t('usage.beside.days', { days: daysIn(language, days), beside: daysIn(language, beside.days) }) : daysIn(language, days)}
        {beside && !beside.isKnown && <span className="block">{t('usage.beside.unknown', { days: daysIn(language, beside.days) })}</span>}
      </p>
      {!isComplete && <Notice title={t('usage.counts')}>{t('usage.counts.more')}</Notice>}
      {isCut && <Notice>{t('usage.cut', { day: dayIn(language, keptFrom) })}</Notice>}
      {total.callsWithoutPrice > 0 && (
        <Notice kind="bad" title={t('agents.cost.noPrice', { count: total.callsWithoutPrice })}>
          {t('agents.cost.noPrice.more')}
        </Notice>
      )}
      {(by === 'person' || then === 'person') && people === 'off' && <Notice>{t('usage.people.off')}</Notice>}
      {isWithoutCentres && (
        <Notice>
          {t(mayChange ? 'usage.noCentres.you' : 'usage.noCentres')} {toSettings}
        </Notice>
      )}
      {columns.includes('time_saved') && !hasSaves && (
        <Notice>
          {t('usage.noSaves')} {toSettings}
        </Notice>
      )}
    </>
  )
}

/** What the numbers are, and where more of them are. */
function Notes({ area, asked: { by, then }, columns, report }: OfReport & { area: string }) {
  const { t, language } = useTexts()
  const { lines, more, total, days, thinkingSince, timeZone, keptFrom } = report
  const all = lines.flatMap((line) => [line, ...line.lines])
  const hasRuns = columns.includes('runs')
  const missing = more + lines.reduce((sum, line) => sum + line.more, 0)
  const isMonth = days.from.endsWith('-01') && days.from.slice(0, 7) === days.to.slice(0, 7)
  const isTwice = (within: ReadonlyArray<{ runs: number | null }>, whole: number | null): boolean => whole !== null && within.reduce((sum, { runs }) => sum + (runs ?? 0), 0) > whole
  const notes = [
    missing > 0 && t('usage.more', { count: missing }),
    hasRuns && all.some(({ runs }) => runs === null) && t('usage.runs.unknown'),
    hasRuns && (isTwice(lines, total.runs) || lines.some((line) => isTwice(line.lines, line.runs))) && t('usage.runsOfBoth'),
    hasRuns && t('usage.runs.more'),
    hasRuns && isMonth && t('usage.runs.month'),
    columns.includes('tokens_thinking') && thinkingSince !== null && thinkingSince > days.from && t('usage.thinking', { day: dayIn(language, thinkingSince) }),
    t('usage.counted'), t('usage.zone', { zone: timeZone }), t('usage.kept', { day: dayIn(language, keptFrom) }),
  ].filter((note) => note !== false)
  return (
    <p className="max-w-4xl text-label text-secondary">
      {notes.join(' ')}{' '}
      <Link to={`${areaPath(area, 'cost')}?days=30`} className="underline underline-offset-2">
        {t('usage.toDays')}
      </Link>{' '}
      <ToBill area={area} />
    </p>
  )
}
