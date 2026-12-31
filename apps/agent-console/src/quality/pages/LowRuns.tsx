/**
 * The runs, answers, conversations or calls that were judged, with what each judge said and why. Usually only those that a judge did not find good, and the worst of them first. A press on
 * a reason beside the list, or on a tool above it, leaves only what is meant (EVA-3).
 */
import { type ReactNode, useEffect } from 'react'
import { type MakeTest, MakeTestButton, useMakeTest } from '../../case-tests/use-make-test.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { caseInWords } from '../../runs/name.ts'
import { runLinePath } from '../../runs/ways.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { shortDayIn } from '../../ui/time.ts'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { nounsOf, type Only, type WorkKind } from '../kinds.ts'
import { type AgentScore, type CaseTestsAre, hiddenText, isLowResult, type JudgedRun, problemText, resultText, worstFirst } from '../words.ts'
import type { ReasonAsked } from './Reasons.tsx'
import { ToPlace } from './ToPlace.tsx'

const RUNS_ON_A_PAGE = 20
export const RUNS_HEADING = 'quality-runs'

export interface LowRunsProps {
  area: AreaOfMe
  kind: WorkKind
  agent: AgentScore
  /** What the list is narrowed to. */
  tool: string | null
  only: Only | undefined
  reason: ReasonAsked | null
  /** Of the address: `?runs=all`, `?order=newest` and `?before=…`. */
  asked: URLSearchParams
  /** The address of this agent with these things in it. */
  pathOf(more: Record<string, string>): string
  /** The same without the reason. */
  allPath: string
  /** Whether a test can be made out of a run here. */
  caseTests: CaseTestsAre
  /** The test that stands beside the list. */
  open: string | null
  /** How often something became of a test. */
  changes: number
  /** The address of this list with a test beside it. */
  testAt(test: string): string
  /** Somebody has pressed something that brings a test. */
  onOpen(): void
}

export function LowRuns({ area, kind, agent: { package: name, agent, setting }, tool, only, reason, asked, pathOf, allPath, caseTests, open, changes, testAt, onOpen }: LowRunsProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const isAll = asked.get('runs') === 'all'
  const before = asked.get('before') ?? undefined
  /** What is critical stands first, unless somebody wants the newest ones. All runs that were judged stand by their days. */
  const isWorst = !isAll && asked.get('order') !== 'newest'
  const known = useAnswer('quality.runs', { params: { area: area.id }, query: { package: name, agent, kind, ...(tool !== null && { tool }), ...(only && { only }), ...(reason && { judge: reason.judge, ...(reason.result !== null && { result: Number(reason.result) }) }), low: isAll ? 'false' : 'true', order: isWorst ? 'worst' : 'newest', before, limit: RUNS_ON_A_PAGE } })
  const { data, refresh, at } = known
  useEffect(() => {
    if (changes > 0) void refresh()
  }, [changes])
  const making = useMakeTest({
    area: area.id, at, refresh, testOf: (run) => data?.runs.find((one) => one.run === run)?.caseTest?.id ?? null,
    onMade(test) {
      void refresh()
      onOpen()
      address.go(testAt(test))
    },
  })
  const mayMake = maySee({ needs: 'case_tests.make' }, area.roles)
  // a column that is empty in every line is none
  const hasTests = data?.runs.some(({ caseTest, mayMakeTest }) => caseTest !== null || mayMakeTest) ?? false
  const shown: Record<string, string> = isAll ? { runs: 'all' } : isWorst ? {} : { order: 'newest' }
  const nouns = nounsOf(texts, kind)
  useHeard(() => (data ? t(isAll ? 'quality.runs.shown.all' : 'quality.runs.shown.low', { ...nounsOf(texts, kind, data.runs.length), count: data.runs.length }) : null), { when: `${isAll} ${isWorst} ${before ?? ''} ${tool} ${only} ${reason?.judge} ${reason?.result}` })
  return (
    <section aria-labelledby={RUNS_HEADING} data-tour-at="low-runs" className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={RUNS_HEADING} tabIndex={-1} className="text-label-lg font-semibold">
          {t(isAll ? 'quality.runs.all' : 'quality.runs.low', nouns)}
        </h2>
        <p className="flex flex-wrap gap-x-4 text-label">
          {reason && (
            <Link to={allPath} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
              {t('quality.runs.only.every')}
            </Link>
          )}
          {!isAll && (
            <Link to={pathOf(isWorst ? { order: 'newest' } : {})} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
              {t(isWorst ? 'quality.runs.order.newest' : 'quality.runs.order.worst')}
            </Link>
          )}
          <Link to={pathOf(isAll ? {} : { runs: 'all' })} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t(isAll ? 'quality.runs.show.low' : 'quality.runs.show.all')}
          </Link>
        </p>
      </div>
      <KnownPart known={known} isSecond>
        {data &&
          (data.runs.length === 0 ? (
            <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{t(before !== undefined ? (isWorst ? 'quality.runs.none.further' : 'quality.runs.none.older') : reason || only || tool !== null ? 'quality.runs.none.such' : isAll || setting === null ? 'quality.runs.none' : 'quality.runs.none.low', nouns)}</p>
          ) : (
            <>
              <Words runs={data.runs} />
              {mayMake && caseTests !== 'on' && <p className="mb-2 text-label text-secondary">{t(`caseTests.is.${caseTests}`)}</p>}
              {/* where there is no room for three columns, such as on a phone, they stand below each other, and the roles say that it is a table all the same */}
              <div className="@container overflow-hidden rounded-lg border bg-paper">
                <table role="table" aria-labelledby={RUNS_HEADING} className="w-full table-fixed border-collapse text-start text-label @max-xl:block">
                  <thead role="rowgroup" className="@max-xl:sr-only">
                    <tr role="row" className="text-secondary">
                      <Head className={hasTests ? '@xl:w-1/4' : '@xl:w-3/10'}>{t(`quality.one.${kind}`)}</Head>
                      <Head className={hasTests ? '@xl:w-1/4' : '@xl:w-3/10'}>{t('quality.runs.judge')}</Head>
                      <Head>{t('quality.runs.why')}</Head>
                      {hasTests && <Head className="@xl:w-34">{t('caseTests.column')}</Head>}
                    </tr>
                  </thead>
                  {data.runs.map((run) => (
                    <OneRun key={`${run.run} ${run.message} ${run.call?.event}`} area={area.id} run={run} isAll={isAll} tests={hasTests ? { making, open, testAt, onOpen } : null} />
                  ))}
                </table>
              </div>
            </>
          ))}
        <ListPages
          label={t('quality.runs.pages', nouns)}
          back={before !== undefined ? { text: t(isWorst ? 'quality.runs.worst' : 'quality.runs.newest'), go: () => address.go(pathOf(shown)) } : null}
          on={data?.next ? { text: t(isWorst ? 'quality.runs.further' : 'quality.runs.older'), go: () => address.go(pathOf({ ...shown, before: data.next! })) } : null}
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
function OneRun({ area, run, isAll, tests }: { area: string; run: JudgedRun; isAll: boolean; tests: (Pick<LowRunsProps, 'open' | 'testAt' | 'onOpen'> & { making: MakeTest }) | null }) {
  const texts = useTexts()
  const { t, language } = texts
  const judges = worstFirst(run.judges)
  // the case of a conversation has a number that nobody has given it
  const name = caseInWords(t, run, run.message !== null)
  const low = judges.filter(isLowResult)
  const lines = isAll || low.length === 0 ? judges : low
  const count = Math.max(1, lines.length)
  return (
    <tbody role="rowgroup" data-run={run.run} className="border-t border-subtle @max-xl:block @max-xl:space-y-2 @max-xl:px-3 @max-xl:py-3">
      {Array.from({ length: count }, (_, index) => {
        const judge = lines[index]
        return (
          <tr key={judge?.id ?? ''} role="row" className="align-top @max-xl:block">
            {index === 0 && (
              <th role="rowheader" scope="row" rowSpan={count} className={`${CELL} text-start font-normal @max-xl:pb-1`}>
                <Link to={wayTo(area, run)} className="font-medium wrap-anywhere underline underline-offset-2">
                  <bdi>{visible(run.call?.title ?? name)}</bdi>
                </Link>
                {run.call && (
                  <span className="block text-secondary wrap-anywhere">
                    {run.message !== null ? t('quality.runs.call.inTalk') : <bdi>{t('quality.runs.call.in', { run: visible(name) })}</bdi>}
                  </span>
                )}
                <span className="block text-secondary">
                  {[
                    shortDayIn(language, run.day),
                    ...(run.kind === 'talk' && run.message !== null ? [t('quality.runs.messages', { count: run.message })] : []),
                    ...(run.call && run.call.came !== 'done' ? [t(`quality.came.${run.call.came}`)] : []),
                    ...(run.why === 'sample' ? [] : [t(`quality.runs.because.${run.why}`)]),
                    ...(run.goneOn ? [t('quality.runs.goneOn')] : []),
                  ].join(' · ')}
                </span>
              </th>
            )}
            <td role="cell" className={`${CELL} wrap-anywhere`}>
              {judge ? (
                <>
                  {visible(judge.title)}: <span className={`font-medium ${judge.result === null ? '' : 'whitespace-nowrap'}`}>{resultText(texts, judge)}</span>
                  {judge.severity !== null && <> <SeverityMark severity={judge.severity} /></>}
                </>
              ) : (
                <span className="text-secondary">{run.state === 'waits' ? t('quality.runs.waits') : t('quality.runs.notJudged')}</span>
              )}
            </td>
            <td role="cell" className={`${CELL} wrap-anywhere`}>
              {judge ? <><Reason judge={judge} words={run.words} /> <ToPlace area={area} run={run.run} at={judge.pointsAt} /></> : run.problem !== null && problemText(texts, run.problem)}
            </td>
            {index === 0 && tests && (
              <td role="cell" rowSpan={count} className={CELL}>
                <MakeTestButton name={visible(name)} run={run.run} caseTest={run.caseTest} may={run.mayMakeTest} making={tests.making} pathOf={tests.testAt} open={tests.open} onOpen={tests.onOpen} />
              </td>
            )}
          </tr>
        )
      })}
      {tests?.making.run === run.run && tests.making.failure !== null && (
        <tr role="row" className="@max-xl:block">
          <td role="cell" colSpan={4} className={`${CELL} pt-0!`}>
            <div role="alert">{tests.making.failure}</div>
          </td>
        </tr>
      )}
    </tbody>
  )
}
/** A call is a line of its run. Of a conversation the last answer shows what was said before it; whoever had it goes to the conversation itself. */
const wayTo = (area: string, { run, call, conversation }: JudgedRun): string => (call ? runLinePath(area, run, call.event) : conversation !== null ? areaPath(area, 'conversations', conversation) : areaPath(area, 'runs', run))

const CELL = 'border-b-0 px-3 py-2.5 @max-xl:block @max-xl:p-0'

export function Reason({ judge, words }: { judge: JudgedRun['judges'][number]; words: JudgedRun['words'] }) {
  const texts = useTexts()
  if (judge.reason !== null) return <bdi>{visible(judge.reason)}</bdi>
  if (words === 'others_data') return <span className="text-secondary">{hiddenText(texts, words)}</span>
  // who sees no words at all reads it above the list, and a program gives no reason
  return words === 'hidden' ? <span aria-hidden className="@max-xl:hidden">–</span> : <span className="text-secondary">{texts.t(judge.model === null ? 'quality.words.program' : 'quality.words.none')}</span>
}
