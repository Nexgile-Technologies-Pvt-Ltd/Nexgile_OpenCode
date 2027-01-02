/**
 * The units of the organisation as a tree of links (ORG-3, docs/agents/units.md): the whole organisation at the top, and each unit below the one
 * that it belongs to. A small tree is open. In a large one only the way to the chosen unit is, and a search finds the others.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, ChevronRight } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioUnit } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { holdsWords } from '../../shell/find-words'
import { ShellLink } from '../../shell/ShellLink'
import { MoreButton } from '../changes/parts'
import { CARD } from '../layout'
import { studioUnitsPath } from '../paths'
import { FIELD } from '../release/parts'
import { treeOf, wayTo, wayWords, type Branch, type UnitId } from './unit-words'
import { useFindInAddress } from '../find-in-address'
import { useKeptMost, useKeptTurned } from '../kept-place'

/** So many units are all open at first. */
const OPEN = 50
/** Fewer than this are seen at once: they need no search. */
const FEW = 12
/** So many units that a search finds are drawn at first, and with each press on "Show more". */
const STEP = 100

export interface TreeProps {
  units: readonly StudioUnit[]
  /** Null: the whole organisation. */
  chosen: UnitId
  orgName: string
  orgSlug: string
}

const LINK = 'flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-label wrap-anywhere hover:bg-fill-hover aria-[current]:bg-fill-selected aria-[current]:font-semibold max-md:min-h-11'

export function Tree({ units, chosen, orgName, orgSlug }: TreeProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useFindInAddress('find')
  const [most, setMost] = useKeptMost('units', STEP)
  /** What the person opened and closed. */
  const [byHand, setByHand] = useKeptTurned('units.open')
  const way = new Set(wayTo(units, chosen).slice(0, -1).map((unit) => unit.id))
  // Whoever goes to a unit sees where it stands, also below one that they closed
  const [was, setWas] = useState(chosen)
  if (was !== chosen) {
    setWas(chosen)
    setByHand(new Map([...byHand].filter(([unitId]) => !way.has(unitId))))
  }
  const isOpen = (unitId: string): boolean => byHand.get(unitId) ?? (units.length <= OPEN || way.has(unitId))
  const linkTo = (unit: StudioUnit, more?: string) => (
    <ShellLink href={studioUnitsPath(orgSlug, unit.id)} aria-current={unit.id === chosen ? 'page' : undefined} className={LINK} data-unit-link={unit.id}>
      <span className="min-w-0"><bdi>{written(unit.name)}</bdi>{more && <bdi className="block text-label-sm font-normal text-secondary">{more}</bdi>}</span>
    </ShellLink>
  )
  const branch = ({ unit, below }: Branch) => {
    const name = written(unit.name)
    const open = isOpen(unit.id)
    return (
      <li key={unit.id} className="min-w-0" data-unit-branch={unit.id}>
        <div className="flex min-w-0 items-start gap-0.5">
          {below.length > 0 ? (
            <button
              type="button" aria-expanded={open} aria-controls={open ? `${id}-${unit.id}` : undefined} aria-label={t('studio.unit.tree.below', { name })} onClick={() => setByHand(new Map(byHand).set(unit.id, !open))}
              className="grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none max-md:size-11" data-unit-open=""
            ><ChevronRight aria-hidden="true" className={`size-4 motion-safe:transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`} /></button>
          ) : <span className="size-9 shrink-0 max-md:size-11" />}
          {linkTo(unit)}
        </div>
        {below.length > 0 && open && <ul role="list" id={`${id}-${unit.id}`} className="ms-4 min-w-0 border-s border-border ps-1 max-md:ms-2">{below.map(branch)}</ul>}
      </li>
    )
  }
  const isSearched = words.trim() !== ''
  const found = isSearched ? units.filter(({ name }) => holdsWords(words, name)) : []
  return (
    <nav aria-label={t('studio.unit.tree.label')} className={`${CARD} gap-2 max-lg:max-h-96 max-lg:overflow-y-auto`} data-units-tree={units.length}>
      <ShellLink href={studioUnitsPath(orgSlug)} aria-current={chosen === null ? 'page' : undefined} className={`${LINK} font-semibold`} data-unit-link="company">
        <Building2 aria-hidden="true" className="size-4 shrink-0 text-accent" /><bdi className="min-w-0">{written(orgName)}</bdi>
      </ShellLink>
      {units.length > FEW && (
        <div role="search" className="flex min-w-0 flex-col gap-1 px-1">
          <label htmlFor={`${id}-find`} className="text-label-sm font-medium">{t('studio.unit.tree.find')}</label>
          <input id={`${id}-find`} type="search" dir="auto" maxLength={200} value={words} onChange={(event) => { setWords(event.target.value); setMost(STEP) }} className={`${FIELD} h-9 w-full text-label-sm`} data-unit-find="" />
          <p role="status" className="text-label-sm text-secondary empty:sr-only" data-unit-found={isSearched ? found.length : undefined}>
            {isSearched && t('studio.unit.tree.found', { count: found.length, number: formatNumber(found.length) })}
          </p>
        </div>
      )}
      {isSearched
        ? found.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-0.5">{found.slice(0, most).map((unit) => <li key={unit.id} className="flex min-w-0">{linkTo(unit, wayWords(units, unit.parentId))}</li>)}</ul>
        : <ul role="list" className="flex min-w-0 flex-col gap-0.5">{treeOf(units).map(branch)}</ul>}
      {isSearched && found.length > most && <MoreButton reading={false} onMore={() => setMost(most + STEP)} className="self-center">{t('studio.access.more', { number: formatNumber(found.length - most) })}</MoreButton>}
    </nav>
  )
}
