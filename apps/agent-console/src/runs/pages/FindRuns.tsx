/**
 * The runs of an area, found by everything that is known of them: six numbers beside those of the time before, the filter in the address, three charts of
 * what it finds, the list itself, and the views that people keep. It stands in areas that have the part `runs`; the others have `RunList`.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { isHere, isInNavigation, maySee, seesAllRuns, type ConsolePageProps } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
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
import { besideTime } from '../cards.ts'
import { addressOf, BAD, type Beside, besideOf, type Filter, filterOf, HAS, isMore, queryOf, withFields, withTime } from '../filter.ts'
import { timeWords } from '../find-words.ts'
import { timesIn } from '../times.ts'
import { cardsFor, RunCards, useRunNumbers } from './RunCards.tsx'
import { NumbersTable, type Pressed, RunCharts } from './RunCharts.tsx'
import { RunFilter } from './RunFilter.tsx'
import { type ListedRun, RunRows } from './RunRows.tsx'
import { RunUses } from './RunUses.tsx'
import { RunViews } from './RunViews.tsx'

const EVERY_MS = 5_000
/** So many runs are added up in half a second, and nobody has to do that all the time. */
const MANY_RUNS = 50_000
const MANY_EVERY_MS = 30_000
/** From this width on the questions stand beside the list. */
const BESIDE = 1280
/** Only for areas that have the part `run_questions`. */
const ASK = { path: 'runs/ask', load: async () => (await withLateTexts(import('../ask/AskRuns.tsx'), 'runs.ask', 'runs.fact', 'runs.find', 'runs.problem', 'usage')).AskRuns }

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
  const list = useAnswer('runs.list', { params, query: { ...query, with: 'facts', ...(before && { before }) } }, { every: EVERY_MS })
  const shown = useRunNumbers(area, filter, against, (last) => ((last?.of ?? 0) > MANY_RUNS ? MANY_EVERY_MS : EVERY_MS))
  const { numbers, before: old } = shown
  const { last, from, to } = filter
  const choices = useAnswer('runs.choices', { params, query: queryOf({ last, from, to }) }).data
  const views = useAnswer('run_views.list', { params })
  const chosen = views.data?.views.find(({ id }) => id === viewId)
  /** What is open below the charts. */
  const [detail, setDetail] = useState<'table' | 'uses' | null>(null)
  /** The runs that somebody has chosen to compare, by their id. They stay while the list goes on. */
  const [compared, setCompared] = useState<ReadonlyMap<string, ListedRun>>(new Map())

  const pathOf = (next: Filter, beside: Partial<Beside> = {}): string => areaPath(area.id, 'runs') + addressOf(next, { isList, view: viewId, against, isPale, ...beside })
  const go = (next: Filter, beside?: Partial<Beside>): void => address.go(pathOf(next, beside))
  // a link to a view alone, without what it asks for
  const isViewAlone = chosen !== undefined && !Object.keys(chosen.filter).some((field) => asked.has(field === 'endedWithinHours' ? 'ended' : field)) && !['last', 'from', 'to', 'time'].some((name) => asked.has(name)) && !isMore(filter)
  useEffect(() => {
    if (isViewAlone) address.go(pathOf(chosen.filter as Filter), { replace: true })
  }, [isViewAlone])

  const runs = list.data?.runs ?? []
  const seesAll = seesAllRuns(area.roles)
  const timeZone = list.data?.timeZone ?? numbers.data?.timeZone ?? 'UTC'
  const now = new Date().toISOString()
  const times = timesIn(language, timeZone, runs.at(-1)?.createdAt ?? now, runs[0]?.createdAt ?? now)
  const found = numbers.data
  const count = found && (found.runs === found.of ? t('runs.find.count', { count: found.runs }) : t('runs.find.countOf', { count: found.runs, of: found.of }))
  useHeard(() => (list.data && count !== undefined ? (runs.length === 0 ? nothingOn(t, before, t('runs.find.nothing')) : count) : null), { when: JSON.stringify([filter, before]) })
  const pressedPath = ({ from: first, to: end, isBad }: Pressed): string => pathOf(withFields(withTime(filter, { from: first, to: end }), isBad ? { state: BAD } : {}))
  const isEmpty = found?.hasRuns === false
  const pale = isPale && old.is === 'known' ? { numbers: old.numbers, name: besideTime(texts, old.time) } : null
  const isBeside = useIsWide(BESIDE)
  const ask = isHere({ feature: 'run_questions' }, area) && !isEmpty && <OpenPage page={ASK} area={area} filter={filter} choices={choices} isBeside={isBeside} pathOf={(next: Filter) => pathOf(next, { view: '' })} />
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
          <RunViews area={area.id} views={views} chosen={chosen} filter={filter} choices={choices} timeZone={timeZone} onView={(next, view) => go(next, { view })} />
        </div>
      }
    >
      {!seesAll && <p className="mb-4 max-w-prose">{t('runs.list.own')}</p>}
      {!isEmpty && <RunCards {...shown} area={area} filter={filter} against={against} time={timeWords(texts, filter, timeZone)} pathOf={(next) => pathOf(next)} onAgainst={(next) => go(filter, { against: next, before })} />}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <RunFilter filter={filter} choices={choices} has={HAS.filter((one) => one !== 'score' || cardsFor(area).includes('scores'))} timeZone={timeZone} onFilter={(next) => go(next)} />
        <Search key={filter.search ?? ''} search={filter.search ?? ''} onSearch={(search) => go(withFields(filter, { search }))} />
        <p className="ms-auto text-label whitespace-nowrap text-secondary tabular-nums">{count}</p>
      </div>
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
              {detail === 'table' ? <NumbersTable numbers={found} before={pale} pathOf={pressedPath} /> : <RunUses area={area.id} filter={filter} pathOf={(next) => pathOf(next)} />}
            </div>
          )}
        </div>
      )}
      {ask && !isBeside && ask}
      <Beside beside={isBeside && ask}>
      <section aria-labelledby="list" className={ask && isBeside ? 'min-w-0 flex-1' : undefined}>
        <h2 id="list" className="sr-only">
          {t('runs.find.list')}
        </h2>
        <KnownPart known={list}>
          {filter.state === BAD && runs.length > 0 && maySee({ needs: 'runs.retry_steps' }, area.roles) && (
            <p className="mb-4 text-label">
              <Link to={areaPath(area.id, 'problems', 'failed')} className="font-medium underline underline-offset-2">
                {t('problems.failed.together')}
              </Link>
            </p>
          )}
          {runs.length > 0 ? (
            <RunRows area={area.id} runs={runs} times={times} compared={compared} onCompared={setCompared} />
          ) : before ? (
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
            <Notice title={t('runs.find.nothing')}>
              <p>{t(filter.search === undefined ? 'runs.find.nothing.more' : 'runs.find.nothing.search')}</p>
              {(isMore(filter) || last !== undefined || from !== undefined || to !== undefined) && (
                <Button className="mt-2" onClick={() => go({}, { view: '' })}>
                  {t('runs.find.nothing.all')}
                </Button>
              )}
            </Notice>
          )}
          <Compare area={area.id} compared={compared} onNone={() => setCompared(new Map())} />
          <ListPages
            label={t('runs.list.pages')}
            back={before ? { text: t('runs.list.newest'), go: () => go(filter) } : null}
            on={list.data?.next ? { text: t('runs.list.older'), go: () => go(filter, { before: list.data!.next! }) } : null}
          />
          {runs.length > 0 && <p className="mt-4 text-label text-secondary">{t('runs.find.zone', { zone: timeZone })}</p>}
        </KnownPart>
      </section>
      </Beside>
    </Page>
  )
}

/** The list, with something at its right that stays in sight while somebody goes down the list. */
function Beside({ beside, children }: { beside: ReactNode; children: ReactNode }) {
  if (!beside) return children
  return (
    <div className="flex items-start gap-4">
      {children}
      <div className="sticky top-4 w-80 shrink-0 min-[90rem]:w-[23rem]">{beside}</div>
    </div>
  )
}

function Search({ search, onSearch }: { search: string; onSearch(search: string): void }) {
  const { t } = useTexts()
  return (
    <form
      role="search" className="flex min-w-0 flex-[1_1_14rem] items-center gap-2 sm:max-w-md"
      onSubmit={(event) => {
        event.preventDefault()
        onSearch(String(new FormData(event.currentTarget).get('search')).trim())
      }}
    >
      <input name="search" type="search" maxLength={200} defaultValue={search} aria-label={t('runs.list.search')} placeholder={t('runs.find.search')} className={FIELD} />
      <Button type="submit" className="shrink-0">
        {t('runs.list.find')}
      </Button>
    </form>
  )
}

/** Stays at the lower edge of the window, so that nobody has to look for it after a long list. */
function Compare({ area, compared, onNone }: { area: string; compared: ReadonlyMap<string, ListedRun>; onNone(): void }) {
  const { t } = useTexts()
  const ids = [...compared.keys()]
  const bar = useKeptBar()
  return (
    <Said when={ids.length} className="sticky bottom-2 z-10 mt-3 empty:hidden">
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
          <Button onClick={onNone}>{t('runs.find.compare.none')}</Button>
        </div>
      )}
    </Said>
  )
}

