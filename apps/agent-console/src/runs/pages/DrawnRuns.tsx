/**
 * `runs/drawn/<file>`: the runs that the lot has fallen on, for whoever audits them (docs/agents/console.md#a-sample-by-lot): which ones, what proves that
 * nobody has chosen them, whether the record of each is as it was written, and all of it as an archive. `runs/drawn/<file>/print/<page>`: on paper.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { addressOf, ApiError, type Answer } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe, ConsolePageProps } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { GuideLink } from '../../ui/GuideLink.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { Cell, type Column, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { filterWords, numberIn } from '../find-words.ts'
import { type Filter, queryOf } from '../filter.ts'
import { nameOfRow } from './RunCell.tsx'
import { StateMark } from './StateMark.tsx'
import { useTimes } from './useTimes.ts'
import type { RunOnPaperProps } from './RunPage.tsx'

type File = Answer<'run_files.get'>
type Drawn = Answer<'run_files.drawn'>['rows'][number]
/** So many of them stand on one page for paper, each with all its runs: a browser prints no thousand pages at once. */
const ON_ONE_PAPER = 25
const LINK = 'inline-flex min-h-9 items-center underline underline-offset-2 pointer-coarse:min-h-11'
const PAPER = { path: 'runs/on-paper', load: async () => (await withLateTexts(import('./RunPage.tsx'), 'agents.stop.covers', 'files', 'inside', 'otherwise.how', 'outside.why', 'runs.asker', 'runs.code', 'runs.content', 'runs.depth', 'runs.fact', 'runs.fit', 'runs.head', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.reads', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.show', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.waits', 'severity')).RunOnPaper }

export interface DrawnRunsProps extends Pick<ConsolePageProps, 'me'> {
  area: AreaOfMe
  file: string
  /** On paper, from 1 on. Null: the list. */
  paper: number | null
}

export function DrawnRuns({ area, me, file: id, paper }: DrawnRunsProps) {
  const { t, language } = useTexts()
  const params = { area: area.id, file: id }
  const file = useAnswer('run_files.get', { params }, { every: 60_000 })
  const isReady = file.data?.state === 'done' && file.data.lot !== null
  const drawn = useAnswer('run_files.drawn', { params }, { waits: !isReady, every: 60_000 })
  const { data } = file
  const lot = data?.lot
  const isGone = file.error instanceof ApiError && file.error.code === 'not_found'
  return (
    <Page
      title={data && lot && data.rows !== null ? t(`runs.lot.page.${data.rowsBy}`, { count: data.rows, of: lot.of ?? 0 }) : t('runs.lot.page')}
      open={lot ? visible(lot.word) : null}
      known={isGone ? { data: null, at: null, error: null } : file}
      above={<p className="mb-2 text-label print:hidden"><Link to={areaPath(area.id, 'runs')} className={LINK}>{t('runs.title')}</Link></p>}
    >
      {isGone ? (
        <Notice title={t('runs.lot.gone')}>{t('runs.lot.gone.more')}</Notice>
      ) : data && !lot ? (
        <Notice>{t('runs.lot.notDrawn')}</Notice>
      ) : data && lot && data.state !== 'done' ? (
        <Notice kind={data.state === 'failed' ? 'bad' : undefined}>{t(data.state === 'failed' ? 'runs.files.failed' : 'runs.lot.isDrawn')}</Notice>
      ) : (
        data && lot && (
          <>
            <Proven area={area.id} file={data} lot={lot} />
            {paper !== null && <p className="mt-4 text-label text-secondary">{t('runs.printed', { who: me.name, at: momentIn(language, file.at ?? 0) })}</p>}
            {drawn.data ? <List area={area} me={me} file={data} rows={drawn.data.rows} paper={paper} /> : drawn.error && <Notice kind="bad">{t('runs.lot.away')}</Notice>}
          </>
        )
      )}
    </Page>
  )
}

/** What somebody else needs to draw the same once more. */
function Proven({ area, file, lot }: { area: string; file: File; lot: NonNullable<File['lot']> }) {
  const texts = useTexts()
  const { t, language } = texts
  const filter: Filter | null = file.filter
  const { timeZone } = useTimes(file.askedAt, file.endsAt ?? undefined)
  // the names of agents, tools and people that the filter has. Until they come, and when they are gone, it says their ids
  const choices = useAnswer('runs.choices', { params: { area }, query: queryOf(filter ? { last: filter.last, from: filter.from, to: filter.to } : {}) }, { waits: filter === null }).data
  const facts: Array<[string, ReactNode]> = [
    ...(filter ? [[t('runs.lot.fact.filter'), filterWords(texts, filter, choices, file.timeZone)] as [string, ReactNode]] : []),
    [t('runs.lot.fact.word'), <bdi className="font-medium">{visible(lot.word)}</bdi>],
    [t('runs.lot.fact.at'), <time dateTime={file.askedAt}>{momentIn(language, Date.parse(file.askedAt))}</time>],
    [t('runs.lot.fact.until'), file.endsAt && <time dateTime={file.endsAt}>{momentIn(language, Date.parse(file.endsAt))}</time>],
    [t('runs.lot.fact.digest', { count: lot.of ?? 0 }), <code className="text-label-sm break-all">{lot.digest}</code>],
  ]
  return (
    <>
      <dl className="grid max-w-3xl gap-y-2 text-label sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
        {facts.map(([name, value]) => (
          <div key={name} className="contents max-sm:block">
            <dt className="text-secondary">{name}</dt>
            <dd className="min-w-0">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 max-w-3xl text-label text-secondary">
        {t('runs.lot.how')} <span className="print:hidden"><GuideLink guide="console#a-sample-by-lot">{t('runs.lot.how.more')}</GuideLink></span>
      </p>
      <p className="mt-3 max-w-3xl text-label text-secondary">{t('runs.head.zone', { zone: timeZone })}</p>
      {lot.of !== null && lot.of > 0 && lot.of < lot.count && <p className="mt-3 max-w-3xl text-label">{t('runs.lot.all', { count: lot.of })}</p>}
    </>
  )
}

type Result = 'good' | 'bad' | 'newer' | 'away'
/** The words for what a check has found: the worst of the runs of a row. */
const WORST: readonly Result[] = ['bad', 'away', 'newer', 'good']

function List({ area, me, file, rows, paper }: Pick<DrawnRunsProps, 'area' | 'me' | 'paper'> & { file: File; rows: readonly Drawn[] }) {
  const { t, language } = useTexts()
  const { client, address } = useConsole()
  const params = { area: area.id, file: file.id }
  const [results, setResults] = useState<ReadonlyMap<string, Result>>(new Map())
  const [isChecking, setChecking] = useState(false)
  const isHere = useRef(true)
  useEffect(() => () => void (isHere.current = false), [])
  const runs = rows.flatMap((row) => row.runs)
  const check = async (): Promise<void> => {
    if (isChecking) return
    setChecking(true)
    const found = new Map<string, Result>()
    setResults(found)
    // one after the other: the Runtime reads every event of each
    for (const run of runs) {
      const result = await client('runs.check', { params: { area: area.id, run } }).then(({ problem }): Result => (problem === null ? 'good' : problem.code === 'newer' ? 'newer' : 'bad'), (): Result => 'away')
      if (!isHere.current) return
      found.set(run, result)
      setResults(new Map(found))
    }
    setChecking(false)
  }
  if (rows.length === 0) return <div className="mt-6"><Notice>{t('runs.lot.none')}</Notice></div>
  const counted = (one: Result): number => [...results.values()].filter((result) => result === one).length
  const isChecked = !isChecking && results.size > 0
  const columns: Column[] = [
    { id: 'place', name: t('runs.lot.column.place'), className: 'w-16' }, { id: 'name', name: t(`runs.lot.column.${file.rowsBy}`) }, { id: 'state', name: t('runs.head.state') }, { id: 'begun', name: t('runs.head.began') },
    ...(results.size > 0 ? [{ id: 'check', name: t('runs.lot.column.check') }] : []),
  ]
  return (
    <>
      {paper === null && (
        <div className="mt-6 flex flex-wrap items-center gap-2 print:hidden">
          <Button look="main" aria-disabled={isChecking || undefined} onClick={() => void check()}>{t(isChecking ? 'runs.proof.asking' : 'runs.lot.check')}</Button>
          <ButtonLink href={address.base + addressOf('run_files.records', params, { language, separator: separatorFor(language) })} download>{t('runs.lot.archive')}</ButtonLink>
          <ButtonLink href={address.base + addressOf('run_files.content', params, {})} download>{t('runs.lot.list')}</ButtonLink>
          <Link to={areaPath(area.id, 'runs', 'drawn', file.id, 'print')} className={LINK}>{t('runs.proof.paper')}</Link>
        </div>
      )}
      <div className="mt-4 max-w-3xl">
        {isChecking && <p className="text-label text-secondary">{t('runs.lot.checked', { count: results.size, of: runs.length })}</p>}
        <Said when={isChecked ? results : null}>
          {isChecked && counted('bad') > 0 && <Notice kind="bad" title={t('runs.lot.bad', { count: counted('bad'), of: runs.length })}>{t('runs.lot.bad.more')}</Notice>}
          {isChecked && counted('bad') === 0 && counted('good') === runs.length && <Notice kind="good" title={t('runs.lot.good', { count: runs.length })} />}
          {isChecked && counted('bad') === 0 && counted('good') < runs.length && <Notice title={t('runs.lot.notAll', { count: counted('good'), of: runs.length })}>{t('runs.lot.notAll.more')}</Notice>}
        </Said>
      </div>
      <div className="mt-4">
        <Table label={t('runs.lot.page')} columns={columns} look="few">
          {rows.map(({ id, runs: own, row }, index) => {
            const newest = own.at(-1)
            const result = WORST.find((one) => own.some((run) => results.get(run) === one))
            return (
              <Row key={id} data-drawn={id}>
                <Cell of="place">{numberIn(language, index + 1)}</Cell>
                <RowName>
                  {newest === undefined ? <span className="text-secondary">{t('runs.lot.noMore')}</span> : <Link to={areaPath(area.id, 'runs', newest)} className="font-medium wrap-anywhere underline underline-offset-2">{row ? visible(nameOfRow(row, file.rowsBy)) : id}</Link>}
                  {own.length > 1 && <span className="block text-secondary">{t('runs.lot.runs', { count: row?.runs ?? own.length })}</span>}
                </RowName>
                <Cell of="state">{row && <StateMark state={row.run.state} />}</Cell>
                <Cell of="begun">{row && <time dateTime={row.firstAt}>{momentIn(language, Date.parse(row.firstAt))}</time>}</Cell>
                {results.size > 0 && <Cell of="check">{result && <span className={result === 'bad' ? 'font-medium text-destructive' : undefined}>{t(`runs.lot.result.${result}`)}</span>}</Cell>}
              </Row>
            )
          })}
        </Table>
      </div>
      {paper !== null && <Papers key={paper} area={area} me={me} file={file} rows={rows} paper={paper} />}
    </>
  )
}

/** Each run of a part of them as its own page for paper has it, one after the other. */
function Papers({ area, me, file, rows, paper }: Pick<DrawnRunsProps, 'area' | 'me'> & { file: File; rows: readonly Drawn[]; paper: number }) {
  const { t } = useTexts()
  const parts = Math.ceil(rows.length / ON_ONE_PAPER)
  const from = (Math.min(paper, parts) - 1) * ON_ONE_PAPER
  const shown = rows.slice(from, from + ON_ONE_PAPER)
  const runs = shown.flatMap((row, index) => row.runs.map((run) => ({ run, place: from + index + 1 })))
  const [ready, setReady] = useState<ReadonlySet<string>>(new Set())
  const isReady = ready.size === runs.length
  return (
    <>
      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
        <Button look="main" aria-disabled={!isReady || undefined} className={isReady ? undefined : 'cursor-default opacity-50'} onClick={() => isReady && window.print()}>{t('runs.proof.print')}</Button>
        <Said isAside>{!isReady && <p className="text-label text-secondary">{t('runs.lot.paper.waits', { count: ready.size, of: runs.length })}</p>}</Said>
        {parts > 1 && (
          <nav aria-label={t('runs.lot.paper.parts')}>
            <ul className="flex flex-wrap gap-x-3 text-label">
              {Array.from({ length: parts }, (_, index) => (
                <li key={index}>
                  <Link to={areaPath(area.id, 'runs', 'drawn', file.id, 'print', String(index + 1))} aria-current={index * ON_ONE_PAPER === from ? 'page' : undefined} className={`${LINK} aria-[current=page]:font-semibold aria-[current=page]:no-underline`}>
                    {t('runs.lot.paper.part', { from: index * ON_ONE_PAPER + 1, to: Math.min((index + 1) * ON_ONE_PAPER, rows.length) })}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      {runs.map(({ run, place }) => (
        <OpenPage<RunOnPaperProps> key={run} page={PAPER} area={area} me={me} run={run} place={t('runs.lot.paper.place', { count: place, of: rows.length })} onReady={() => setReady((before) => new Set([...before, run]))} />
      ))}
    </>
  )
}
