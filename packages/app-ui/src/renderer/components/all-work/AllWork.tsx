/**
 * The page **All work** (CLI-8, docs/cloud/all-work.md) of the desktop app and of the web app: every chat and thread of a person, what waits for
 * them first, and beside the list the one that is chosen, with the answers to what it asks. The host brings the entries and keeps them up to
 * date; nothing here opens a workspace before the person opens a chat.
 */
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { FoundWork } from '@nexgile/shared/all-work/cloud'
import { EVERYTHING, groupWork, hasWords, nextWaiting, startOfDay, waitsForMe, WORK_GROUPS, type WorkFilter, type WorkGroup, type WorkSide } from '@nexgile/shared/all-work/list'
import type { WorkAnswer, WorkAnswerResult, WorkItem, WorkSource } from '@nexgile/shared/all-work/types'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { hostNow } from '@nexgile/ui/host-clock'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { isByKey, isPlain, OpenButton, WorkCard } from './WorkCard'
import { ageWords, costWords, nowWords, placeWords, stateWords, titleOf } from './work-words'

export interface OpenWork {
  /** Where the app has addresses. */
  href?: string
  open(): void
}

export interface AllWorkHost {
  /** In the cloud, also those that are too old for the list. */
  find(words: string): Promise<FoundWork>
  /** Asks again now for one part that did not answer. */
  again(sourceId: string): void
  answer(item: WorkItem, askId: string, answer: WorkAnswer): Promise<WorkAnswerResult>
  open(item: WorkItem): OpenWork
  /** An organisation that lets the person in only at its own page; null where no way leads there. */
  openSource(source: WorkSource): OpenWork | null
  /** Null: it has no changes to look at. */
  changes(item: WorkItem): OpenWork | null
  /** One sentence for an answer that did not arrive. */
  errorWords(error: unknown): string
}

export interface AllWorkProps {
  items: readonly WorkItem[]
  sources: readonly WorkSource[]
  /** The list of the computer is part of it. */
  hasComputer: boolean
  host: AllWorkHost
  heading: RefObject<HTMLHeadingElement>
  /** As the titles of the other pages of this app look. */
  headingLook: string
  /** What to do first, while there is nothing. */
  start: ReactNode
  /** Beside the title. */
  actions?: ReactNode
  /** Above the list, such as the way to sign in. */
  notice?: ReactNode
  /** Counts up each time the person asks for the next one that waits, by its key or with it in the address. */
  nextAsked: number
  /** The key for that, as it is shown. */
  nextHotkey: string | null
}

/** Rows of a group before **Show more**. */
const ROWS = 100
const FIND_AFTER_MS = 300
const NOW_EVERY_MS = 20_000

const GROUP_WORDS: Record<WorkGroup, string> = { waits: 'allWork.group.waits', works: 'allWork.group.works', finished: 'allWork.group.finished', older: 'allWork.group.older' }
const CHIPS = [
  { group: 'waits', words: 'allWork.group.waits', look: 'bg-info-tint text-info' },
  { group: 'works', words: 'allWork.group.works', look: 'bg-accent-tint text-accent' },
  { group: 'finished', words: 'allWork.finishedToday', look: 'bg-success-tint text-success' },
] as const
const SIDES: readonly WorkSide[] = ['computer', 'cloud']
const DOTS: Record<WorkGroup, string> = { waits: 'bg-info', works: 'bg-accent', finished: 'bg-success', older: 'bg-foreground/30' }

/** What the person last looked at, so that the way back from a chat leads to the same place. */
interface Left { filter: WorkFilter; key: string | null; drafts: Map<string, string> }
let left: Left | null = null
/** Another person, or a test. */
export const forgetAllWork = (): void => { left = null }

function useNow(): number {
  const [now, setNow] = useState(hostNow)
  useEffect(() => {
    const timer = setInterval(() => setNow(hostNow()), NOW_EVERY_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** What the cloud finds for these words, besides what the list has. */
function useFound(host: AllWorkHost, words: string) {
  const [found, setFound] = useState<{ words: string; answer: FoundWork } | null>(null)
  const wanted = words.trim()
  useEffect(() => {
    if (!wanted) return setFound(null)
    let isOver = false
    const timer = setTimeout(() => {
      void host.find(wanted).then(answer => { if (!isOver) setFound({ words: wanted, answer }) }, () => { if (!isOver) setFound({ words: wanted, answer: { items: [], hasMore: false, failed: [] } }) })
    }, FIND_AFTER_MS)
    return () => {
      isOver = true
      clearTimeout(timer)
    }
  }, [host, wanted])
  const isReady = found?.words === wanted
  return { isSearching: wanted !== '' && !isReady, answer: wanted && isReady ? found.answer : null }
}

export function AllWork({ items, sources, hasComputer, host, heading, headingLook, start, actions, notice, nextAsked, nextHotkey }: AllWorkProps) {
  const { t } = useTranslation()
  const id = useId()
  const now = useNow()
  const [filter, setFilterNow] = useState<WorkFilter>(left?.filter ?? EVERYTHING)
  const [chosen, setChosenNow] = useState<string | null>(left?.key ?? null)
  /** Where there is room for one of the two only. */
  const [isCardOpen, setCardOpen] = useState(false)
  const [more, setMore] = useState<Partial<Record<WorkGroup, number>>>({})
  const [said, setSaid] = useState('')
  const drafts = useRef(left?.drafts ?? new Map<string, string>()).current
  const page = useRef<HTMLDivElement>(null)
  /** The one that waited and was chosen last: it may be answered by now, and the next one comes after it. */
  const last = useRef<Pick<WorkItem, 'key' | 'changedAt'> | null>(null)
  const { isSearching, answer: found } = useFound(host, filter.words)
  useEffect(() => { left = { filter, key: chosen, drafts } }, [filter, chosen, drafts])

  const known = useMemo(() => new Map(items.map(item => [item.key, item])), [items])
  const dayStart = startOfDay(now)
  const { groups, counts } = useMemo(() => {
    const matching = items.filter(item => hasWords(item, filter.words))
    const others = found?.items.filter(item => !known.has(item.key)) ?? []
    const all = groupWork([...matching, ...others], { ...filter, group: null, words: '' }, dayStart)
    const counts = { waits: all.waits.length, works: all.works.length, finished: all.finished.length, older: all.older.length }
    const isShown = (group: WorkGroup) => !filter.group || filter.group === group
    return { groups: WORK_GROUPS.filter(group => isShown(group) && all[group].length > 0).map(group => ({ group, items: all[group] })), counts }
  }, [items, known, found, filter, dayStart])
  const rows = useMemo(() => groups.flatMap(({ group, items }) => items.slice(0, more[group] ?? ROWS)), [groups, more])
  const first = rows[0]
  const item = (chosen ? known.get(chosen) ?? found?.items.find(({ key }) => key === chosen) : undefined) ?? first
  const isManyOrganisations = new Set([...items].map(({ at }) => (at.side === 'cloud' ? at.orgId : null)).filter(Boolean)).size > 1
  const waiting = useMemo(() => items.filter(waitsForMe).length, [items])

  const current = useRef({ items, rows, item, filter, groups })
  current.current = { items, rows, item, filter, groups }

  /** The one that the card shows although nobody chose it: the key for the next one goes to it first. */
  const shownByItself = useRef<string | null>(null)
  const choose = useCallback((next: WorkItem) => {
    shownByItself.current = null
    setChosenNow(next.key)
    if (waitsForMe(next)) last.current = next
  }, [])
  const setFilter = (change: Partial<WorkFilter>) => {
    setFilterNow(before => ({ ...before, ...change }))
    setMore({})
  }
  const rowOf = (key: string) => page.current?.querySelector<HTMLElement>(`[data-work-row="${CSS.escape(key)}"]`) ?? null

  const goToNext = useCallback(() => {
    const { items, item, rows, groups } = current.current
    const isWaiting = item && waitsForMe(item)
    const next = isWaiting && item.key === shownByItself.current ? item : nextWaiting(items, isWaiting ? item : last.current)
    if (!next) return setSaid(t('allWork.nothingWaits'))
    setSaid('')
    choose(next)
    setCardOpen(true)
    // What was filtered out comes back, so that the list shows where the person is
    if (!groups.some(group => group.items.some(({ key }) => key === next.key))) setFilterNow(EVERYTHING)
    else if (!rows.some(({ key }) => key === next.key)) setMore(before => ({ ...before, waits: items.length }))
    focusSoon(() => {
      const card = page.current?.querySelector<HTMLElement>(`[data-testid="all-work-card"][data-work-key="${CSS.escape(next.key)}"]`)
      return card?.querySelector<HTMLElement>('[data-first-answer]') ?? card?.querySelector<HTMLElement>('[data-testid="all-work-open"]')
    })
  }, [choose, t])

  const wentFor = useRef(0)
  const isStillReading = sources.some(({ state }) => state === 'reading')
  // The card shows the first one until somebody chooses, and then stays with it: another one that comes first must not get a press that was meant for this one
  const shownKey = item?.key ?? null
  useEffect(() => {
    if (isStillReading || !shownKey || shownKey === chosen) return
    shownByItself.current = shownKey
    setChosenNow(shownKey)
  }, [isStillReading, shownKey, chosen])
  useEffect(() => {
    // Asked for before the list is here: the first one that waits is on its way
    if (wentFor.current === nextAsked || (waiting === 0 && isStillReading)) return
    wentFor.current = nextAsked
    goToNext()
  }, [nextAsked, waiting, isStillReading, goToNext])

  const onRowKey = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[event.key]
    if (step === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const { rows } = current.current
    const at = rows.findIndex(({ key }) => key === (event.target as HTMLElement).closest('[data-work-row]')?.getAttribute('data-work-row'))
    if (at < 0) return
    event.preventDefault()
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + step))]!
    choose(next)
    const row = rowOf(next.key)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  const showCard = useCallback((next: WorkItem) => {
    choose(next)
    setCardOpen(true)
  }, [choose])
  const hideCard = () => {
    setCardOpen(false)
    if (item) focusSoon(() => rowOf(item.key))
  }

  const failed = sources.filter(({ state }) => state === 'failed' || state === 'locked')
  const isFiltered = filter.group !== null || filter.side !== null || filter.words.trim() !== ''
  const isEmpty = items.length === 0 && !isFiltered
  const hasOlder = sources.some(({ hasMore }) => hasMore) || found?.hasMore === true
  const nameOf = ({ id, name }: WorkSource) => name ?? (id === 'computer' ? t('allWork.side.computer') : t('allWork.side.cloud'))
  const chip = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent @3xl:min-h-7 @3xl:px-2.5'

  return (
    <div ref={page} className="@container flex min-w-0 flex-col gap-4" data-testid="all-work" data-shown={rows.length}>
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className={cn('flex min-w-0 flex-col gap-1', actions && 'flex-1')}>
          <h1 ref={heading} tabIndex={-1} className={cn('outline-none', headingLook)}>{t('allWork.title')}</h1>
          <p className="text-label text-secondary">{t(hasComputer ? 'allWork.about' : 'allWork.aboutCloud')}</p>
        </div>
        {actions}
        <div role="search" className="relative w-full @3xl:w-64">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
          <Input
            type="search" role="searchbox" value={filter.words} maxLength={200} aria-label={t('allWork.find')} placeholder={t('allWork.find')} className="min-h-11 ps-8 @3xl:min-h-0"
            onChange={event => setFilter({ words: event.target.value })} data-testid="all-work-find"
            onKeyDown={event => {
              if (event.key === 'Escape' && filter.words) {
                event.stopPropagation()
                setFilter({ words: '' })
              } else if (event.key === 'ArrowDown' && first) {
                event.preventDefault()
                choose(first)
                rowOf(first.key)?.focus()
              }
            }}
          />
        </div>
      </header>
      {notice}
      {failed.map(source => {
        const isKnown = items.some(({ at }) => (at.side === 'cloud' ? at.orgId : 'computer') === source.id)
        const name = nameOf(source)
        return (
          <div key={source.id} role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-raised px-3 py-2 text-label" data-testid="all-work-source" data-source={source.id} data-state={source.state}>
            <span className="wrap-anywhere">{t(source.state === 'locked' ? 'allWork.source.locked' : isKnown ? 'allWork.source.old' : 'allWork.source.failed', { name })}</span>
            {source.state === 'locked' ? <OpenButton work={host.openSource(source)} size="sm" testId="all-work-source-open">{t('allWork.source.open', { name })}</OpenButton>
              : <Button size="sm" variant="secondary" className="min-h-11 @3xl:min-h-0" onClick={() => host.again(source.id)} data-testid="all-work-source-again">{t('allWork.tryAgain')}</Button>}
          </div>
        )
      })}
      {isEmpty ? (isStillReading ? <Reading /> : failed.length === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-raised p-5" data-testid="all-work-empty">
          <h2 className="text-label-lg font-semibold">{t('allWork.empty.title')}</h2>
          <p className="max-w-prose text-label text-secondary">{t('allWork.empty.about')}</p>
          {start}
        </div>
      )) : (
        <div className="grid min-w-0 items-start gap-4 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className={cn('min-w-0 rounded-xl border border-border bg-raised p-3 @3xl:p-4', isCardOpen && 'hidden @3xl:block')} data-testid="all-work-list">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('allWork.show')}>
              {CHIPS.map(({ group, words, look }) => (
                <button
                  key={group} type="button" aria-pressed={filter.group === group} data-testid={`all-work-chip-${group}`}
                  className={cn(chip, look, filter.group === group ? 'border-current' : 'border-transparent')} onClick={() => setFilter({ group: filter.group === group ? null : group })}
                >{t(words)} <span className="tabular-nums">{counts[group]}</span></button>
              ))}
              {hasComputer && SIDES.map(side => (
                <button
                  key={side} type="button" aria-pressed={filter.side === side} data-testid={`all-work-chip-${side}`}
                  className={cn(chip, filter.side === side ? 'border-foreground bg-fill-hover' : 'border-border')} onClick={() => setFilter({ side: filter.side === side ? null : side })}
                >{t(`allWork.side.${side}`)}</button>
              ))}
              <Button size="sm" variant="ghost" className="ms-auto min-h-11 text-secondary @3xl:min-h-0" onClick={goToNext} data-testid="all-work-next">
                <span>{t('allWork.next')}</span>{nextHotkey && <kbd className="hidden font-sans @3xl:inline">{nextHotkey}</kbd>}
              </Button>
            </div>
            <p role="status" className="text-label-sm text-secondary not-empty:pt-2" data-testid="all-work-said">{said && waiting === 0 ? said : ''}</p>
            <div onKeyDown={onRowKey}>
              {groups.map(({ group, items: inGroup }) => (
                <section key={group} aria-labelledby={`${id}-${group}`} data-work-group={group} className="pt-4">
                  <h2 id={`${id}-${group}`} className="pb-1 text-label-lg font-semibold">{t(GROUP_WORDS[group])}<span className="sr-only"> {inGroup.length}</span></h2>
                  <ul>
                    {inGroup.slice(0, more[group] ?? ROWS).map(one => (
                      <Row key={one.key} item={one} group={group} now={now} isChosen={one.key === item?.key} isManyOrganisations={isManyOrganisations} host={host} onChoose={showCard} />
                    ))}
                  </ul>
                  {inGroup.length > (more[group] ?? ROWS) && (
                    <Button variant="ghost" size="sm" className="mt-1 min-h-11 @3xl:min-h-0" onClick={() => setMore(before => ({ ...before, [group]: (before[group] ?? ROWS) + ROWS * 2 }))} data-testid={`all-work-more-${group}`}>
                      {t('allWork.showMore', { count: inGroup.length - (more[group] ?? ROWS) })}
                    </Button>
                  )}
                </section>
              ))}
            </div>
            {groups.length === 0 && !isSearching && (
              <div className="flex flex-col items-start gap-2 pt-4" data-testid="all-work-nothing-found">
                <p className="text-label text-secondary">{t('allWork.nothingFound')}</p>
                <Button variant="secondary" size="sm" className="min-h-11 @3xl:min-h-0" onClick={() => setFilter(EVERYTHING)}>{t('allWork.showEverything')}</Button>
              </div>
            )}
            <p role="status" className="text-label-sm text-secondary not-empty:pt-3">
              {isSearching ? t('allWork.searching') : filter.words.trim() ? t('allWork.found', { count: rows.length }) : hasOlder && (!filter.group || filter.group === 'finished') ? t('allWork.olderBySearch') : ''}
            </p>
            {!!found?.failed.length && <p className="pt-1 text-label-sm text-secondary">{t('allWork.searchFailed', { names: sources.filter(source => found.failed.includes(source.id)).map(nameOf).join(', ') })}</p>}
          </div>
          <div className={cn('min-w-0 @3xl:sticky @3xl:top-4', !isCardOpen && 'hidden @3xl:block')} onKeyDown={event => { if (event.key === 'Escape' && isCardOpen && !event.defaultPrevented) hideCard() }}>
            {item && <WorkCard key={item.key} item={item} host={host} now={now} isManyOrganisations={isManyOrganisations} drafts={drafts} onBack={hideCard} />}
          </div>
        </div>
      )}
    </div>
  )
}

function Reading() {
  const { t } = useTranslation()
  return (
    <div role="status" className="rounded-xl border border-border bg-raised p-4" data-testid="all-work-reading">
      <span className="sr-only">{t('allWork.reading')}</span>
      <div aria-hidden="true" className="flex flex-col gap-4 motion-safe:animate-pulse">
        {['w-2/3', 'w-1/2', 'w-3/5', 'w-2/5'].map(width => <div key={width} className="flex flex-col gap-2"><div className={cn('h-2.5 rounded-full border border-transparent bg-foreground/10', width)} /><div className="h-2 w-1/4 rounded-full border border-transparent bg-foreground/5" /></div>)}
      </div>
    </div>
  )
}

interface RowProps { item: WorkItem; group: WorkGroup; now: number; isChosen: boolean; isManyOrganisations: boolean; host: AllWorkHost; onChoose(item: WorkItem): void }

/** Pressed by a key. Such a press has no detail, but in Firefox Enter on a link has one like that of a mouse, and the event says beside it that it came from the keys. */
const isByKey = ({ detail, nativeEvent }: MouseEvent): boolean => detail === 0 || (nativeEvent as { mozInputSource?: number }).mozInputSource === 6

/** Press: shows it beside the list. Enter, or a double press: opens it. */
const Row = memo(function Row({ item, group, now, isChosen, isManyOrganisations, host, onChoose }: RowProps) {
  const { t, i18n } = useTranslation()
  const { href, open } = host.open(item)
  const age = ageWords(item.changedAt, now, i18n.language)
  const side = t(`allWork.side.${item.at.side}`)
  const middle = nowWords(t, item)
  const cost = costWords(item.costUsd, i18n.language)
  const onClick = (event: MouseEvent) => {
    if (!isPlain(event)) return
    event.preventDefault()
    if (isByKey(event)) open()
    else onChoose(item)
  }
  const props = {
    onClick, onDoubleClick: open, tabIndex: isChosen ? 0 : -1, 'aria-current': isChosen ? ('true' as const) : undefined, 'data-work-row': item.key, 'data-testid': 'all-work-row', 'data-state': item.state,
    className: cn('grid w-full grid-cols-[0.75rem_minmax(0,1fr)_auto] items-start gap-x-2 rounded-lg px-1.5 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-accent @3xl:grid-cols-[0.75rem_minmax(0,1.3fr)_minmax(0,1fr)_4rem]', isChosen ? 'bg-accent-tint' : 'hover:bg-fill-hover'),
  }
  const inside = (
    <>
      <span aria-hidden="true" className={cn('mt-1.5 size-2 rounded-full border border-transparent', item.state === 'failed' ? 'bg-destructive' : DOTS[group])} />
      <span className="flex min-w-0 flex-col">
        <span dir="auto" className="text-label font-medium wrap-anywhere">{titleOf(t, item)}</span>
        <span className="text-label-sm text-secondary wrap-anywhere">{[side, ...placeWords(item, isManyOrganisations), age].filter(Boolean).join(' · ')}</span>
        <span className="sr-only">{stateWords(t, item)}</span>
      </span>
      <span dir="auto" className="col-start-2 row-start-2 line-clamp-2 text-label text-secondary wrap-anywhere @3xl:col-start-3 @3xl:row-start-1">{middle}</span>
      <span className="col-start-3 row-start-1 text-end text-label-sm text-secondary tabular-nums @3xl:col-start-4">{cost}</span>
    </>
  )
  return <li className="border-b border-border/60 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto] last:border-b-0">{href ? <a href={href} {...props}>{inside}</a> : <button type="button" {...props}>{inside}</button>}</li>
})
