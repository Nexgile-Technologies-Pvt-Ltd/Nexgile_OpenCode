/** The runs that were judged, the newest first, with what each judge said and why. Usually only those that a judge did not find good. */
import type { ReactNode } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { nameOfRun } from '../../runs/name.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { shortDayIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type AgentScore, hiddenText, isLowResult, type JudgedRun, problemText, resultText } from '../words.ts'

const RUNS_ON_A_PAGE = 20

export interface LowRunsProps {
  area: AreaOfMe
  agent: AgentScore
  /** Of the address: `?runs=all` and `?before=…`. */
  asked: URLSearchParams
  /** The address of this agent with these things in it. */
  pathOf(more: Record<string, string>): string
}

export function LowRuns({ area, agent: { package: name, agent, setting }, asked, pathOf }: LowRunsProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const isAll = asked.get('runs') === 'all'
  const before = asked.get('before') ?? undefined
  const known = useAnswer('quality.runs', { params: { area: area.id }, query: { package: name, agent, low: isAll ? 'false' : 'true', before, limit: RUNS_ON_A_PAGE } })
  const { data } = known
  const shown: Record<string, string> = isAll ? { runs: 'all' } : {}
  useHeard(() => (data ? t(isAll ? 'quality.runs.shown.all' : 'quality.runs.shown.low', { count: data.runs.length }) : null), { when: `${isAll} ${before ?? ''}` })
  return (
    <section aria-labelledby="quality-runs" className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="quality-runs" className="text-label-lg font-semibold">
          {t(isAll ? 'quality.runs.all' : 'quality.runs.low')}
        </h2>
        <Link to={pathOf(isAll ? {} : { runs: 'all' })} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
          {t(isAll ? 'quality.runs.show.low' : 'quality.runs.show.all')}
        </Link>
      </div>
      <KnownPart known={known} isSecond>
        {data &&
          (data.runs.length === 0 ? (
            <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{t(before !== undefined ? 'quality.runs.none.older' : isAll || setting === null ? 'quality.runs.none' : 'quality.runs.none.low')}</p>
          ) : (
            <>
              <Words runs={data.runs} />
              {/* a phone is too narrow for three columns: they stand below each other there, and the roles say that it is a table all the same */}
              <div className="overflow-hidden rounded-lg border bg-paper">
                <table role="table" aria-labelledby="quality-runs" className="w-full table-fixed border-collapse text-start text-label max-sm:block">
                  <thead role="rowgroup" className="max-sm:sr-only">
                    <tr role="row" className="text-secondary">
                      <Head className="sm:w-3/10">{t('quality.runs.run')}</Head>
                      <Head className="sm:w-3/10">{t('quality.runs.judge')}</Head>
                      <Head>{t('quality.runs.why')}</Head>
                    </tr>
                  </thead>
                  {data.runs.map((run) => (
                    <OneRun key={run.run} area={area.id} run={run} isAll={isAll} />
                  ))}
                </table>
              </div>
            </>
          ))}
        <ListPages
          label={t('quality.runs.pages')}
          back={before !== undefined ? { text: t('quality.runs.newest'), go: () => address.go(pathOf(shown)) } : null}
          on={data?.next ? { text: t('quality.runs.older'), go: () => address.go(pathOf({ ...shown, before: data.next! })) } : null}
        />
      </KnownPart>
    </section>
  )
}

const Head = ({ className = '', children }: { className?: string; children: ReactNode }) => (
  <th role="columnheader" scope="col" className={`px-3 py-2 text-start font-normal ${className}`}>
    {children}
  </th>
)

/** Who does not read the words is told so once, and not at each run. */
function Words({ runs }: { runs: readonly JudgedRun[] }) {
  const texts = useTexts()
  const hidden = runs.find(({ words }) => words === 'hidden')
  return hidden ? <p className="mb-2 text-label text-secondary">{hiddenText(texts, hidden.words)}</p> : null
}

/** Each judge has a line. In the list of low scores only those that did not find it good. */
function OneRun({ area, run, isAll }: { area: string; run: JudgedRun; isAll: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const low = run.judges.filter(isLowResult)
  const lines = isAll || low.length === 0 ? run.judges : low
  const count = Math.max(1, lines.length)
  return (
    <tbody role="rowgroup" data-run={run.run} className="border-t border-subtle max-sm:block max-sm:space-y-2 max-sm:px-3 max-sm:py-3">
      {Array.from({ length: count }, (_, index) => {
        const judge = lines[index]
        return (
          <tr key={judge?.id ?? ''} role="row" className="align-top max-sm:block">
            {index === 0 && (
              <th role="rowheader" scope="row" rowSpan={count} className={`${CELL} text-start font-normal max-sm:pb-1`}>
                <Link to={areaPath(area, 'runs', run.run)} className="font-medium wrap-anywhere underline underline-offset-2">
                  <bdi>{visible(nameOfRun(run))}</bdi>
                </Link>
                <span className="block text-secondary">
                  {shortDayIn(language, run.day)}
                  {run.why !== 'sample' && ` · ${t(`quality.runs.because.${run.why}`)}`}
                </span>
              </th>
            )}
            <td role="cell" className={`${CELL} wrap-anywhere`}>
              {judge ? (
                <>
                  {visible(judge.title)}: <span className={`font-medium ${judge.result === null ? '' : 'whitespace-nowrap'}`}>{resultText(texts, judge)}</span>
                </>
              ) : (
                <span className="text-secondary">{run.state === 'waits' ? t('quality.runs.waits') : t('quality.runs.notJudged')}</span>
              )}
            </td>
            <td role="cell" className={`${CELL} wrap-anywhere`}>
              {judge ? <Reason judge={judge} words={run.words} /> : run.problem !== null && problemText(texts, run.problem)}
            </td>
          </tr>
        )
      })}
    </tbody>
  )
}
const CELL = 'border-b-0 px-3 py-2.5 max-sm:block max-sm:p-0'

function Reason({ judge, words }: { judge: JudgedRun['judges'][number]; words: JudgedRun['words'] }) {
  const texts = useTexts()
  if (judge.reason !== null) return <bdi>{visible(judge.reason)}</bdi>
  if (words === 'others_data') return <span className="text-secondary">{hiddenText(texts, words)}</span>
  // who sees no words at all reads it above the list, and a program gives no reason
  return words === 'hidden' ? <span aria-hidden className="max-sm:hidden">–</span> : <span className="text-secondary">{texts.t(judge.model === null ? 'quality.words.program' : 'quality.words.none')}</span>
}
