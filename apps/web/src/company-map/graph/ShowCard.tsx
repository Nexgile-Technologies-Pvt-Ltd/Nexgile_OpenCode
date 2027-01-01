/** What of the map is shown, and how it is grouped (GRF-1). All of it stands in the address of the page. */
import { useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type GraphEntry, FIRST_KINDS, GRAPH_KINDS, type GraphGroup, type GraphKind } from '@nexgile/agent-ontology/graph'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { hueColour, huesOf } from './areas'
import { GROUPS, isFiltered, NOTHING_WANTED, STATES, type Wanted } from './address'
import { KIND_ICON, ownerWord, type Names, nameOf, sourceWord, stateWord } from './words'

export interface ShowCardProps {
  entries: readonly GraphEntry[]
  names: Names | undefined
  wanted: Wanted
  groups: readonly Pick<GraphGroup, 'name'>[]
  /** How many stand alone in the whole map. */
  alone: number
  onChange(change: Partial<Wanted>): void
  /** Beside its heading, such as a button that closes it. */
  end?: ReactNode
  /** Below everything else, such as who else looks at the map. */
  children?: ReactNode
}
const CHIP = 'inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-0.5 text-label-sm outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-transparent aria-pressed:bg-accent-tint aria-pressed:font-medium aria-pressed:text-accent pointer-coarse:min-h-11 pointer-coarse:px-3.5 forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-solid'
const FIELD = 'h-8 w-full min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11 pointer-coarse:text-[1rem]'
/** More of them are quicker to choose from a list. */
const MOST_CHIPS = 8

interface Counted {
  value: string
  count: number
}
function counted(entries: readonly GraphEntry[], of: (entry: GraphEntry) => readonly string[]): Counted[] {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    const values = of(entry)
    for (const value of values.length > 0 ? new Set(values) : ['']) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => Number(a.value === '') - Number(b.value === '') || b.count - a.count || (a.value < b.value ? -1 : 1))
}

export function ShowCard({ entries, names, wanted, groups, alone, onChange, end, children }: ShowCardProps) {
  const { t } = useTranslation()
  const heading = useId()
  const { areas, sources, owners, kinds, states } = useMemo(() => ({
    areas: counted(entries, ({ area }) => (area ? [area] : [])),
    sources: counted(entries, (entry) => entry.sources),
    owners: counted(entries, ({ owner }) => (owner ? [owner] : [])),
    kinds: new Map(counted(entries, ({ kind }) => [kind]).map(({ value, count }) => [value, count])),
    states: new Map(counted(entries, ({ state }) => [state]).map(({ value, count }) => [value, count])),
  }), [entries])
  const toggled = <T extends string>(all: readonly T[], chosen: readonly T[], one: T): T[] => all.filter((value) => (value === one ? !chosen.includes(one) : chosen.includes(value)))
  const areaWord = (area: string): string => (area === '' ? t('companyMap.graph.filter.noArea') : nameOf({ title: area, id: area }))
  const hues = useMemo(() => huesOf(entries), [entries])
  const hasAreas = areas.some(({ value }) => value !== '')
  /** The largest ones, which have a colour, are buttons; the others are in a list. */
  const hasManyAreas = areas.length > MOST_CHIPS
  const allKinds = GRAPH_KINDS.filter((kind) => kinds.has(kind) || (wanted.kinds.includes(kind) && !FIRST_KINDS.includes(kind)))
  const allStates = STATES.filter((state) => states.has(state) || (wanted.states.length < STATES.length && wanted.states.includes(state)))
  const allFolded = groups.length > 0 && groups.every(({ name }) => wanted.folded.includes(name))
  return (
    <section aria-labelledby={heading} className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-map-show="">
      <div className="flex min-w-0 items-center gap-2">
        <h2 id={heading} tabIndex={-1} className="flex-1 text-label-lg font-semibold outline-none">{t('companyMap.graph.filter.title')}</h2>
        {end}
      </div>
      {hasAreas && (
        <div className="flex min-w-0 flex-col gap-2">
          <Chips label={t('companyMap.graph.filter.area')}>
            <button type="button" className={CHIP} aria-pressed={wanted.area === null} onClick={() => onChange({ area: null })} data-area-all="">{t('companyMap.graph.filter.allAreas')}</button>
            {(hasManyAreas ? areas.filter(({ value }) => hues.has(value)) : areas).map(({ value, count }) => (
              <button key={value} type="button" className={CHIP} aria-pressed={wanted.area === value} onClick={() => onChange({ area: wanted.area === value ? null : value })} data-area={value}>
                {hues.has(value) && <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-full forced-color-adjust-none" style={{ background: hueColour(hues.get(value)) }} data-hue={hues.get(value)} />}
                <span dir="auto" className="truncate">{areaWord(value)}</span> <span className="tabular-nums">{formatNumber(count)}</span>
              </button>
            ))}
          </Chips>
          {hasManyAreas && <Choice label={t('companyMap.graph.filter.moreAreas')} none={t('companyMap.graph.filter.allAreas')} value={wanted.area} options={areas} wordOf={areaWord} onChange={(area) => onChange({ area })} />}
        </div>
      )}
      <Choice label={t('companyMap.graph.filter.source')} none={t('companyMap.graph.filter.allSources')} value={wanted.source} options={sources} wordOf={(source) => (source === '' ? t('companyMap.graph.filter.noSource') : sourceWord(source, names))} onChange={(source) => onChange({ source })} />
      <Choice label={t('companyMap.graph.filter.owner')} none={t('companyMap.graph.filter.allOwners')} value={wanted.owner} options={owners} wordOf={(owner) => ownerWord(t, owner, names)} onChange={(owner) => onChange({ owner })} />
      <div className="flex min-w-0 flex-col gap-2">
        <Choice label={t('companyMap.graph.filter.group')} none={t('companyMap.graph.filter.noGroups')} value={wanted.by} options={GROUPS.map((value) => ({ value, count: null }))} wordOf={(by) => t(by === 'source' ? 'companyMap.graph.filter.bySource' : by === 'area' ? 'companyMap.graph.filter.byArea' : 'companyMap.graph.filter.byOwner')} onChange={(by) => onChange({ by: GROUPS.find((one) => one === by) ?? null, folded: [] })} />
        {groups.length > 0 && <button type="button" className="self-start rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" onClick={() => onChange({ folded: allFolded ? [] : groups.map(({ name }) => name) })} data-fold-all="">{t(allFolded ? 'companyMap.graph.filter.unfoldAll' : 'companyMap.graph.filter.foldAll')}</button>}
      </div>
      <Chips label={t('companyMap.graph.filter.kinds')}>
        {allKinds.map((kind: GraphKind) => {
          const Icon = KIND_ICON[kind]
          return <button key={kind} type="button" className={CHIP} aria-pressed={wanted.kinds.includes(kind)} onClick={() => onChange({ kinds: toggled(GRAPH_KINDS, wanted.kinds, kind) })} data-kind={kind}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(`companyMap.kinds.${kind}`)} <span className="tabular-nums">{formatNumber(kinds.get(kind) ?? 0)}</span></button>
        })}
      </Chips>
      {allStates.length > 1 && (
        <Chips label={t('companyMap.graph.filter.states')}>
          {allStates.map((state) => <button key={state} type="button" className={CHIP} aria-pressed={wanted.states.includes(state)} onClick={() => onChange({ states: toggled(STATES, wanted.states, state) })} data-state={state}>{stateWord(t, state)} <span className="tabular-nums">{formatNumber(states.get(state) ?? 0)}</span></button>)}
        </Chips>
      )}
      {(kinds.get('thing') ?? 0) > 0 && (
        <label className="flex min-w-0 cursor-pointer items-center gap-2 text-label-sm pointer-coarse:min-h-11">
          <input type="checkbox" checked={wanted.isApart} onChange={(event) => onChange({ isApart: event.target.checked })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-apart="" />
          {t('companyMap.graph.filter.apart')}
        </label>
      )}
      {(alone > 0 || wanted.isAlone) && (
        <label className="flex min-w-0 cursor-pointer items-center gap-2 text-label-sm pointer-coarse:min-h-11">
          <input type="checkbox" checked={wanted.isAlone} onChange={(event) => onChange({ isAlone: event.target.checked })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-alone={alone} />
          {t('companyMap.graph.filter.alone', { count: alone })}
        </label>
      )}
      {(isFiltered(wanted) || wanted.words !== '') && <SecondaryButton className="self-start" onClick={() => onChange(EVERYTHING)} data-show-all="">{t('companyMap.graph.filter.reset')}</SecondaryButton>}
      {children}
    </section>
  )
}
/** No filter. How it is grouped stays. */
export const EVERYTHING: Partial<Wanted> = { kinds: NOTHING_WANTED.kinds, states: NOTHING_WANTED.states, source: null, area: null, owner: null, isAlone: false, words: '' }

function Chips({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
      <p id={id} className="text-label-sm font-medium text-secondary">{label}</p>
      <div className="flex min-w-0 flex-wrap gap-1.5">{children}</div>
    </div>
  )
}
function Choice({ label, none, value, options, wordOf, onChange }: { label: string; none: string; value: string | null; options: ReadonlyArray<{ value: string; count: number | null }>; wordOf(value: string): string; onChange(value: string | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  // one from an old link that nothing has any more is still shown, so that it can be taken off. A letter in front keeps "without" apart from "all"
  const all = value !== null && !options.some((one) => one.value === value) ? [...options, { value, count: 0 }] : options
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium text-secondary">{label}</label>
      <select id={id} value={value === null ? '' : `=${value}`} onChange={({ target }) => onChange(target.value === '' ? null : target.value.slice(1))} className={FIELD}>
        <option value="">{none}</option>
        {all.map((one) => <option key={one.value} value={`=${one.value}`}>{one.count === null ? wordOf(one.value) : t('companyMap.graph.filter.optionCount', { name: wordOf(one.value), count: one.count })}</option>)}
      </select>
    </div>
  )
}
