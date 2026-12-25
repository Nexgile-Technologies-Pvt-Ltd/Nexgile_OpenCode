/** The list of the review (ONT-6): what waits for a decision, the riskiest first, with its filters and with the choice of several entries. */
import { LoadingRows } from '../../shell/LoadingState'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_MAP_KINDS, STUDIO_MAP_LIMITS, STUDIO_MAP_RISKS, type StudioMapItem, type StudioMapKey } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { kindWord, ownerWords, sourceWords } from './entry-words'
import { waits, type MapSnapshot } from './map-store'
import { FIELD, Marks, Problem } from './parts'
import { filterCount, keyText, MAP_STATES, NO_FILTERS, sameKey, type MapFilters, type MapState } from './place'

/** An entry that may be approved together with others: nothing that acts, no rule about money and no guess. */
export const mayGoTogether = (item: StudioMapItem): boolean => item.alone === null && waits(item) && item.digest !== null

export interface MapListProps {
  snapshot: MapSnapshot
  open: StudioMapKey | null
  hrefOf(key: StudioMapKey): string
  onOpen(): void
  onFilters(filters: MapFilters): void
  onMore(): void
  onRetry(): void
  /** The entries that were chosen, by `kind/id`. */
  chosen: ReadonlyMap<string, StudioMapItem>
  /** Null: this person approves nothing, so nothing can be chosen. */
  onChoose: ((items: readonly StudioMapItem[], isChosen: boolean) => void) | null
  onLookAtChosen(): void
}

function Filter<T extends string>({ label, value, none, options, onChange }: { label: string; value: T | null; none: string; options: readonly { value: T; label: string }[]; onChange(value: T | null): void }) {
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

const SEARCH_AFTER_MS = 300

export function MapFiltersBar({ snapshot: { about, filters }, onFilters }: Pick<MapListProps, 'snapshot' | 'onFilters'>) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState(filters.search)
  useEffect(() => setSearch(filters.search), [filters.search])
  useEffect(() => {
    if (search.trim() === filters.search.trim()) return
    const timer = setTimeout(() => onFilters({ ...filters, search }), SEARCH_AFTER_MS)
    return () => clearTimeout(timer)
  }, [search, filters, onFilters])
  const facets = about?.facets
  const count = (words: string, value: number | undefined) => (value === undefined ? words : t('studio.map.filter.withCount', { name: words, count: value, number: formatNumber(value) }))
  const states = about?.states
  const countOf = (state: MapState) => {
    if (!states) return undefined
    if (state === 'open') return states.draft + states.tested + states.outdated
    return state === 'all' ? Object.values(states).reduce((sum, one) => sum + one, 0) : states[state]
  }
  const chosen = filterCount(filters)
  return (
    <div role="search" aria-label={t('studio.map.filter.title')} className="flex min-w-0 flex-col gap-2 border-b border-border bg-background px-3 py-3 sm:px-4" data-map-filters="">
      <div className="grid min-w-0 grid-cols-1 gap-2 min-[22rem]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-state`} className="text-label-sm font-medium">{t('studio.map.filter.state')}</label>
          <select id={`${id}-state`} value={filters.state} onChange={(event) => onFilters({ ...filters, state: event.target.value as MapState })} className={`${FIELD} h-8 w-full text-label-sm`}>
            {MAP_STATES.map((state) => <option key={state} value={state}>{count(t(`studio.map.filter.states.${state}`), countOf(state))}</option>)}
          </select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('studio.map.filter.search')}</label>
          <input id={`${id}-search`} type="search" dir="auto" maxLength={200} value={search} onChange={(event) => setSearch(event.target.value)} className={`${FIELD} h-8 w-full text-label-sm`} />
        </div>
      </div>
      <details open={chosen > 0 || undefined} className="min-w-0">
        <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{chosen > 0 ? t('studio.map.filter.moreCount', { count: chosen }) : t('studio.map.filter.more')}</summary>
        <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 min-[22rem]:grid-cols-2">
          <Filter label={t('studio.map.filter.kind')} none={t('studio.map.filter.any')} value={filters.kind} onChange={(kind) => onFilters({ ...filters, kind })} options={STUDIO_MAP_KINDS.map((kind) => ({ value: kind, label: count(kindWord(t, kind), facets && (facets.kinds.find(({ value }) => value === kind)?.count ?? 0)) }))} />
          <Filter label={t('studio.map.filter.risk')} none={t('studio.map.filter.any')} value={filters.risk} onChange={(risk) => onFilters({ ...filters, risk })} options={STUDIO_MAP_RISKS.map((risk) => ({ value: risk, label: count(t(`studio.map.risk.${risk}`), facets && (facets.risks.find(({ value }) => value === risk)?.count ?? 0)) }))} />
          <Filter label={t('studio.map.filter.owner')} none={t('studio.map.filter.any')} value={filters.owner} onChange={(owner) => onFilters({ ...filters, owner })} options={(facets?.owners ?? []).map(({ value, count: many }) => ({ value: value ?? 'none', label: count(ownerWords(t, value), many) }))} />
          <Filter label={t('studio.map.filter.source')} none={t('studio.map.filter.any')} value={filters.source} onChange={(source) => onFilters({ ...filters, source })} options={(facets?.sources ?? []).map(({ value, count: many }) => ({ value, label: count(sourceWords(t, value), many) }))} />
        </div>
        {chosen > 0 && <button type="button" onClick={() => onFilters({ ...NO_FILTERS, state: filters.state, search: filters.search })} className="mt-2 rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-clear-filters="">{t('studio.map.filter.clear')}</button>}
      </details>
    </div>
  )
}

export function MapList({ snapshot, open, hrefOf, onOpen, onFilters, onMore, onRetry, chosen, onChoose, onLookAtChosen }: MapListProps): ReactNode {
  const { t } = useTranslation()
  const { about, entries, next, error, reading, filters } = snapshot
  const together = entries.filter(mayGoTogether).slice(0, STUDIO_MAP_LIMITS.together)
  const isFull = chosen.size >= STUDIO_MAP_LIMITS.together
  const withState = filters.state === 'open' || filters.state === 'all'
  const isWhole = Object.values(about?.states ?? {}).every((count) => count === 0)
  return (
    <>
      <MapFiltersBar snapshot={snapshot} onFilters={onFilters} />
      {error !== null && <div className="flex flex-col items-start gap-2 p-3 sm:p-4"><Problem error={error} /><SecondaryButton onClick={onRetry} disabled={reading}>{t('common.retry')}</SecondaryButton></div>}
      {!about && error === null && <LoadingRows label={t('studio.map.loading')} className="p-4" />}
      {about && (
        <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0">
          <p role="status" className="px-3 pt-3 text-label-sm text-secondary sm:px-4" data-map-total={about.total}>{t('studio.map.total', { count: about.total, number: formatNumber(about.total) })}</p>
          <div className="min-w-0 flex-1 px-3 py-2 sm:px-4 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto" aria-busy={reading}>
            {entries.length === 0 && !reading && (
              <p className="py-6 text-label" data-map-empty="">{t(isWhole ? 'studio.map.empty.map' : filters.state === 'open' && filterCount(filters) === 0 && filters.search === '' ? 'studio.map.empty.open' : 'studio.map.empty.filter')}</p>
            )}
            <ul role="list" aria-label={t('studio.map.listLabel')} className="flex min-w-0 flex-col gap-1.5">
              {entries.map((item) => {
                const key = keyText(item)
                const isOpen = sameKey(open, item)
                const name = item.title.trim() || item.id
                return (
                  <li key={key} className={`flex min-w-0 items-start gap-2 rounded-lg border p-2.5 ${isOpen ? 'border-accent bg-fill-selected' : 'border-border bg-raised hover:bg-sunken'}`} data-map-row={key}>
                    {onChoose && (mayGoTogether(item) ? (
                      // The whole edge of the row, so that a finger beside the box does not open the entry
                      <label className="-my-2.5 -ms-2.5 -me-2 flex shrink-0 items-start self-stretch py-2.5 ps-2.5 pe-2">
                        <input type="checkbox" checked={chosen.has(key)} disabled={isFull && !chosen.has(key)} onChange={(event) => onChoose([item], event.target.checked)} aria-label={t('studio.map.together.choose', { name })} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
                      </label>
                    ) : <span aria-hidden="true" className="size-4 shrink-0" />)}
                    <ShellLink href={hrefOf(item)} onClick={onOpen} aria-current={isOpen ? 'true' : undefined} className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <Marks item={item} withState={withState && item.state !== 'draft'} />
                      <span dir="auto" className="text-label font-semibold wrap-anywhere">{name}</span>
                      <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{[ownerWords(t, item.owner), ...item.sources.slice(0, 2).map((source) => sourceWords(t, source))].join(', ')}</span>
                    </ShellLink>
                  </li>
                )
              })}
            </ul>
            {next !== null && <SecondaryButton onClick={onMore} className="mt-3 w-full" data-map-more="">{t('studio.map.more', { number: formatNumber(about.total - entries.length) })}</SecondaryButton>}
          </div>
          {onChoose && (together.length > 1 || chosen.size > 0) && (
            <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border bg-background px-3 py-2 sm:px-4 max-[49.99rem]:sticky max-[49.99rem]:bottom-0" data-map-chosen={chosen.size}>
              {chosen.size === 0
                ? <button type="button" onClick={() => onChoose(together, true)} className="rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-choose-all="">{t('studio.map.together.chooseAll', { count: together.length })}</button>
                : <>
                    <SecondaryButton onClick={onLookAtChosen} data-look-at-chosen="">{t('studio.map.together.lookAt', { count: chosen.size })}</SecondaryButton>
                    <button type="button" onClick={() => onChoose([...chosen.values()], false)} className="rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-choose-none="">{t('studio.map.together.chooseNone')}</button>
                  </>}
            </div>
          )}
        </div>
      )}
    </>
  )
}
