/**
 * The runs of an area, found by everything that is known of them: six numbers beside those of the time before, the filter in the address, three charts of
 * what it finds, the table itself with the columns that somebody has chosen, one run beside it, and the views that people keep. It stands in areas that have
 * the part `runs`; the others have `RunList`.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { isHere, isInNavigation, maySee, seesAllRuns, type ConsolePageProps } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { useIsWide } from '../../ui/use-is-wide.ts'
import { useKeptBar } from '../../ui/use-kept-bar.ts'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { afterOf, type Arranged, arrangedBy, arrangedOf, isSameLook, ROWS_BY, wordsOf } from '../arranged.ts'
import { makePath } from '../../case-tests/sets/address.ts'
import { judgePath, MOST_TICKED } from '../../quality/rounds/address.ts'
import { beginPath } from '../../rechecks/address.ts'
import { besideTime } from '../cards.ts'
import { addressOf, BAD, type Beside, besideOf, type Filter, filterOf, HAS, isMore, OF_ANSWERS, OF_SOURCES, queryOf, valuesOf, withFields, withTime } from '../filter.ts'
import { filterWords, timeWords } from '../find-words.ts'
import { timesIn } from '../times.ts'
import { ActionsOfNumber } from './ActionsOfNumber.tsx'
import { cardsFor, RunCards, useRunNumbers } from './RunCards.tsx'
import { NumbersTable, type Pressed, RunCharts } from './RunCharts.tsx'
import { RunFilter } from './RunFilter.tsx'
import { RunTable } from './RunTable.tsx'
import type { RunUsesProps } from './RunUses.tsx'
import { RunViews, type WantedFile } from './RunViews.tsx'
import type { SettleProps } from './Settle.tsx'
import { useColumns } from './use-columns.ts'

const EVERY_MS = 5_000
/** So many runs are added up in half a second, and nobody has to do that all the time. */
const MANY_RUNS = 50_000
const MANY_EVERY_MS = 30_000
/** So many rows have a page. */
const ON_A_PAGE = 50
/** Whoever has waited for so long is told what would make it faster, and can stop it. */
const SLOW_MS = 5_000
/** The rows go by none of these for whoever has only a role that a package names. */
const HIDDEN: ReadonlySet<Arranged['sort']> = new Set(['cost', 'saved', 'score'])
/** From this width on the questions stand beside the list. */
const BESIDE = 1280
const NONE: ReadonlySet<string> = new Set()
/** One line, and only where somebody has begun one. */
const RECHECKS = { path: 'runs/rechecks/open', load: async () => (await withLateTexts(import('../../rechecks/OpenRechecks.tsx'), 'rechecks')).OpenRechecks }
/** Only for areas that have the part `run_questions`. */
const ASK = { path: 'runs/ask', load: async () => (await withLateTexts(import('../ask/AskRuns.tsx'), 'content.harm', 'content.kind', 'content.mark', 'runs.ask', 'runs.asker', 'runs.fact', 'runs.find', 'runs.list', 'runs.problem', 'severity')).AskRuns }
const FILES = { path: 'runs/files', load: async () => (await withLateTexts(import('./RunFiles.tsx'), 'content.harm', 'content.kind', 'content.mark', 'runs.asker', 'runs.fact', 'runs.files', 'runs.find', 'runs.list', 'runs.lot', 'runs.problem', 'severity')).RunFiles }
/** A button above the table, whose dialog is for whoever wants other columns: the table does not wait for it. */
const COLUMNS = { path: 'runs/columns', load: async () => (await withLateTexts(import('./RunColumns.tsx'), 'runs.cards', 'runs.column', 'runs.rows')).RunColumns }
/** Below the charts, after a press. */
const SETTLE = { path: 'runs/settle', load: async () => (await withLateTexts(import('./Settle.tsx'), 'runs.behind')).Settle }
const USES = { path: 'runs/uses', load: async () => (await withLateTexts(import('./RunUses.tsx'), 'agents.stop', 'agents.stop.covers', 'runs.find')).RunUses }
const BESIDE_LIST = { path: 'runs/beside', load: async () => (await withLateTexts(import('./RunBeside.tsx'), 'content.harm', 'content.kind', 'content.mark', 'quality.problem', 'quality.result', 'runs.asker', 'runs.column', 'runs.fact', 'runs.find', 'runs.list', 'runs.panel', 'runs.problem', 'runs.rows', 'runs.values', 'severity')).RunBeside }

const isOne = (some: readonly string[], one: string): boolean => some.includes(one)
const isMadeHere = (area: ConsolePageProps['area'], one: (typeof HAS)[number]): boolean =>
  one === 'score' ? cardsFor(area).includes('scores') : isOne(OF_SOURCES, one) ? isHere({ feature: 'across' }, area) : !isOne(OF_ANSWERS, one) || isHere({ feature: 'answer_sources' }, area)

/** What can be asked here: a part that is off has made nothing of it. What the address asks already stays, also after the part was turned off. */
const hasFor = (area: ConsolePageProps['area'], filter: Filter): Array<(typeof HAS)[number]> => {
  const asked = new Set(valuesOf(filter, 'has').map((one) => one.replace(/^-/, '')))
  return HAS.filter((one) => asked.has(one) || isMadeHere(area, one))
}

export function FindRuns({ area }: Pick<ConsolePageProps, 'area'>) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const filter = filterOf(asked)
  const [isList, before, viewId] = [asked.get('show') === 'list', asked.get('before') ?? '', asked.get('view') ?? '']
  const { against, isPale } = besideOf(asked)
  const [params, query] = [{ area: area.id }, queryOf(filter)]
  const seesAll = seesAllRuns(area.roles)
  const wanted = arrangedOf(asked)
  const arranged: Arranged = seesAll || !HIDDEN.has(wanted.sort) ? wanted : { ...wanted, sort: 'at', order: 'desc' }
  const open = asked.get('open')
  const { rows: by, sort, order } = arranged
  const question = JSON.stringify([query, by, sort, order, before])
  /** The question that somebody does not want to wait for any more. */
  const [stopped, setStopped] = useState<string | null>(null)
  const isStopped = stopped === question
  const shown = useRunNumbers(area, filter, against, (last) => ((last?.of ?? 0) > MANY_RUNS ? MANY_EVERY_MS : EVERY_MS), isStopped)
  const every = (shown.numbers.data?.of ?? 0) > MANY_RUNS && (by !== 'run' || sort !== 'at') ? MANY_EVERY_MS : EVERY_MS
  const asks = useAnswer('runs.rows', { params, query: { ...query, rows: by, sort, order, after: afterOf(before), limit: ON_A_PAGE } }, { every, waits: isStopped })
  const isSlow = useIsSlow(asks.data === undefined && asks.error === null && !isStopped, question)
  // while the same runs come in another order, or the next page of them, those of before stay there
  const place = JSON.stringify([query, by])
  const kept = useRef<{ place: string; data: NonNullable<typeof asks.data> }>(undefined)
  useEffect(() => {
    if (asks.data) kept.current = { place, data: asks.data }
  })
  const isOld = asks.data === undefined && asks.error === null && kept.current?.place === place
  const list = isOld ? { ...asks, data: kept.current!.data, at: null } : asks
  const { numbers, before: old } = shown
  const { last, from, to } = filter
  const choices = useAnswer('runs.choices', { params, query: queryOf({ last, from, to }) }).data
  const views = useAnswer('run_views.list', { params })
  const chosen = views.data?.views.find(({ id }) => id === viewId)
  /** What is open below the charts. */
  /** What the filter finds is wanted as such a file. */
  const [files, setFiles] = useState<WantedFile | null>(null)
  const [detail, setDetail] = useOpened<'table' | 'uses' | null>('detail', null)
  /** The runs that somebody has chosen to compare, by their id. They stay while the list goes on. */
  const [compared, setCompared] = useOpened<ReadonlySet<string>>('compared', NONE)

  const pathOf = (next: Filter, beside: Partial<Beside> = {}): string => areaPath(area.id, 'runs') + addressOf(next, { isList, view: viewId, against, isPale, more: wordsOf(arranged), ...beside })
  const go = (next: Filter, beside?: Partial<Beside>): void => address.go(pathOf(next, beside))
  /** The same runs, arranged in another way. */
  const arrangedPath = (next: Partial<Arranged>): string => pathOf(filter, { more: wordsOf({ ...arranged, ...next }) })
  const columns = useColumns(area.id, arranged, (next) => address.go(pathOf(filter, { before, more: { ...wordsOf({ ...arranged, columns: next }), ...(open && { open }) } }), { replace: true }))
  const openBeside = (run: string | null, isOther = false): void => address.go(pathOf(filter, { before, more: { ...wordsOf(arranged), ...(run !== null && { open: run }) } }), isOther ? { replace: true } : undefined)
  // a link to a view alone, without what it asks for
  const isViewAlone = chosen !== undefined && !Object.keys(chosen.filter).some((field) => asked.has(field === 'endedWithinHours' ? 'ended' : field)) && !['last', 'from', 'to', 'time'].some((name) => asked.has(name)) && !isMore(filter)
  useEffect(() => {
    if (isViewAlone) address.go(pathOf(chosen.filter as Filter, { more: wordsOf(arrangedBy(chosen.look)) }), { replace: true })
  }, [isViewAlone])

  const rows = list.data?.rows ?? []
  const timeZone = list.data?.timeZone ?? numbers.data?.timeZone ?? 'UTC'
  const now = new Date(serverNow()).toISOString()
  const ends = rows.flatMap(({ firstAt, lastAt }) => [firstAt, lastAt]).sort()
  const times = timesIn(language, timeZone, ends[0] ?? now, ends.at(-1) ?? now)
  const found = numbers.data
  const count = found && (found.runs === found.of ? t('runs.find.count', { count: found.runs }) : t('runs.find.countOf', { count: found.runs, of: found.of }))
  useHeard(() => (list.data && count !== undefined ? (rows.length === 0 ? nothingOn(t, before, t('runs.find.nothing')) : count) : null), { when: JSON.stringify([filter, before]) })
  const pressedPath = ({ from: first, to: end, isBad }: Pressed): string => pathOf(withFields(withTime(filter, { from: first, to: end }), isBad ? { state: BAD } : {}))
  const isEmpty = found?.hasRuns === false
  /** The area does not say what one person has used, and the filter names somebody. */
  const isOfOne = numbers.error?.reason === 'people'
  const pale = isPale && old.is === 'known' ? { numbers: old.numbers, name: besideTime(texts, old.time) } : null
  const isBeside = useIsWide(BESIDE)
  const look = { rows: by, sort, order, columns: columns.shown.map((column) => ({ ...column })) }
  const mayMakeTests = isHere({ feature: 'quality' }, area) && maySee({ needs: 'case_sets.make' }, area.roles)
  const mayRecheck = maySee({ needs: 'rechecks.begin' }, area.roles)
  const mayJudge = isHere({ feature: 'quality' }, area) && maySee({ needs: 'quality_rounds.start' }, area.roles)
  const ask = isHere({ feature: 'run_questions' }, area) && !isEmpty && <OpenPage page={ASK} area={area} filter={filter} choices={choices} isBeside={isBeside} pathOf={(next: Filter) => pathOf(next, { view: '' })} />
  const beside = open !== null && <OpenPage key="run" page={BESIDE_LIST} area={area} run={open} ofMany={rows.find(({ run }) => run.id === open)?.runs ?? 1} isBeside={isBeside} seesAll={seesAll} hasScores={cardsFor(area).includes('scores')} timeZone={timeZone} onOpen={openBeside} pathOf={(only: Filter) => pathOf(only, { view: '', more: {} })} />
  return (
    <Page
      title={t('runs.title')}
      actions={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <nav aria-label={t('runs.find.show.how')} className="inline-flex overflow-hidden rounded-lg border border-control text-label">
            {([['runs.find.show.list', true], ['runs.find.show.charts', false]] as const).map(([name, one]) => (
              <Link key={name} to={pathOf(filter, { isList: one, before })} aria-current={isList === one ? 'true' : undefined} className={`inline-flex min-h-9 items-center px-3 pointer-coarse:min-h-11 ${isList === one ? 'bg-accent-tint font-semibold text-accent' : 'bg-paper hover:bg-fill-hover'}`}>
                {t(name)}
              </Link>
            ))}
          </nav>
          <RunViews area={area} views={views} chosen={chosen} isChanged={chosen !== undefined && columns.look.data !== undefined && !isSameLook(chosen.look, { ...arranged, columns: arranged.columns && columns.shown })} filter={filter} look={look} choices={choices} timeZone={timeZone} onFile={setFiles} onView={(next, view, as) => go(next, { view, more: wordsOf(as === undefined ? arranged : arrangedBy(as)) })} />
        </div>
      }
    >
      {files && <OpenPage page={FILES} area={area} what={files} filter={filter} words={filterWords(texts, filter, choices, timeZone)} look={look} count={found?.runs} timeZone={timeZone} onClose={() => setFiles(null)} />}
      {!seesAll && <p className="mb-4 max-w-prose">{t('runs.list.own')}</p>}
      {seesAll && !isEmpty && <OpenPage page={RECHECKS} area={area.id} isQuiet />}
      {isOfOne && (
        <div className="mb-4">
          <Notice>{t('runs.find.people')}</Notice>
        </div>
      )}
      {!isEmpty && !isOfOne && <RunCards {...shown} area={area} filter={filter} against={against} time={timeWords(texts, filter, timeZone)} pathOf={(next) => pathOf(next)} onAgainst={(next) => go(filter, { against: next, before })} />}
      <div className="mb-4 flex flex-wrap items-start gap-x-4 gap-y-3">
        <RunFilter filter={filter} choices={choices} has={hasFor(area, filter)} seesAll={seesAll} timeZone={timeZone} onFilter={(next) => go(next)} />
        <Search key={filter.search ?? ''} search={filter.search ?? ''} onSearch={(search) => go(withFields(filter, { search }))} />
        <div className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="inline-flex min-h-9 items-center text-label whitespace-nowrap text-secondary tabular-nums">{count}</p>
          {mayJudge && (found?.runs ?? 0) > 0 && <LinkButton to={judgePath(area.id, { filter })}>{t('runs.find.judge')}</LinkButton>}
          {mayMakeTests && (found?.runs ?? 0) > 0 && <LinkButton to={makePath(area.id, { filter })}>{t('runs.find.tests')}</LinkButton>}
          {mayRecheck && (found?.runs ?? 0) > 0 && <LinkButton to={beginPath(area.id, { filter })}>{t('runs.find.recheck')}</LinkButton>}
        </div>
      </div>
      {filter.search !== undefined && !before && <ActionsOfNumber area={area} number={filter.search} />}
      {found && !found.isComplete && (
        <div className="mb-4">
          <Notice title={t(found.completeFrom === null ? 'runs.find.counting.none' : 'runs.find.counting', { at: found.completeFrom === null ? '' : timesIn(language, timeZone, found.completeFrom, found.completeFrom).moment(found.completeFrom) })}>{t('runs.find.counting.more')}</Notice>
        </div>
      )}
      {!isList && !isEmpty && found && (
        <div className="mb-6">
          <RunCharts numbers={found} before={pale} onBar={(pressed) => address.go(pressedPath(pressed))} />
          <div className="mt-2 flex flex-wrap items-center gap-x-6 text-label">
            {old.is === 'known' && (
              <label className="inline-flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                <input type="checkbox" className="size-4 shrink-0" checked={isPale} onChange={({ target: { checked } }) => address.go(pathOf(filter, { isPale: checked, before }), { replace: true })} />
                {t('runs.cards.pale')}
              </label>
            )}
            {(['table', 'uses'] as const).map((name) => (
              <button key={name} type="button" aria-expanded={detail === name} aria-controls={detail === name ? 'detail' : undefined} onClick={() => setDetail(detail === name ? null : name)} className="inline-flex min-h-8 items-center gap-1.5 pointer-coarse:min-h-11">
                <span aria-hidden className={`text-[0.65em] text-secondary ${detail === name ? 'rotate-90' : ''}`}>
                  ▶
                </span>
                <span className="underline underline-offset-2">{t(`runs.find.${name}`)}</span>
              </button>
            ))}
          </div>
          {detail !== null && (
            <div id="detail" className="mt-2">
              {detail === 'table' ? <NumbersTable numbers={found} before={pale} pathOf={pressedPath} /> : <OpenPage<RunUsesProps> page={USES} area={area.id} filter={filter} pathOf={(next) => pathOf(next)} />}
            </div>
          )}
        </div>
      )}
      {ask && !isBeside && ask}
      <Beside beside={isBeside && (beside || ask) ? <>{beside}{ask && <div hidden={open !== null}>{ask}</div>}</> : null}>
      <section aria-labelledby="list" data-list className="min-w-0 flex-1">
        <h2 id="list" className="sr-only">
          {t('runs.find.list')}
        </h2>
        {(isSlow || isStopped) && <Slow isStopped={isStopped} isShort={filter.last === '24h'} onStop={() => setStopped(question)} onAgain={() => {
          setStopped(null)
          void asks.refresh()
        }} />}
        {!(isStopped && list.data === undefined) && <KnownPart known={list}>
          {filter.state === BAD && rows.length > 0 && maySee({ needs: 'runs.retry_steps' }, area.roles) && (
            <p className="mb-4 text-label">
              <Link to={areaPath(area.id, 'problems', 'failed')} className="font-medium underline underline-offset-2">
                {t('problems.failed.together')}
              </Link>
            </p>
          )}
          {!isEmpty && (rows.length > 0 || by !== 'run') && (
            <div aria-busy={isOld || undefined} className={isOld ? 'opacity-60' : undefined}>
              <RunTable
                area={area.id} arranged={arranged} columns={columns.shown} rows={rows} times={times} open={open} compared={compared} every={every}
                innerQuery={({ caseId }) => queryOf(withFields(filter, { case: caseId, not: valuesOf(filter, 'not').filter((field) => field !== 'case').join() }))}
                innerPath={({ caseId }) => pathOf(withFields(filter, { case: caseId, not: valuesOf(filter, 'not').filter((field) => field !== 'case').join() }), { more: wordsOf({ ...arranged, rows: 'run', sort: 'at', order: 'desc', columns: null }) })}
                onCompared={(run, isChosen) => setCompared(new Set(isChosen ? [...compared, run] : [...compared].filter((one) => one !== run)))}
                onSort={(next) => address.go(arrangedPath(next))} onColumns={columns.change} onOpen={(run) => openBeside(open === run ? null : run)}
              >
                <nav aria-label={t('runs.rows.how')} className="inline-flex max-w-full flex-wrap overflow-hidden rounded-lg border border-control text-label">
                  {ROWS_BY.map((one) => (
                    <Link key={one} to={arrangedPath({ rows: one, columns: null, ...(one === 'run' && (sort === 'runs' || sort === 'errors') && { sort: 'at', order: 'desc' }) })} aria-current={one === by ? 'true' : undefined} className={`inline-flex min-h-9 items-center px-3 pointer-coarse:min-h-11 ${one === by ? 'bg-accent-tint font-semibold text-accent' : 'bg-paper hover:bg-fill-hover'}`}>
                      {t(`runs.rows.by.${one}`)}
                    </Link>
                  ))}
                </nav>
                <div className="ms-auto">
                  <OpenPage page={COLUMNS} isQuiet by={by} columns={columns.shown} look={columns.look.data} at={columns.look.at} isOfAddress={columns.isOfAddress} onKeep={columns.keep} refresh={() => void columns.look.refresh()} />
                </div>
                {(chosen?.look?.hidden ?? 0) > 0 && <p className="basis-full text-label text-secondary">{t('runs.rows.columns.hidden', { count: chosen!.look!.hidden })}</p>}
                {columns.hasFailed && (
                  <p role="alert" className="basis-full text-label font-medium text-destructive">
                    {t('runs.rows.columns.failed')}{' '}
                    <button type="button" className="underline underline-offset-2" onClick={() => columns.change(columns.shown)}>{t('shell.again')}</button>
                  </p>
                )}
              </RunTable>
            </div>
          )}
          {(list.data?.outside ?? 0) > 0 && !isEmpty && (
            <p className="mt-3 text-label text-secondary">
              {t('runs.rows.outside', { count: list.data!.outside! })}{' '}
              <Link to={pathOf(withFields(filter, { has: [...valuesOf(filter, 'has').filter((one) => one !== 'talk' && one !== '-talk'), '-talk'].join() }), { more: {} })} className="underline underline-offset-2">
                {t('runs.rows.outside.show')}
              </Link>
            </p>
          )}
          {rows.length > 0 ? null : before ? (
            <Notice title={t('shell.list.emptyPage')} />
          ) : isEmpty ? (
            <Notice title={t(seesAll ? 'runs.list.empty' : 'runs.list.empty.own')}>
              <p>{t('runs.find.first')}</p>
              {isInNavigation({ needs: 'starts.list', sees: 'starts' }, area) && (
                <p className="mt-2">
                  <Link to={areaPath(area.id, 'starts')} className="font-medium underline underline-offset-2">
                    {t('runs.find.first.starts')}
                  </Link>
                </p>
              )}
            </Notice>
          ) : (
            <Notice title={t(by === 'conversation' && (found?.runs ?? 0) > 0 ? 'runs.rows.noTalk' : 'runs.find.nothing')}>
              <p>{t(filter.search === undefined ? 'runs.find.nothing.more' : 'runs.find.nothing.search')}</p>
              {(isMore(filter) || last !== undefined || from !== undefined || to !== undefined) && (
                <Button className="mt-2" onClick={() => go({}, { view: '' })}>
                  {t('runs.find.nothing.all')}
                </Button>
              )}
            </Notice>
          )}
          <Compare area={area.id} compared={compared} mayJudge={mayJudge} mayMakeTests={mayMakeTests} mayRecheck={mayRecheck} filter={filter} onNone={() => setCompared(NONE)}
            settle={valuesOf(filter, 'has').includes('left') && maySee({ needs: 'runs.settle' }, area.roles) ? { refresh: () => void Promise.all([asks.refresh(), numbers.refresh()]), at: asks.at } : null}
          />
          <ListPages
            label={t('runs.list.pages')}
            back={before ? { text: t(sort === 'at' && order === 'desc' ? 'runs.list.newest' : 'runs.rows.first'), go: () => go(filter) } : null}
            on={list.data?.next ? { text: t(sort === 'at' && order === 'desc' && by === 'run' ? 'runs.list.older' : 'runs.rows.next'), go: () => go(filter, { before: list.data!.next! }) } : null}
          />
          {rows.length > 0 && <p className="mt-4 text-label text-secondary">{t('runs.find.zone', { zone: timeZone })}</p>}
        </KnownPart>}
      </section>
      </Beside>
      {!isBeside && beside}
    </Page>
  )
}

/** True once nothing has come for a while. */
function useIsSlow(isWaiting: boolean, question: string): boolean {
  const [slow, setSlow] = useState<string | null>(null)
  useEffect(() => {
    if (!isWaiting) return
    const timer = setTimeout(() => setSlow(question), SLOW_MS)
    return () => clearTimeout(timer)
  }, [isWaiting, question])
  return isWaiting && slow === question
}

/** What makes it faster, and the way to stop it. */
function Slow({ isStopped, isShort, onStop, onAgain }: { isStopped: boolean; isShort: boolean; onStop(): void; onAgain(): void }) {
  const { t } = useTexts()
  return (
    <Said className="mb-4">
      <Notice title={t(isStopped ? 'runs.rows.stopped' : 'runs.rows.slow')}>
        <p>{t(isShort ? 'runs.rows.slow.less' : 'runs.rows.slow.more')}</p>
        <Button className="mt-2" onClick={isStopped ? onAgain : onStop}>
          {t(isStopped ? 'shell.again' : 'runs.rows.stop')}
        </Button>
      </Notice>
    </Said>
  )
}

/** The list, with something at its right that stays in sight while somebody goes down the list. The list stays the same one when that comes and goes. */
function Beside({ beside, children }: { beside: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4">
      {children}
      {beside && <div className="sticky top-4 w-80 shrink-0 min-[90rem]:w-[23rem]">{beside}</div>}
    </div>
  )
}

function Search({ search, onSearch }: { search: string; onSearch(search: string): void }) {
  const { t } = useTexts()
  return (
    <form
      role="search" className="flex min-w-0 flex-[1_1_16rem] items-center gap-2 sm:max-w-md"
      onSubmit={(event) => {
        event.preventDefault()
        onSearch(String(new FormData(event.currentTarget).get('search')).trim())
      }}
    >
      <input name="search" type="search" maxLength={200} defaultValue={search} aria-label={t('runs.list.search')} placeholder={t('runs.list.search')} className={FIELD} />
      <Button type="submit" className="shrink-0">
        {t('runs.list.find')}
      </Button>
    </form>
  )
}

/** Stays at the lower edge of the window, so that nobody has to look for it after a long list. */
function Compare({ area, compared, mayJudge, mayMakeTests, mayRecheck, filter, settle, onNone }: { area: string; compared: ReadonlySet<string>; mayJudge: boolean; mayMakeTests: boolean; mayRecheck: boolean; filter: Filter; /** Where the list is of those that ended in the middle. */ settle: Pick<SettleProps, 'refresh' | 'at'> | null; onNone(): void }) {
  const { t } = useTexts()
  const ids = [...compared]
  /** Of some of them it could not be said, and they are not in the list any more. */
  const [note, setNote] = useState<string | null>(null)
  const bar = useKeptBar()
  return (
    <Said when={ids.length} className="sticky bottom-2 z-10 mt-3 empty:hidden">
      {ids.length === 0 && note !== null && <p className="rounded-lg border bg-floating px-4 py-2 text-label shadow-elev-2">{note}</p>}
      {ids.length > 0 && (
        <div ref={bar} data-kept-bar className="flex flex-wrap items-center gap-3 rounded-lg border bg-floating px-4 py-2 text-label shadow-elev-2">
          <p className="font-semibold">{t('runs.find.chosen', { count: ids.length })}</p>
          {ids.length === 2 ? (
            <LinkButton look="main" to={areaPath(area, 'runs', 'compare', ids[0]!, ids[1]!)}>
              {t('runs.find.compare')}
            </LinkButton>
          ) : (
            <p className="text-secondary">{t(ids.length === 1 ? 'runs.find.compare.one' : 'runs.find.compare.many')}</p>
          )}
          {mayJudge && (ids.length <= MOST_TICKED ? <LinkButton to={judgePath(area, { filter, runs: ids })}>{t('runs.find.judge.chosen', { count: ids.length })}</LinkButton> : <p className="text-secondary">{t('runs.find.judge.tooMany', { most: MOST_TICKED })}</p>)}
          {mayMakeTests && ids.length <= MOST_TICKED && <LinkButton to={makePath(area, { runs: ids })}>{t('runs.find.tests.chosen', { count: ids.length })}</LinkButton>}
          {mayRecheck && ids.length <= MOST_TICKED && <LinkButton to={beginPath(area, { runs: ids })}>{t('runs.find.recheck.chosen', { count: ids.length })}</LinkButton>}
          {settle && ids.length <= MOST_TICKED && (
            <OpenPage<SettleProps>
              page={SETTLE} isQuiet area={area} runs={ids} isChosen {...settle}
              onDone={(said) => {
                setNote(said)
                onNone()
                settle.refresh()
              }}
            />
          )}
          <Button onClick={onNone}>{t('runs.find.compare.none')}</Button>
        </div>
      )}
    </Said>
  )
}

