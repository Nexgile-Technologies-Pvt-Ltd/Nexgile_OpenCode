/**
 * **For whom is this source?** (SRC-8, #911): everyone in the organisation, or people with a role on the projects that are
 * ticked. Used when a place is connected for the organisation's own files, and when that is changed later. It keeps nothing
 * itself but the letters a project is looked for with; the projects come from the list the Specs home shows.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { TextField } from '../../pages/page-parts'
import { Choice } from '../../settings/components/form-fields'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSpecsProjects } from '../hooks/useSpecsProject'
import { FIND_PROJECT_FROM, foundProjects, projectChoices, sharingProblem, type ProjectChoice, type SharingDraft } from './sharing-model'

export interface ProjectsChoiceProps {
  draft: SharingDraft
  orgId: string
  client: Pick<PlatformClient, 'call'>
  busy: boolean
  /** The projects it is shared with now: an archived one is in no list, and can still be taken off. */
  shared?: readonly ProjectChoice[]
  onChange(draft: SharingDraft): void
}

export function ProjectsChoice({ draft, orgId, client, busy, shared = [], onChange }: ProjectsChoiceProps) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-3" data-projects-choice={draft.only ? 'only' : 'everyone'}>
      <Choice
        legend={t('specs.knowledge.sharing.legend')}
        name="sharing"
        value={draft.only ? 'only' : 'everyone'}
        busy={busy}
        onPick={(value: 'everyone' | 'only') => onChange({ ...draft, only: value === 'only' })}
        options={[
          { value: 'everyone', label: t('specs.knowledge.sharing.everyone'), hint: t('specs.knowledge.sharing.everyoneHint') },
          { value: 'only', label: t('specs.knowledge.sharing.only'), hint: t('specs.knowledge.sharing.onlyHint') },
        ]}
      />
      {draft.only && <ProjectsToTick draft={draft} orgId={orgId} client={client} busy={busy} shared={shared} onChange={onChange} />}
    </div>
  )
}

function ProjectsToTick({ draft, orgId, client, busy, shared, onChange }: Required<ProjectsChoiceProps>) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const { snapshot, store } = useSpecsProjects(orgId, client)
  const [query, setQuery] = useState('')
  const all = projectChoices(snapshot.items, shared, locale)
  const shown = foundProjects(all, query)
  const ticked = new Set(draft.projects)
  const count = ticked.size
  // one that was archived or deleted meanwhile is on no list any more, so it can't stay ticked
  const gone = snapshot.complete && snapshot.error === null && draft.projects.some((p) => !all.some((c) => c.id === p))
  useEffect(() => {
    if (gone) onChange({ ...draft, projects: draft.projects.filter((p) => all.some((c) => c.id === p)) })
  })
  return (
    <div role="group" aria-label={t('specs.knowledge.sharing.projects')} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-projects-ticked={count}>
      {snapshot.status === 'loading' && <SkeletonRows rows={2} label={t('specs.knowledge.loading')} />}
      {snapshot.status === 'error' && <SpecsProblemNotice problem={sharingProblem(snapshot.error)} onRetry={() => void store.refresh()} />}
      {all.length >= FIND_PROJECT_FROM && (
        <TextField
          id={`${id}-find`}
          type="search"
          label={t('specs.knowledge.sharing.find')}
          autoComplete="off"
          value={query}
          disabled={busy}
          onChange={(event) => setQuery(event.target.value)}
          // Enter in the field would press the button of the dialog around it
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault()
          }}
          data-projects-find=""
        />
      )}
      {shown.length > 0 && (
        <ul className="flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-y-auto" aria-label={t('specs.knowledge.sharing.projects')}>
          {shown.map((project) => (
            <li key={project.id} className="flex min-w-0 items-start gap-2 py-1.5 text-label-sm">
              <input
                type="checkbox"
                id={`${id}-${project.id}`}
                checked={ticked.has(project.id)}
                disabled={busy}
                onChange={(event) => onChange({ ...draft, projects: event.target.checked ? [...draft.projects, project.id] : draft.projects.filter((p) => p !== project.id) })}
                className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
                data-project-tick={project.key}
              />
              <label htmlFor={`${id}-${project.id}`} className="min-w-0 cursor-pointer wrap-anywhere">
                {project.name} <span className="text-foreground/65">{project.key}</span>
                {project.archived && <span className="text-foreground/70"> {t('specs.knowledge.sharing.archived')}</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
      {snapshot.status === 'ready' && all.length === 0 && <p className="text-label-sm">{t('specs.knowledge.sharing.noProjects')}</p>}
      {all.length > 0 && shown.length === 0 && <p className="text-label-sm">{t('specs.knowledge.sharing.noneFound', { query: query.trim() })}</p>}
      <p role="status" className="text-label-sm" data-projects-count={count}>
        {count === 0 ? t('specs.knowledge.sharing.nobodyYet') : t('specs.knowledge.sharing.chosen', { count, number: formatNumber(count, { locale }) })}
      </p>
    </div>
  )
}
