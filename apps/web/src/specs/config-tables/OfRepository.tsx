/** What the code of one repository of the project says: the first one, or the one that the person chooses. */
import { Fragment, useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { UnreadOfProject } from '../components/UnreadRepositories'
import { usesRepositories } from '../code-uses/CodeUsesPage'
import { USES_LINK } from '../code-uses/UsesResult'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectSettingsPath } from '../paths'
import { projectAllows } from '../permissions'
import { tablesProblem } from './model'

interface OfRepositoryProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** The one that the page's address names, with `onChoose`; without them the choice is kept here. */
  repository?: string | null
  onChoose?(repository: string): void
  children(repository: string): ReactNode
}

export function OfRepository({ org, project, client, repository: named, onChoose, children }: OfRepositoryProps) {
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback(() => usesRepositories(client, org.orgId, project.id), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const [here, setHere] = useState<string | null>(null)
  const [chosen, choose] = onChoose ? [named ?? null, onChoose] : [here, setHere]
  if (state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.codeUses.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={tablesProblem(state.error)} onRetry={() => void reload(false)} />
  const repositories = state.value
  const repository = repositories.find((r) => r.id === chosen) ?? repositories[0] ?? null
  if (!repository)
    return (
      <UnreadOfProject
        client={client}
        org={org}
        project={project}
        none={
          <p className="text-label-sm" data-config-no-repository="">
            {t('specs.codeUses.errors.noRepository')} {projectAllows(project, 'repositories.manage') && <ShellLink href={projectSettingsPath(org.slug, project.key, 'repositories')} className={USES_LINK}>{t('specs.codeUses.connect')}</ShellLink>}
          </p>
        }
      />
    )
  return (
    <>
      {repositories.length > 1 && (
        <div className="flex min-w-0 max-w-xl flex-col gap-1">
          <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.codeUses.repository')}</label>
          <select id={`${id}-repository`} value={repository.id} onChange={(event) => choose(event.target.value)} className={SPECS_FIELD} data-config-repository="">
            {repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
          </select>
        </div>
      )}
      <Fragment key={repository.id}>{children(repository.id)}</Fragment>
    </>
  )
}
