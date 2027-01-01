/** The projects of the organisation on Studio's start page (STU-4, with the routes of STU-2), and the search in them (#1663). */
import { useDeferredValue, useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, ChevronRight, Lock, StickyNote } from 'lucide-react'
import type { StudioProject } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatNumber, formatRelative } from '../../format'
import { holdsWords } from '../../shell/find-words'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { FILTER_FIELD } from '../layout'
import { studioProjectPath } from '../paths'
import { UnitMark } from '../units/parts'

/** Fewer projects than this are seen at once: they need no search. */
const FEW = 6

export interface ProjectListProps {
  projects: readonly StudioProject[]
  orgSlug: string
  /** The words that are searched, as they stand in the address. */
  search: string
  onSearch(words: string): void
  /** Beside the search: the choice of a unit, when there are units (ORG-3). */
  units?: ReactNode
}

export function ProjectList({ projects, orgSlug, search, onSearch, units }: ProjectListProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(search, onSearch)
  const wanted = useDeferredValue(words)
  const found = useMemo(() => projects.filter(({ title, description }) => holdsWords(wanted, title, description)), [projects, wanted])
  const isSearching = wanted.trim() !== ''
  return (
    <>
      {(projects.length >= FEW || isSearching || words !== '' || units) && (
        <div role="search" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-sunken p-3">
          <label htmlFor={id} className="text-label-sm font-medium">{t('studio.projects.find')}</label>
          <LookFor id={id} dir="auto" maxLength={200} value={words} onLook={setWords} className={`${FILTER_FIELD} h-9 min-w-0 flex-1 basis-48 text-label-sm`} data-find-project="" />
          {units}
          <p role="status" className="text-label-sm text-secondary" data-found={isSearching ? found.length : undefined}>
            {isSearching ? t('studio.projects.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(projects.length) }) : t('studio.projects.count', { count: projects.length, number: formatNumber(projects.length) })}
          </p>
        </div>
      )}
      {found.length === 0 && (isSearching || units) && <p className="py-4 text-label" data-found-none="">{t(isSearching ? 'studio.projects.foundNone' : 'studio.unit.filter.none')}</p>}
      <ul role="list" className="flex flex-col divide-y divide-border rounded-lg border border-border empty:hidden" data-studio-projects={found.length}>
        {found.map(({ id, title, description, updatedAt, updatedBy, access, openNotes, unit }) => (
          <li key={id} className="group relative flex min-w-0 items-center gap-3 px-3 py-3 first:rounded-t-lg last:rounded-b-lg focus-within:bg-accent-tint hover:bg-sunken sm:px-4" data-studio-project-row={id}>
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><Bot aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0 flex-1 space-y-0.5">
              {/* The whole row is the link, and its name is the title alone */}
              <ShellLink href={studioProjectPath(orgSlug, id)} dir="auto" className="block text-label font-semibold wrap-anywhere after:absolute after:inset-0 group-hover:text-accent">{title}</ShellLink>
              {description && <p dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{description}</p>}
              <p className="text-label-sm text-secondary wrap-anywhere">{updatedBy?.name ? t('studio.projects.changedBy', { when: formatRelative(updatedAt), name: updatedBy.name }) : t('studio.projects.changed', { when: formatRelative(updatedAt) })}</p>
              {openNotes !== undefined && <p className="flex items-center gap-1.5 text-label-sm text-secondary" data-project-notes={openNotes}><StickyNote aria-hidden="true" className="size-3.5 shrink-0 text-accent" />{t('studio.notes.open', { count: openNotes, number: formatNumber(openNotes) })}</p>}
              {access === 'people' && <p className="flex items-center gap-1.5 text-label-sm text-secondary" data-project-shut=""><Lock aria-hidden="true" className="size-3.5 shrink-0 text-accent" />{t('studio.access.badge')}</p>}
              {unit?.name && <UnitMark unit={{ id: unit.id, name: unit.name }} />}
            </div>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-secondary group-hover:text-accent rtl:rotate-180" />
          </li>
        ))}
      </ul>
    </>
  )
}
