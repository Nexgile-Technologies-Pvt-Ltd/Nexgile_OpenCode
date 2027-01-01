/** KNW-1: one of many places, for something that goes there: the folders of the files, or the pages of the requirements (KNW-3). Of many, a search finds one. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Folder, type LucideIcon } from 'lucide-react'
import { FoundSaid } from '../components/FoundSaid'
import { ListSearch, SEARCH_IN_WINDOW } from '../components/ListSearch'

/** One place: how far it stands to the right, where that is in words, and why it cannot be chosen. */
export interface PlaceRow {
  id: string
  name: string
  path: string
  level: number
  note: string | null
  isPage: boolean
}

const SEARCH_FROM = 9

export interface PlaceListProps {
  places: readonly PlaceRow[]
  /** The top of them, which is a place too: its words, and why it cannot be chosen. */
  top: { name: string; note: string | null }
  label: string
  searchLabel: string
  /** Undefined: none yet. */
  value: string | null | undefined
  busy: boolean
  onChange(to: string | null): void
}

export function PlaceList({ places, top, label, searchLabel, value, busy, onChange }: PlaceListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [filter, setFilter] = useState('')
  const words = filter.trim().toLowerCase()
  const shown = words === '' ? places : places.filter(({ path }) => [path, path.replaceAll(' / ', ' ')].some((where) => where.toLowerCase().includes(words)))
  const option = (to: string | null, name: string, level: number, note: string | null, Icon: LucideIcon | null) => (
    <label key={to ?? 'top'} className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-label-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${note ? 'opacity-60' : 'hover:bg-hover'}`} style={{ paddingInlineStart: `${level * 0.75}rem` }}>
      <input type="radio" name={`${id}-to`} checked={value === to} disabled={note !== null || busy} onChange={() => onChange(to)} data-knowledge-move-to={to ?? 'top'} />
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />}
      <span className="min-w-0 wrap-anywhere">{name}</span>
      {note && <span className="shrink-0 text-muted-foreground">{note}</span>}
    </label>
  )
  return (
    <>
      {places.length >= SEARCH_FROM && (
        <div className={SEARCH_IN_WINDOW}>
          <ListSearch aria-label={searchLabel} placeholder={searchLabel} value={filter} maxLength={120} onChange={(event) => setFilter(event.target.value)} />
        </div>
      )}
      <FoundSaid isFiltered={words !== ''} words={words !== '' && shown.length === 0 ? t('specs.knowledge.tree.nothingFound') : t('specs.knowledge.places.found', { count: shown.length })} />
      <fieldset className="flex min-w-0 flex-col gap-0.5" data-knowledge-move-places={shown.length}>
        <legend className="sr-only">{label}</legend>
        {words === '' && option(null, top.name, 1, top.note, null)}
        {shown.map((place) => option(place.id, words === '' ? place.name : place.path, words === '' ? place.level : 1, place.note, place.isPage ? FileText : Folder))}
        {words !== '' && shown.length === 0 && <p className="text-label-sm text-muted-foreground">{t('specs.knowledge.tree.nothingFound')}</p>}
      </fieldset>
    </>
  )
}
