/** The projects of the organisation on Studio's start page (STU-4, with the routes of STU-2), and the search in them (#1663). */
import { useDeferredValue, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import type { StudioProject } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../format'
import { holdsWords } from '../../shell/find-words'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { FIELD } from '../ontology/parts'
import { studioProjectPath } from '../paths'

/** Fewer projects than this are seen at once: they need no search. */
const FEW = 6

export interface ProjectListProps {
  projects: readonly StudioProject[]
  orgSlug: string
  /** The words that are searched, as they stand in the address. */
  search: string
  onSearch(words: string): void
}

export function ProjectList({ projects, orgSlug, search, onSearch }: ProjectListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(search, onSearch)
  const wanted = useDeferredValue(words)
  const found = useMemo(() => projects.filter(({ title, description }) => holdsWords(wanted, title, description)), [projects, wanted])
  const isSearching = wanted.trim() !== ''
  return (
    <>
      {(projects.length >= FEW || isSearching || words !== '') && (
        <div role="search" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <label htmlFor={id} className="text-label-sm font-medium">{t('studio.projects.find')}</label>
          <input id={id} type="search" dir="auto" maxLength={200} value={words} onChange={(event) => setWords(event.target.value)} className={`${FIELD} h-9 min-w-0 flex-1 basis-48 text-label-sm sm:max-w-80`} data-find-project="" />
          <p role="status" className="text-label-sm text-secondary" data-found={isSearching ? found.length : undefined}>
            {isSearching ? t('studio.projects.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(projects.length) }) : t('studio.projects.count', { count: projects.length, number: formatNumber(projects.length) })}
          </p>
        </div>
      )}
      {isSearching && found.length === 0 && <p className="py-4 text-label" data-found-none="">{t('studio.projects.foundNone')}</p>}
      <ul role="list" className="flex flex-col gap-2" data-studio-projects={found.length}>
        {found.map(({ id, title, description, updatedAt, updatedBy }) => (
          <li key={id} className="relative flex min-w-0 items-start gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1 hover:bg-sunken" data-studio-project-row={id}>
            <Bot aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
            <div className="min-w-0">
              {/* The whole row is the link, and its name is the title alone */}
              <ShellLink href={studioProjectPath(orgSlug, id)} dir="auto" className="block text-label font-semibold wrap-anywhere after:absolute after:inset-0 after:rounded-xl">{title}</ShellLink>
              {description && <p dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{description}</p>}
              <p className="text-label-sm text-secondary wrap-anywhere">{updatedBy?.name ? t('studio.projects.changedBy', { when: formatRelative(updatedAt), name: updatedBy.name }) : t('studio.projects.changed', { when: formatRelative(updatedAt) })}</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
