/** The projects of the organisation on Studio's start page, and the way to make one (STU-4, with the routes of STU-2). */
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import { createIdempotencyKey, STUDIO_PROJECT_LIMITS, type StudioProject } from '@nexgile/platform-client'
import { formatRelative } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { studioProblem } from '../studio-errors'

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

export function NewProjectDialog({ client, orgId, orgSlug, onClose }: { client: StudioClient; orgId: string; orgSlug: string; onClose(): void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [isMissing, setIsMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  // The same project for a second press after a lost answer, and a new one for another title
  const key = useMemo(() => ({ title: '', value: '' }), [])
  const make = async () => {
    const wanted = title.trim()
    if (busy) return
    setIsMissing(wanted === '')
    if (wanted === '') return field.current?.focus()
    if (key.title !== wanted) Object.assign(key, { title: wanted, value: createIdempotencyKey() })
    setBusy(true)
    setError(null)
    try {
      const { id } = await client.call('studio.projects.create', { params: { orgId }, body: { title: wanted } }, { idempotencyKey: key.value })
      navigateShell(studioProjectPath(orgSlug, id))
    } catch (caught) {
      setError(caught)
      setBusy(false)
    }
  }
  const problem = error === null ? null : studioProblem(error)
  return (
    <SettingsDialog
      name="studio-new-project"
      title={t('studio.projects.new')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t('studio.projects.make')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id="studio-project-title" label={t('studio.projects.title')} hint={t('studio.projects.titleHint')} value={title} maxLength={STUDIO_PROJECT_LIMITS.title} autoFocus autoComplete="off"
        error={isMissing ? t('studio.projects.titleMissing') : null} onChange={(event) => { setTitle(event.target.value); setIsMissing(false) }}
      />
      {problem && !problem.silent && <RequestError problem={problem} />}
    </SettingsDialog>
  )
}
