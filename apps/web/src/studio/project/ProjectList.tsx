/** The projects of the organisation on Studio's start page (STU-4, with the routes of STU-2). */
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import type { StudioProject } from '@nexgile/platform-client'
import { formatRelative } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { studioProjectPath } from '../paths'

export function ProjectList({ projects, orgSlug }: { projects: readonly StudioProject[]; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className="flex flex-col gap-2" data-studio-projects={projects.length}>
      {projects.map(({ id, title, description, updatedAt, updatedBy }) => (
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
  )
}
