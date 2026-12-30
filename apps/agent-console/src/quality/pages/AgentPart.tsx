/** One agent below the cards: its score by day with the releases, its runs with a low score, and what each judge and people say. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { CaseTestPart } from '../../case-tests/pages/CaseTest.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { dayIn, shortDayIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type AgentScore, type CaseTestsAre, HIGHEST, problemText, type ScoreDays, scoreIn, warningText } from '../words.ts'
import { LowRuns, RUNS_HEADING } from './LowRuns.tsx'
import { dayText, Gaps, ScoreChart } from './ScoreChart.tsx'
import { Versions } from './Versions.tsx'

/** So many days a person can choose. The first one is what the page shows. */
export const PERIODS = [14, 30, 90] as const

export interface AgentPartProps {
  area: AreaOfMe
  me: { id: string }
  /** Whether a test can be made out of a run here. */
  caseTests: CaseTestsAre
  agent: AgentScore
  name: string
  asked: URLSearchParams
  pathOf(more: Record<string, string>): string
  /** Set by a press on a card: then this part comes into view. */
  isPressed: { current: boolean }
}

export function AgentPart({ area, me, caseTests, agent, name, asked, pathOf, isPressed }: AgentPartProps) {
  const { address } = useConsole()
  const texts = useTexts()
  const { t } = texts
  const part = useRef<HTMLElement>(null)
  const days = PERIODS.find((one) => String(one) === asked.get('days')) ?? PERIODS[0]
  const known = useAnswer('quality.days', { params: { area: area.id }, query: { package: agent.package, agent: agent.agent, days } })
  const { data } = known
  const title = t('quality.byDay', { agent: name })
  useHeard(() => (data ? t('quality.shown', { agent: name, days }) : null), { when: `${agent.package}/${agent.agent} ${days}` })
  useEffect(() => {
    if (!isPressed.current) return
    isPressed.current = false
    part.current?.scrollIntoView({ block: 'nearest' })
    // with each answer: a press on the card that is shown already counts too
  })
  // these stay in the address when somebody goes from one part to the other
  const kept: Record<string, string> = days === PERIODS[0] ? {} : { days: String(days) }
  const test = asked.get('test')
  /** The keyboard goes to the test that somebody has just made or opened. */
  const isNew = useRef(false)
  /** How often something became of a test, so that the list asks anew. */
  const [changes, setChanges] = useState(0)
  const testAt = (id: string | null): string => {
    const [runs, order, before] = [asked.get('runs'), asked.get('order'), asked.get('before')]
    return pathOf({ ...kept, ...(runs !== null && { runs }), ...(order !== null && { order }), ...(before !== null && { before }), ...(id !== null && { test: id }) })
  }
  return (
    <>
      <section ref={part} aria-labelledby="quality-days" data-tour-at="days" className="scroll-mt-4 rounded-lg border bg-paper px-4 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <h2 id="quality-days" className="min-w-0 text-label-lg font-semibold wrap-anywhere">
            {title}
          </h2>
          <ul className="flex flex-wrap gap-1 empty:hidden">
            {data &&
              agent.warnings.map((warning) => (
                <li key={warning.why} className="rounded-full bg-info-tint px-2.5 py-0.5 text-label font-medium text-info">
                  {warningText(texts, warning, data.days)}
                </li>
              ))}
          </ul>
        </div>
        <nav aria-label={t('quality.periods')} className="mt-1 mb-2 flex flex-wrap gap-x-4 text-label">
          {PERIODS.map((one) => (
            <Link key={one} to={pathOf(one === PERIODS[0] ? {} : { days: String(one) })} aria-current={one === days ? 'true' : undefined} className={`inline-flex min-h-8 items-center underline-offset-4 pointer-coarse:min-h-11 ${one === days ? 'font-semibold underline' : 'text-secondary hover:underline'}`}>
              {t('quality.period', { count: one })}
            </Link>
          ))}
        </nav>
        <KnownPart known={known} isSecond>
          {data && (
            <>
              <Newest area={area} agent={agent} />
              <Versions key={`${agent.package}/${agent.agent} ${days}`} data={data} />
              <ScoreChart key={`${agent.package}/${agent.agent}`} data={data} />
              <Gaps days={data.days} />
              <DayTable data={data} />
            </>
          )}
        </KnownPart>
      </section>
      {/* the test stands beside the runs, and what the judges say goes below them then */}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:grid-rows-[auto_1fr]">
        <LowRuns area={area} agent={agent} caseTests={caseTests} asked={asked} changes={changes} open={test} testAt={testAt} onOpen={() => (isNew.current = true)} pathOf={(more) => pathOf({ ...kept, ...more })} />
        {test !== null && (
          <CaseTestPart
            key={test} area={area} me={me} test={test} isNew={isNew} onChanged={() => setChanges((count) => count + 1)}
            onGone={() => {
              setChanges((count) => count + 1)
              address.go(testAt(null))
              document.getElementById(RUNS_HEADING)?.focus()
            }}
          />
        )}
        {data && (data.judges.length > 0 || data.people.good + data.people.bad > 0) && <Opinions data={data} />}
      </div>
    </>
  )
}

/** The newest day, as long as it is not judged to its end, and what somebody can do about it. */
function Newest({ area, agent: { newest } }: Pick<AgentPartProps, 'area' | 'agent'>) {
  const texts = useTexts()
  const { t, language } = texts
  if (newest === null) return null
  const { day, chosen, waits, leftOut, noResult, problem } = newest
  const left = leftOut + noResult
  if (waits + left === 0) return null
  // the judges are at work, and that is no news
  if (problem === null && left === 0) return <p className="mb-2 text-label text-secondary">{t('quality.newest.waits', { count: waits, day: shortDayIn(language, day) })}</p>
  const page = problem === 'no_judge' || problem === 'judge_away' || problem === 'no_price' ? { needs: 'models.list', feature: 'models', path: 'models', text: 'problems.to.models' } as const : null
  return (
    <div className="mb-3">
      <Notice title={t(waits > 0 ? 'quality.newest.stuck' : 'quality.newest.left', { count: waits > 0 ? waits : left, chosen, day: shortDayIn(language, day) })}>
        <p>
          {problemText(texts, problem)}{' '}
          {page && area.features?.includes(page.feature) && maySee(page, area.roles) && (
            <Link to={areaPath(area.id, page.path)} className="underline underline-offset-2">
              {t(page.text)}
            </Link>
          )}
        </p>
      </Notice>
    </div>
  )
}

const NUMBER = 'px-3 py-2 text-end align-top'

/** Everything that the chart shows, in words. The newest day first. */
function DayTable({ data: { days, releases } }: { data: ScoreDays }) {
  const texts = useTexts()
  const { t, language } = texts
  if (days.length === 0) return null
  return (
    <details className="mt-3 text-label">
      <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('quality.table')}</summary>
      <div className="mt-2 overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label={t('quality.table')}>
        <table className="w-full min-w-lg border-collapse tabular-nums">
          <thead className="text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-normal">{t('quality.table.day')}</th>
              <th scope="col" className={`${NUMBER} font-normal`}>{t('quality.table.score')}</th>
              <th scope="col" className="px-3 py-2 text-start font-normal">{t('quality.table.judged')}</th>
              <th scope="col" className="px-3 py-2 text-start font-normal">{t('quality.table.releases')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle border-t border-subtle">
            {days.toReversed().map((day) => (
              <tr key={day.day}>
                <th scope="row" className="px-3 py-2 text-start align-top font-normal whitespace-nowrap">{dayIn(language, day.day)}</th>
                <td className={NUMBER}>{day.average === null ? '–' : scoreIn(language, day.average)}</td>
                <td className="px-3 py-2 align-top">
                  {dayText(texts, day)}
                  {day.critical > 0 && <span className="block font-medium text-destructive">{t('quality.judges.critical', { count: day.critical })}</span>}
                  {day.warned !== null && <span className="block font-medium">{t('quality.day.warned')}</span>}
                </td>
                <td className="px-3 py-2 align-top wrap-anywhere">
                  {day.versions.map(({ version, average }) => (
                    <span key={version} className="block">
                      {average === null || day.versions.length < 2 ? visible(version) : t('quality.table.version', { version: visible(version), score: scoreIn(language, average) })}
                      {releases.some((one) => one.day === day.day && one.version === version) && <span className="text-secondary"> · {t('quality.table.new')}</span>}
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/** What each judge says, and what people say beside it. They are never put into one number. */
function Opinions({ data: { judges, people, from, to } }: { data: ScoreDays }) {
  const texts = useTexts()
  const { t, language } = texts
  const { good, bad, compared, agreed } = people
  const share = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(compared === 0 ? 0 : agreed / compared)
  return (
    <div className="min-w-0 space-y-6">
      {judges.length > 0 && (
        <Opinion id="quality-judges" title={t('quality.judges')}>
          <ul className="divide-y divide-subtle rounded-lg border bg-paper text-label">
            {judges.toSorted((a, b) => b.critical - a.critical).map(({ id, title, average, judged, low, critical, noResult, problem }) => (
              <li key={id} className="flex items-baseline justify-between gap-4 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block font-medium wrap-anywhere">{visible(title)}</span>
                  {critical > 0 && <span className="block font-medium text-destructive">{t('quality.judges.critical', { count: critical })}</span>}
                  {judged > 0 && <span className="block text-secondary">{t('quality.judges.low', { count: judged, low })}</span>}
                  {noResult > 0 && <span className="block text-secondary">{t('quality.judges.noResult', { count: noResult, why: problemText(texts, problem) })}</span>}
                </span>
                {average === null ? <span className="shrink-0 text-secondary">{t('quality.card.none')}</span> : (
                  <span className="shrink-0 tabular-nums">
                    <span className="font-semibold">{scoreIn(language, average)}</span> <span className="text-secondary">{t('quality.card.of', { most: HIGHEST })}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Opinion>
      )}
      <Opinion id="quality-people" title={t('quality.people')}>
        <div className="space-y-1 rounded-lg border bg-paper px-4 py-3 text-label">
          {good + bad === 0 ? (
            <p>{t('quality.people.none')}</p>
          ) : (
            <>
              <p className="font-medium">{t('quality.people.marks', { good, bad })}</p>
              <p>{compared === 0 ? t('quality.people.notCompared') : t('quality.people.compared', { count: compared, agreed, share })}</p>
              {compared >= 5 && agreed / compared < 0.7 && <p>{t('quality.people.apart')}</p>}
            </>
          )}
        </div>
      </Opinion>
      <p className="text-label text-secondary">{t('quality.opinions.of', { from: dayIn(language, from), to: dayIn(language, to) })}</p>
    </div>
  )
}

const Opinion = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section aria-labelledby={id}>
    <h2 id={id} className="mb-2 text-label-lg font-semibold">
      {title}
    </h2>
    {children}
  </section>
)
