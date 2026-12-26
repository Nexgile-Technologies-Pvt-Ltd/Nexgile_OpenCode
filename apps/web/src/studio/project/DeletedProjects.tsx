/** The projects that somebody deleted in the last weeks (#1684): each one can be brought back on its own page until its time is over. */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Trash2 } from 'lucide-react'
import type { StudioProject } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'

export function DeletedList({ projects, orgSlug }: { projects: readonly StudioProject[]; orgSlug: string }) {
  const { t } = useTranslation()
  if (projects.length === 0) return <p className="text-label-sm text-secondary" data-deleted-projects={0}>{t('studio.projects.deleted.none')}</p>
  return (
    <ul role="list" className="flex flex-col divide-y divide-border" data-deleted-projects={projects.length}>
      {projects.map(({ id, title, deleted }) => (
        <li key={id} className="min-w-0 py-2 text-label-sm">
          <ShellLink href={studioProjectPath(orgSlug, id)} dir="auto" className="text-label font-medium text-accent wrap-anywhere hover:text-foreground">{title}</ShellLink>
          <p className="text-secondary wrap-anywhere">
            {deleted?.by?.name ? t('studio.project.deleted.by', { name: deleted.by.name }) : t('studio.project.deleted.bySomebody')} {deleted && t('studio.project.deleted.until', { time: formatDateTime(deleted.goneAt) })}
          </p>
        </li>
      ))}
    </ul>
  )
}

/** Closed at first, and nothing is asked until somebody opens it. */
export function DeletedProjects({ client, orgId, orgSlug }: { client: StudioClient; orgId: string; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const read = useCallback((signal: AbortSignal) => client.call('studio.projects.list', { params: { orgId }, query: { deleted: 'true' } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useRead(isOpen ? read : null)
  return (
    <section className="min-w-0 rounded-xl border border-border bg-raised shadow-lift-1" data-studio-deleted={isOpen}>
      <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => setIsOpen(!isOpen)} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 py-3 text-start text-label font-semibold hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-expanded:rounded-b-none aria-expanded:bg-sunken sm:px-5">
        <Trash2 aria-hidden="true" className="size-4 shrink-0 text-secondary" />
        <ChevronDown aria-hidden="true" className={`order-last ms-auto size-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        {t('studio.projects.deleted.heading')}
      </button>
      {isOpen && (
        <div id={id} className="flex w-full min-w-0 flex-col gap-2 border-t border-border px-4 py-3 sm:px-5">
          {value ? <DeletedList projects={value.projects} orgSlug={orgSlug} /> : error !== null ? <Problem error={error} reading={reading} onRetry={again} /> : <LoadingRows label={t('studio.home.loading')} />}
        </div>
      )}
    </section>
  )
}
