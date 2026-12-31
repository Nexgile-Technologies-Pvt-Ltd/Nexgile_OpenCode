/** The runs of a round, the lowest mark first, with what each judge said and why. Usually only those that a judge did not find good. */
import { type ReactNode, useEffect, useId } from 'react'
import { MakeTestButton, useMakeTest } from '../../case-tests/use-make-test.tsx'
import { testPath } from '../../case-tests/words.ts'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { caseInWords } from '../../runs/name.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { Reason } from '../pages/LowRuns.tsx'
import { ToPlace } from '../pages/ToPlace.tsx'
import { hiddenText, HIGHEST, isLowResult, problemText, resultText, scoreIn, worstFirst } from '../words.ts'
import type { Round } from './words.ts'

type JudgedInRound = Answer<'quality_rounds.runs'>['runs'][number]
const ON_A_PAGE = 20

interface RoundRunsProps {
  area: AreaOfMe
  round: Round
  /** Changes with each mark that comes. */
  moment: string
  zone: string | undefined
  /** `runs=all`, `judge`, `reason` and `after` of the address. */
  asked: URLSearchParams
  pathOf(more: Record<string, string>): string
  mayMakeTests: boolean
}

export function RoundRuns({ area, round, moment, zone, asked, pathOf, mayMakeTests }: RoundRunsProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const id = useId()
  const [judge, reason, after] = [asked.get('judge'), asked.get('reason'), asked.get('after')]
  const isAll = asked.get('runs') === 'all' && judge === null && reason === null
  const known = useAnswer(
    'quality_rounds.runs',
    { params: { area: area.id, round: round.id }, query: { ...(!isAll && { low: 'true' }), ...(judge !== null && { judge }), ...(reason !== null && { reason }), ...(after !== null && { after }), limit: ON_A_PAGE } },
    { every: 30_000 },
  )
  const { data, refresh, at } = known
  useEffect(() => {
    void refresh()
  }, [moment])
  const making = useMakeTest({
    area: area.id, at, refresh, testOf: (run) => data?.runs.find((one) => one.run === run)?.caseTest?.id ?? null,
    onMade(test) {
      void refresh()
      address.go(testPath(area.id, test))
    },
  })
  const runs = data?.runs ?? []
  const hasTests = mayMakeTests && runs.some(({ caseTest, mayMakeTest }) => caseTest !== null || mayMakeTest)
  const isNarrow = judge !== null || reason !== null
  const title = judge !== null ? round.judges.find((one) => one.id === judge)?.title : undefined
  useHeard(() => (data ? t('rounds.heard.runs', { count: runs.length }) : null), { when: `${isAll} ${judge} ${reason} ${after}` })
  const hidden = runs.find(({ words }) => words === 'hidden')
  const kept = { ...(isAll && { runs: 'all' }), ...(judge !== null && { judge }), ...(reason !== null && { reason }) }
  return (
    <section aria-labelledby={id} data-round-runs className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold wrap-anywhere">
          {t(isAll ? 'rounds.list.all' : title !== undefined ? 'rounds.list.judge' : reason !== null ? 'rounds.list.reason' : 'rounds.list.low', { judge: title === undefined ? '' : visible(title) })}
        </h2>
        <p className="flex flex-wrap gap-x-4 text-label">
          {isNarrow && <Link to={pathOf({})} className={WAY}>{t('rounds.list.show.low')}</Link>}
          {!isNarrow && <Link to={pathOf(isAll ? {} : { runs: 'all' })} className={WAY}>{t(isAll ? 'rounds.list.show.low' : 'rounds.list.show.all')}</Link>}
        </p>
      </div>
      <KnownPart known={known} isSecond>
        {data && (runs.length === 0 ? (
          <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{t(after !== null ? 'rounds.list.none.further' : round.state === 'working' && round.judged === 0 ? 'rounds.marks.notYet' : 'rounds.list.none')}</p>
        ) : (
          <>
            {hidden && <p className="mb-2 text-label text-secondary">{hiddenText(texts, hidden.words)}</p>}
            <Table
              label={t('rounds.list.low')} look="few"
              columns={[{ id: 'run', name: t('quality.one.run'), className: 'w-1/4' }, { id: 'mark', name: t('rounds.list.mark'), className: 'w-20' }, { id: 'judges', name: t('quality.runs.why') }, ...(hasTests ? [{ id: 'test', name: t('caseTests.column'), className: 'w-32' }] : [])]}
            >
              {runs.map((run) => (
                <OneRun
                  key={`${run.run} ${run.agent}`} area={area.id} run={run} zone={zone} isAll={isAll} hasAgents={round.agents.length > 1}
                  test={hasTests && <MakeTestButton name={visible(caseInWords(t, run, run.message !== null))} run={run.run} caseTest={run.caseTest} may={run.mayMakeTest} making={making} pathOf={(test) => testPath(area.id, test)} />}
                />
              ))}
            </Table>
            {making.failure !== null && <div role="alert" className="mt-2">{making.failure}</div>}
          </>
        ))}
        <ListPages
          label={t('rounds.list.pages')}
          back={after !== null ? { text: t('rounds.list.first'), go: () => address.go(pathOf(kept)) } : null}
          on={data?.next ? { text: t('rounds.list.next'), go: () => address.go(pathOf({ ...kept, after: data.next! })) } : null}
        />
      </KnownPart>
    </section>
  )
}

const WAY = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'

function OneRun({ area, run, zone, isAll, hasAgents, test }: { area: string; run: JudgedInRound; zone: string | undefined; isAll: boolean; hasAgents: boolean; test: ReactNode }) {
  const texts = useTexts()
  const { t, language } = texts
  const judges = worstFirst(run.judges)
  const low = judges.filter(isLowResult)
  const lines = isAll || low.length === 0 ? judges : low
  return (
    <Row data-run={run.run}>
      <RowName>
        <Link to={run.conversation !== null ? areaPath(area, 'conversations', run.conversation) : areaPath(area, 'runs', run.run)} className="font-medium underline underline-offset-2"><bdi>{visible(caseInWords(t, run, run.message !== null))}</bdi></Link>
        <span className="block text-secondary">{[...(hasAgents ? [visible(run.agentTitle ?? run.agent)] : []), momentIn(language, Date.parse(run.endedAt), zone), visible(run.version)].join(' · ')}</span>
      </RowName>
      <Cell of="mark" className="tabular-nums">
        {run.score === null ? <span className="text-secondary">–</span> : <><strong className="font-semibold">{scoreIn(language, run.score)}</strong> <span className="text-secondary">{t('quality.card.of', { most: HIGHEST })}</span></>}
        {run.severity !== null && <span className="block"><SeverityMark severity={run.severity} /></span>}
      </Cell>
      <Cell>
        {lines.length === 0 ? (
          <span className="text-secondary">{t(run.state === 'waits' ? 'quality.runs.waits' : run.state === 'left' ? 'rounds.list.left' : 'quality.runs.notJudged')}{run.problem !== null && ` ${problemText(texts, run.problem)}`}</span>
        ) : (
          <ul className="space-y-1.5">
            {lines.map((judge) => (
              <li key={judge.id}>
                {visible(judge.title)}: <span className="font-medium">{resultText(texts, judge)}</span>{judge.severity !== null && <> <SeverityMark severity={judge.severity} /></>}
                {(run.words !== 'hidden' || judge.pointsAt) && <span className="block text-secondary">{run.words !== 'hidden' && <Reason judge={judge} words={run.words} />} <ToPlace area={area} run={run.run} at={judge.pointsAt} /></span>}
              </li>
            ))}
          </ul>
        )}
      </Cell>
      {test !== false && <Cell of="test">{test}</Cell>}
    </Row>
  )
}
