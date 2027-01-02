/** How somebody finds an entry of the company map (CMP-4): words, the five counts that most people look for, and behind a button everything else. */
import { useId, useState } from 'react'
import { ListFilter, Search } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { COMPANY_MAP_KINDS, STUDIO_MAP_RISKS, type CompanyMapKind } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { useTypedSearch } from '../shell/use-typed-search'
import { kindWord, sourceWords } from '../studio/ontology/entry-name'
import { Filter } from '../studio/ontology/MapList'
import { entriesOf, type MapSnapshot, waitingOf } from '../studio/ontology/map-store'
import { useMapText } from '../studio/ontology/map-text'
import { FIELD } from '../studio/ontology/parts'
import { MAP_STATES, type MapState } from '../studio/ontology/place'
import { ownerWord } from './graph/words'
import { ALL, filtersChosen, type CompanyFilters } from './place'
import { useSourceName } from './sources'

/** What people look for most. Each of them is one press. */
const QUICK = ['thing', 'link', 'number', 'word'] as const satisfies readonly CompanyMapKind[]

const CHIP = 'inline-flex min-h-7 items-center gap-1.5 rounded-full border border-border bg-background px-2.5 text-label-sm font-medium hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:bg-accent-tint aria-pressed:text-accent max-[49.99rem]:min-h-9'

export interface FiltersBarProps {
  snapshot: MapSnapshot<CompanyFilters>
  onFilters(filters: CompanyFilters): void
}

export function FiltersBar({ snapshot: { about, filters }, onFilters }: FiltersBarProps) {
  const t = useMapText()
  const id = useId()
  const nameOf = useSourceName()
  const [search, setSearch] = useTypedSearch(filters.search, (next) => onFilters({ ...filters, search: next }))
  const { states, facets, may } = about ?? {}
  // drafts are for the people who write or approve: for everybody else nothing waits for a decision
  const seesDrafts = may === undefined || may.write || may.approve
  const isQuick = (QUICK as readonly (string | null)[]).includes(filters.kind)
  // what a chip says already is not counted again behind the button
  const chosen = filtersChosen(filters) - (isQuick ? 1 : 0) + (filters.state === 'all' || filters.state === 'open' ? 0 : 1)
  const [isOpen, setIsOpen] = useState(chosen > 0)
  const count = (words: string, value: number | undefined) => (value === undefined ? words : t('studio.map.filter.withCount', { name: words, count: value, number: formatNumber(value) }))
  const ofKind = (kind: CompanyMapKind) => facets && (facets.kinds.find(({ value }) => value === kind)?.count ?? 0)
  const open = about ? waitingOf(about) : undefined
  const countOf = (state: MapState) => states && (state === 'open' ? open : state === 'all' ? entriesOf(about!) : states[state])
  const chip = (words: string, number: number | undefined, isOn: boolean, press: () => void, name: string) => (
    <button key={name} type="button" aria-pressed={isOn} onClick={press} className={CHIP} data-quick={name}>{words}{number !== undefined && <span className={isOn ? '' : 'text-secondary'}>{formatNumber(number)}</span>}</button>
  )
  const owners = (facets?.owners ?? []).map(({ value, count: many, name }) => ({ value: value ?? 'none', label: count(name ? written(name) : ownerWord(t, value ?? undefined), many) }))
  // from a link to the entries of somebody who has left since: they stand there together with the others who have, and nobody reads an id
  if (facets && filters.owner?.startsWith('person:') && !owners.some(({ value }) => value === filters.owner)) owners.push({ value: filters.owner, label: ownerWord(t, filters.owner) })
  return (
    <div role="search" aria-label={t('companyMap.find.title')} className="flex min-w-0 flex-col gap-2 border-b border-border bg-sunken px-3 py-3 sm:px-4" data-map-filters="">
      {/* on paper only when it says which entries are left out */}
      <div className="flex min-w-0 items-center gap-2" data-print-hide={search.trim() === '' && chosen === 0 ? '' : undefined}>
        <span className="relative flex min-w-0 flex-1 items-center">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
          <input type="search" dir="auto" maxLength={200} aria-label={t('companyMap.find.words')} placeholder={t('companyMap.find.words')} value={search} onChange={(event) => setSearch(event.target.value)} className={`${FIELD} h-9 w-full ps-8 text-label`} />
        </span>
        <button type="button" aria-expanded={isOpen} aria-controls={`${id}-more`} onClick={() => setIsOpen(!isOpen)} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-label-sm font-medium shadow-lift-1 hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-more-filters={chosen}>
          <ListFilter aria-hidden="true" className="size-4" />{chosen > 0 ? t('companyMap.find.filterCount', { count: chosen, number: formatNumber(chosen) }) : t('companyMap.find.filter')}
        </button>
      </div>
      <div role="group" aria-label={t('companyMap.find.quick')} className={`flex min-w-0 flex-wrap gap-1.5 ${about ? '' : 'invisible'}`}>
        {seesDrafts && chip(t('companyMap.state.toDecide'), open, filters.state === 'open', () => onFilters({ ...filters, state: filters.state === 'open' ? 'all' : 'open' }), 'open')}
        {QUICK.filter((kind) => filters.kind === kind || ofKind(kind) !== 0).map((kind) => chip(t(`companyMap.kinds.${kind}`), ofKind(kind), filters.kind === kind, () => onFilters({ ...filters, kind: filters.kind === kind ? null : kind }), kind))}
      </div>
      <div id={`${id}-more`} hidden={!isOpen} className="min-w-0">
        <div className="grid min-w-0 grid-cols-1 gap-2 min-[22rem]:grid-cols-2">
          <Filter label={t('studio.map.filter.state')} none={count(t('studio.map.filter.states.all'), countOf('all'))} value={filters.state === 'all' ? null : filters.state} onChange={(state) => onFilters({ ...filters, state: state ?? 'all' })} options={MAP_STATES.filter((state) => state !== 'all').map((state) => ({ value: state, label: count(t(`studio.map.filter.states.${state}`), countOf(state)) }))} />
          <Filter label={t('studio.map.filter.kind')} none={t('studio.map.filter.any')} value={filters.kind} onChange={(kind) => onFilters({ ...filters, kind })} options={COMPANY_MAP_KINDS.map((kind) => ({ value: kind, label: count(kindWord(t, kind), ofKind(kind)) }))} />
          <Filter label={t('studio.map.filter.source')} none={t('studio.map.filter.any')} value={filters.source} onChange={(source) => onFilters({ ...filters, source })} options={(facets?.sources ?? []).map(({ value, count: many }) => ({ value, label: count(value.startsWith('database ') ? nameOf(value) : sourceWords(t, value), many) }))} />
          <Filter label={t('studio.map.filter.owner')} none={t('studio.map.filter.any')} value={filters.owner} onChange={(owner) => onFilters({ ...filters, owner })} options={owners} />
          <Filter label={t('companyMap.area')} none={t('studio.map.filter.any')} value={filters.area} onChange={(area) => onFilters({ ...filters, area })} options={(facets?.areas ?? []).map(({ value, count: many }) => ({ value: value ?? 'none', label: count(value ?? t('companyMap.noArea'), many) }))} />
          <Filter label={t('studio.map.filter.risk')} none={t('studio.map.filter.any')} value={filters.risk} onChange={(risk) => onFilters({ ...filters, risk })} options={STUDIO_MAP_RISKS.map((risk) => ({ value: risk, label: count(t(`studio.map.risk.${risk}`), facets && (facets.risks.find(({ value }) => value === risk)?.count ?? 0)) }))} />
        </div>
        {(chosen > 0 || isQuick || filters.state !== 'all') && <button type="button" onClick={() => onFilters({ ...ALL, search: filters.search })} className="mt-2 rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-clear-filters="">{t('studio.map.filter.clear')}</button>}
      </div>
    </div>
  )
}
