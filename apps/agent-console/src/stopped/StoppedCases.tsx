/**
 * `areas/<area>/runs/stopped/<stop>`: the cases that wait at a stop, and with `?list=late` those whose time was over while they waited. An operator lets some of them go first, gives them their whole time
 * again, or says that somebody has done them by hand (docs/agents/stops.md#cases-that-wait). Also of a stop that was taken away.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useId } from 'react'
import { coveredBy } from '../agents/covered-by.ts'
import { isByItself, UNTIL_READ } from '../agents/words.ts'
import type { ConsolePageProps } from '../pages/index.ts'
import { caseInWords, workflowOfRun } from '../runs/name.ts'
import { mayRepeat } from '../runs/may-repeat.ts'
import { useTimes } from '../runs/pages/useTimes.ts'
import { areaPath } from '../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { useOpened } from '../state/use-opened.ts'
import { maySetStops } from '../agents/pages/StopsThatHold.tsx'
import { Link } from '../ui/Link.tsx'
import { ListPages } from '../ui/ListPages.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { useKeptBar } from '../ui/use-kept-bar.ts'
import { Said } from '../ui/Voice.tsx'
import { Button } from '../ui/Button.tsx'
import { ByHand, GoOn } from './Say.tsx'
import { type StoppedList, stoppedPath } from './paths.ts'
import { todayWords } from './VersionWays.tsx'
import { type AtStop, type CaseAtStop, endsSoon, MOST_TICKED, saidWords } from './words.ts'

const EVERY_MS = 5_000
/** While one of them goes on in a moment: whoever has pressed waits for it. */
const SOON_MS = 2_000
const WAY = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'
type Ticked = ReadonlyMap<string, Pick<CaseAtStop, 'isOld'>>
const NONE: Ticked = new Map()

export function StoppedCases({ area, rest }: ConsolePageProps) {
  const stop = rest[1]!
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const list: StoppedList = asked.get('list') === 'late' ? 'late' : 'waiting'
  const after = asked.get('after') || null
  const known = useAnswer('stops.cases', { params: { area: area.id, stop }, query: { list, ...(after && { after }) } }, { every: (last) => (last?.cases.some(({ said }) => said?.state === 'on_its_way') ? SOON_MS : EVERY_MS) })
  const isGone = known.error?.status === 404
  const above = <p className="mb-3 text-label"><Link to={areaPath(area.id, 'agents')} className={WAY}>{t('stopped.agents')}</Link></p>
  return known.data ? <One key={list} area={area} known={known} page={known.data} list={list} after={after} above={above} /> : (
    <Page title={t('stopped.title')} above={above} {...(!isGone && { known })}>{isGone && <Notice>{t('stopped.gone')}</Notice>}</Page>
  )
}

interface OneProps extends Pick<ConsolePageProps, 'area'> {
  known: Shown<AtStop>
  page: AtStop
  list: StoppedList
  after: string | null
  above: React.ReactNode
}

function One({ area, known, page, list, after, above }: OneProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const id = useId()
  const { stop, holds, counts, cases, next } = page
  const times = useTimes(cases[0]?.startedAt ?? stop.at, cases.at(-1)?.since ?? stop.at)
  const [ticked, setTicked] = useOpened<Ticked>('ticked', NONE)
  const mayGo = mayRepeat(area)
  const mayEnd = maySetStops(area.roles)
  const mayTick = list === 'waiting' ? mayEnd : mayGo
  const areAll = cases.length > 0 && cases.every(({ run }) => ticked.has(run))
  const tick = (ones: readonly CaseAtStop[], isTicked: boolean): void => setTicked(new Map(isTicked ? [...ticked, ...ones.map(({ run, isOld }) => [run, { isOld }] as const)] : [...ticked].filter(([run]) => !ones.some((one) => one.run === run))))
  const what = coveredBy(texts, stop, new Map([['area:null', area.name]]))
  const who = stop.by.name === null ? t('shell.somebody') : visible(stop.by.name)
  const refresh = (): Promise<void> => known.refresh()
  const count = list === 'waiting' ? counts.waiting : counts.late
  const now = serverNow()
  const say = { area: area.id, page, list, refresh, at: known.at }
  return (
    <Page title={t('stopped.title')} above={above}>
      <div className="-mt-2 mb-6 max-w-4xl space-y-1 sm:-mt-5">
        <p className="font-medium wrap-anywhere">{holds === 'all' ? t(`agents.stop.held.${stop.form}`, { what }) : t('stopped.over', { what })}</p>
        <p className="text-label text-secondary">{isByItself(stop.by.id) ? t('stopped.byItself', { at: times.moment(stop.at) }) : t('stopped.by', { who, at: times.moment(stop.at) })} <bdi className="wrap-anywhere">{stop.by.id === UNTIL_READ ? t('stopped.untilRead') : visible(stop.reason)}</bdi></p>
      </div>
      <KnownPart known={known}>
        <ul data-numbers className="mb-4 max-w-3xl space-y-1 text-label">
          <li>{holds === null && counts.waiting === 0 ? t('stopped.none') : t('stopped.wait', { count: counts.waiting })}{counts.firstEndsAt !== null && ` ${t('stopped.first', { at: times.moment(counts.firstEndsAt) })}`}</li>
          {counts.line > 0 && <li>{t('stopped.line', { count: counts.line })}</li>}
          {counts.old > 0 && page.today.length > 0 && <li data-old>{t(holds === 'old' ? 'stopped.old.going' : 'stopped.old', { count: counts.old, version: todayWords(page) })}</li>}
          {counts.talks > 0 && <li>{t('stopped.talks', { count: counts.talks })}</li>}
        </ul>
        <nav aria-label={t('stopped.lists')} className="mb-4 flex flex-wrap gap-x-6 text-label">
          {(['waiting', 'late'] as const).map((one) => <Link key={one} to={stoppedPath(area.id, stop.stopId, { list: one })} aria-current={one === list ? 'page' : undefined} className={`${WAY} aria-[current]:font-semibold aria-[current]:no-underline`}>{t(`stopped.list.${one}`, { count: one === 'waiting' ? counts.waiting : counts.late })}</Link>)}
        </nav>
        <section aria-labelledby={id} data-cases>
          <h2 id={id} tabIndex={-1} className="mb-2 text-label-lg font-semibold">{t(`stopped.list.${list}`, { count })}</h2>
          <p className="mb-3 max-w-3xl text-label text-secondary">{t(`stopped.what.${list}`)}</p>
          {cases.length === 0 ? <p className="rounded-lg border bg-paper px-4 py-6 text-label text-secondary">{t(after !== null ? 'shell.list.emptyPage' : `stopped.empty.${list}`)}</p> : (
            <>
              {mayTick && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                    <input type="checkbox" className="size-4 shrink-0" checked={areAll} onChange={({ target: { checked } }) => tick(cases, checked)} />
                    {t('stopped.tick.all', { count: cases.length })}
                  </label>
                  {mayGo && count > cases.length && <GoOn {...say} which="all" count={count} old={list === 'waiting' ? counts.old : count} onDone={() => setTicked(NONE)} />}
                </div>
              )}
              <Table label={t(`stopped.list.${list}`, { count })} columns={[{ id: 'case', name: t('stopped.column.case') }, { id: 'since', name: t(`stopped.column.${list === 'waiting' ? 'since' : 'ended'}`), className: 'w-44' }, ...(list === 'waiting' ? [{ id: 'until', name: t('stopped.column.until'), className: 'w-44' }] : []), { id: 'said', name: t('stopped.column.said') }]}>
                {cases.map((one) => {
                  const name = visible(caseInWords(t, one, false))
                  const said = saidWords(texts, one, times.moment)
                  return (
                    <Row key={one.run} data-run={one.run}>
                      <RowName>
                        <span className="flex items-start gap-2">
                          {mayTick && (
                            <label className="-m-2 flex p-2 pt-2.5 pointer-coarse:-m-3 pointer-coarse:p-3">
                              <input type="checkbox" className="size-4 shrink-0" checked={ticked.has(one.run)} aria-label={t('stopped.tick', { name })} onChange={({ target: { checked } }) => tick([one], checked)} />
                            </label>
                          )}
                          <span className="min-w-0">
                            <Link to={areaPath(area.id, 'runs', one.run)} className="font-medium underline underline-offset-2"><bdi>{name}</bdi></Link>
                            <span className="block text-secondary">{visible(workflowOfRun(t, one))}, {t(one.isOld ? 'stopped.version.old' : 'stopped.version', { version: visible(one.version) })}</span>
                          </span>
                        </span>
                      </RowName>
                      <Cell of="since" className="tabular-nums">{times.moment(one.since)}</Cell>
                      {list === 'waiting' && <Cell of="until" className="tabular-nums">{one.deadline === null ? t('stopped.until.never') : <span className={endsSoon(one, now) ? 'font-medium text-destructive' : undefined}>{times.moment(one.deadline)}{endsSoon(one, now) && <span className="block">{t('stopped.until.soon')}</span>}</span>}</Cell>}
                      <Cell of="said">{said && <span className={`wrap-anywhere ${said.asks ? 'font-medium' : 'text-secondary'}`}>{said.text}</span>}</Cell>
                    </Row>
                  )
                })}
              </Table>
            </>
          )}
          <Together say={say} ticked={ticked} mayGo={mayGo} mayEnd={mayEnd && list === 'waiting'} onNone={() => setTicked(NONE)} />
          <ListPages
            label={t('stopped.pages')} back={after === null ? null : { text: t('stopped.page.first'), go: () => address.go(stoppedPath(area.id, stop.stopId, { list })) }}
            on={next ? { text: t('stopped.page.next'), go: () => address.go(stoppedPath(area.id, stop.stopId, { list, after: next })) } : null}
          />
        </section>
      </KnownPart>
    </Page>
  )
}

interface TogetherProps {
  say: { area: string; page: AtStop; list: StoppedList; refresh(): Promise<void>; at: number | null }
  ticked: Ticked
  mayGo: boolean
  mayEnd: boolean
  onNone(): void
}

/** Stays at the lower edge of the window, so that nobody has to look for it after a long list. */
function Together({ say, ticked, mayGo, mayEnd, onNone }: TogetherProps) {
  const { t } = useTexts()
  const bar = useKeptBar()
  const runs = [...ticked.keys()]
  return (
    <Said when={runs.length} className="sticky bottom-2 z-10 mt-3 empty:hidden">
      {runs.length > 0 && (
        <div ref={bar} data-kept-bar className="flex flex-wrap items-center gap-3 rounded-lg border bg-floating px-4 py-2 text-label shadow-elev-2">
          <p className="font-semibold">{t('stopped.ticked', { count: runs.length })}</p>
          {runs.length > MOST_TICKED ? <p className="text-secondary">{t('stopped.ticked.tooMany', { most: MOST_TICKED })}</p> : (
            <>
              {mayGo && <GoOn {...say} which={runs} count={runs.length} old={[...ticked.values()].filter(({ isOld }) => isOld).length} onDone={onNone} />}
              {mayEnd && <ByHand {...say} runs={runs} onDone={onNone} />}
            </>
          )}
          <Button onClick={onNone}>{t('stopped.ticked.none')}</Button>
        </div>
      )}
    </Said>
  )
}
