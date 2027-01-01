/** The list of the review (ONT-6): what waits for a decision, the riskiest first, with its filters and with the choice of several entries. */
import { LoadingRows } from '../../shell/LoadingState'
import { useId, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { STUDIO_MAP_KINDS, STUDIO_MAP_LIMITS, STUDIO_MAP_RISKS } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatNumber } from '../../format'
import { useKeptBar } from '../kept-bar'
import { SUMMARY } from '../layout'
import { SecondaryButton } from '../../pages/page-parts'
import { MoreButton } from '../changes/parts'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { ownerWords, sourceWords } from './entry-words'
import { entryName, kindWord } from './entry-name'
import type { MapItem, MapKey } from './map-entry'
import { entriesOf, isUndecided, waitingOf, type MapSnapshot } from './map-store'
import { useMapText } from './map-text'
import { FIELD, Marks, Problem } from './parts'
import './rule-pair.css'
import { filterCount, keyText, MAP_STATES, NO_FILTERS, sameKey, type MapFilters, type MapState } from './place'

/** Kinds that only a map over several sources has. The filter names them where the map has one. */
const IF_THERE: ReadonlySet<string> = new Set(['thing', 'word', 'match'])

/** An entry that may be approved together with others: nothing that acts, no rule about money and no guess. The company map says itself which ones may (`keeps`). */
export const mayGoTogether = (item: MapItem): boolean => (item.keeps === undefined ? item.alone : item.keeps) === null && isUndecided(item) && item.digest !== null

export interface MapListProps {
  snapshot: MapSnapshot
  open: MapKey | null
  hrefOf(key: MapKey): string
  onOpen(): void
  onFilters(filters: MapFilters): void
  onMore(): void
  onRetry(): void
  /** The entries that were chosen, by `kind/id`. */
  chosen: ReadonlyMap<string, MapItem>
  /** Null: this person approves nothing, so nothing can be chosen. */
  onChoose: ((items: readonly MapItem[], isChosen: boolean) => void) | null
  onLookAtChosen(): void
  /** Another bar with filters than the one of a project. */
  bar?: ReactNode
  /** What stands there when nothing is in the list, where the page knows it better. */
  empty?: string | null
  /** What a row says, where a map has more to say of an entry than a project. `isWithOthers`: whoever looks approved it, and somebody else has to do so too. */
  rowOf?(item: MapItem, isWithOthers: boolean): ReactNode
}

export function Filter<T extends string>({ label, value, none, options, onChange }: { label: string; value: T | null; none: string; options: readonly { value: T; label: string }[]; onChange(value: T | null): void }) {
  const id = useId()
  // A filter from an old link that nothing has any more is still shown, so that it can be taken off
  const all = value !== null && !options.some((one) => one.value === value) ? [...options, { value, label: value }] : options
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} value={value ?? ''} onChange={(event) => onChange((event.target.value || null) as T | null)} className={`${FIELD} h-8 w-full text-label-sm`}>
        <option value="">{none}</option>
        {all.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
      </select>
    </div>
  )
}

export function MapFiltersBar({ snapshot: { about, filters }, onFilters }: Pick<MapListProps, 'snapshot' | 'onFilters'>) {
  const t = useMapText()
  const id = useId()
  const [search, setSearch] = useTypedSearch(filters.search, (next) => onFilters({ ...filters, search: next }))
  const facets = about?.facets
  const count = (words: string, value: number | undefined) => (value === undefined ? words : t('studio.map.filter.withCount', { name: words, count: value, number: formatNumber(value) }))
  const states = about?.states
  const countOf = (state: MapState) => {
    if (!states) return undefined
    if (state === 'open') return waitingOf(about!)
    return state === 'all' ? entriesOf(about!) : states[state]
  }
  const chosen = filterCount(filters)
  return (
    <div role="search" aria-label={t('studio.map.filter.title')} className="flex min-w-0 flex-col gap-2 border-b border-border bg-sunken px-3 py-3 sm:px-4" data-map-filters="">
      <div className="grid min-w-0 grid-cols-1 gap-2 min-[22rem]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-state`} className="text-label-sm font-medium">{t('studio.map.filter.state')}</label>
          <select id={`${id}-state`} value={filters.state} onChange={(event) => onFilters({ ...filters, state: event.target.value as MapState })} className={`${FIELD} h-8 w-full text-label-sm`}>
            {MAP_STATES.map((state) => <option key={state} value={state}>{count(t(`studio.map.filter.states.${state}`), countOf(state))}</option>)}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('studio.map.filter.search')}</label>
          <LookFor id={`${id}-search`} dir="auto" maxLength={200} value={search} onLook={setSearch} className={`${FIELD} h-8 w-full text-label-sm`} />
        </div>
      </div>
      <details open={chosen > 0 || undefined} className="min-w-0">
        <summary className={SUMMARY}>{chosen > 0 ? t('studio.map.filter.moreCount', { count: chosen }) : t('studio.map.filter.more')}</summary>
        <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 min-[22rem]:grid-cols-2">
          <Filter label={t('studio.map.filter.kind')} none={t('studio.map.filter.any')} value={filters.kind} onChange={(kind) => onFilters({ ...filters, kind })} options={STUDIO_MAP_KINDS.filter((kind) => !IF_THERE.has(kind) || filters.kind === kind || facets?.kinds.some(({ value }) => value === kind)).map((kind) => ({ value: kind, label: count(kindWord(t, kind), facets && (facets.kinds.find(({ value }) => value === kind)?.count ?? 0)) }))} />
          <Filter label={t('studio.map.filter.risk')} none={t('studio.map.filter.any')} value={filters.risk} onChange={(risk) => onFilters({ ...filters, risk })} options={STUDIO_MAP_RISKS.map((risk) => ({ value: risk, label: count(t(`studio.map.risk.${risk}`), facets && (facets.risks.find(({ value }) => value === risk)?.count ?? 0)) }))} />
          <Filter label={t('studio.map.filter.owner')} none={t('studio.map.filter.any')} value={filters.owner} onChange={(owner) => onFilters({ ...filters, owner })} options={(facets?.owners ?? []).map(({ value, count: many }) => ({ value: value ?? 'none', label: count(ownerWords(t, value), many) }))} />
          <Filter label={t('studio.map.filter.source')} none={t('studio.map.filter.any')} value={filters.source} onChange={(source) => onFilters({ ...filters, source })} options={(facets?.sources ?? []).map(({ value, count: many }) => ({ value, label: count(sourceWords(t, value), many) }))} />
        </div>
        {chosen > 0 && <button type="button" onClick={() => onFilters({ ...NO_FILTERS, state: filters.state, search: filters.search })} className="mt-2 rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-clear-filters="">{t('studio.map.filter.clear')}</button>}
      </details>
    </div>
  )
}

/** Approved, or still to decide: what the state says in words beside it, or what the filter above the list says. */
function Sign({ item }: { item: MapItem }) {
  return item.state === 'approved' ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.5} /> : <span aria-hidden="true" className="map-row-sign" />
}

export function MapList({ snapshot, open, hrefOf, onOpen, onFilters, onMore, onRetry, chosen, onChoose, onLookAtChosen, bar, empty, rowOf }: MapListProps): ReactNode {
  const t = useMapText()
  const barRef = useKeptBar()
  const { about, entries, next, error, reading, filters } = snapshot
  const together = entries.filter(mayGoTogether).slice(0, STUDIO_MAP_LIMITS.together)
  /** Names stand below each other, also where only some of the rows have a box. */
  const hasBoxes = onChoose !== null && together.length > 0
  const isFull = chosen.size >= STUDIO_MAP_LIMITS.together
  const withState = filters.state === 'open' || filters.state === 'all'
  const isWhole = Object.values(about?.states ?? {}).every((count) => count === 0)
  const mine = new Set(about?.approvedByYou.keys.map(keyText))
  return (
    <>
      {bar ?? <MapFiltersBar snapshot={snapshot} onFilters={onFilters} />}
      {error !== null && <div className="p-3 sm:p-4"><Problem error={error} onRetry={onRetry} reading={reading} /></div>}
      {!about && error === null && <LoadingRows label={t('studio.map.loading')} className="p-4" />}
      {about && (
        <div className="flex min-w-0 flex-1 flex-col">
          <p role="status" data-aside="" className="px-3 pt-3 text-label-sm text-secondary sm:px-4" data-map-total={about.total}>{t('studio.map.total', { count: about.total, number: formatNumber(about.total) })}</p>
          <div className="min-w-0 flex-1 px-3 py-2 sm:px-4 min-[50rem]:min-h-0 min-[50rem]:basis-36 min-[50rem]:overflow-y-auto [@media(max-height:40rem)]:min-[50rem]:basis-64" aria-busy={reading} data-keeps-place="list">
            {entries.length === 0 && !reading && (
              <p className="rounded-lg border border-dashed border-border bg-sunken p-4 text-label-sm text-secondary" data-map-empty="">{empty ?? t(isWhole ? 'studio.map.empty.map' : filters.state === 'open' && filterCount(filters) === 0 && filters.search === '' ? 'studio.map.empty.open' : 'studio.map.empty.filter')}</p>
            )}
            <ul role="list" aria-label={t('studio.map.listLabel')} className="flex min-w-0 flex-col gap-1">
              {entries.map((item) => {
                const key = keyText(item)
                const isOpen = sameKey(open, item)
                const name = entryName(item)
                return (
                  <li key={key} className="map-row" data-row-open={isOpen || undefined} data-map-row={key}>
                    {onChoose !== null && mayGoTogether(item) ? (
                      // The whole edge of the row, so that a finger beside the box does not open the entry. On a small screen the box itself is
                      // as large as a finger needs it.
                      <label className="-my-2.5 -ms-3 -me-2 flex shrink-0 items-start self-stretch py-2.5 ps-3 pe-2">
                        <input type="checkbox" checked={chosen.has(key)} disabled={isFull && !chosen.has(key)} onChange={(event) => onChoose([item], event.target.checked)} aria-label={t('studio.map.together.choose', { name })} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] max-[49.99rem]:mt-0 max-[49.99rem]:size-6" />
                      </label>
                    ) : rowOf === undefined ? <Sign item={item} /> : hasBoxes && <span aria-hidden="true" className="w-4 shrink-0 max-[49.99rem]:w-6" />}
                    {/* the line of the open one goes under its words, and not through them */}
                    <ShellLink href={hrefOf(item)} onClick={onOpen} aria-current={isOpen ? 'true' : undefined} className="-mb-1 flex min-w-0 flex-1 flex-col gap-0.5 pb-1">
                      {rowOf ? rowOf(item, mine.has(key)) : (
                        <>
                          <span dir="auto" className="text-label font-semibold wrap-anywhere">{name}</span>
                          <Marks item={item} withState={withState && item.state !== 'draft'} isWithOthers={mine.has(key)} />
                          <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{[ownerWords(t, item.owner), ...item.sources.slice(0, 2).map((source) => sourceWords(t, source))].join(', ')}</span>
                        </>
                      )}
                    </ShellLink>
                  </li>
                )
              })}
            </ul>
            {next !== null && <MoreButton onMore={onMore} reading={reading} className="mt-3 w-full" data-map-more="">{t('studio.map.more', { number: formatNumber(about.total - entries.length) })}</MoreButton>}
          </div>
          {onChoose && (together.length > 1 || chosen.size > 0) && (
            <div ref={barRef} data-kept-bar="" className="kept-bar flex min-w-0 flex-wrap items-center gap-2 border-t border-border bg-background px-3 py-2 sm:px-4 max-[49.99rem]:sticky max-[49.99rem]:bottom-0" data-map-chosen={chosen.size}>
              {chosen.size > 0 && <SecondaryButton onClick={onLookAtChosen} data-look-at-chosen="">{t('studio.map.together.lookAt', { count: chosen.size })}</SecondaryButton>}
              {/* One button that changes its words, so that it keeps the focus */}
              <button
                type="button" onClick={() => (chosen.size === 0 ? onChoose(together, true) : onChoose([...chosen.values()], false))} {...(chosen.size === 0 ? { 'data-choose-all': '' } : { 'data-choose-none': '' })}
                className="rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {chosen.size === 0 ? t('studio.map.together.chooseAll', { count: together.length }) : t('studio.map.together.chooseNone')}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  )
}
