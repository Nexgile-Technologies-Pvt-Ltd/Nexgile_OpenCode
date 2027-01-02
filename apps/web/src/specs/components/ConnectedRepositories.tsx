/**
 * The Repositories tab of a project's settings for the people who may not manage them (`repositories.manage`): which
 * repositories are connected and in which folders, and who owns the code (RPO-12), which Editors say here too.
 * Connecting, the folders, the code pages, uploads and imports are in `RepositoryPicker.tsx`.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, SpecProjectRepository } from '@nexgile/platform-client'
import { FolderGit2 } from 'lucide-react'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { SettingsTable, type SettingsColumn } from '../../settings/components/SettingsTable'
import { usePagedList } from '../../settings/components/use-paged-list'
import { canInstallApp } from '../../cloud/agents/agents-model'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { CodeReadCell, type CodeReads } from '../code/CodeReadState'
import { useCodeReads } from '../code/use-code-reads'
import { CodeOwnersSetting } from '../code-owners/CodeOwnersSetting'
import type { CodeRepositoriesState } from '../agent/chat/code-repositories'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { seesLess } from '../permissions'
import { orgGitSettingsPath } from '../paths'
import { useOnlyReadWords } from './only-read'
import { ShellLink } from './parts'
import { ProjectEmpty } from './ProjectEmpty'
import { ProjectSettingsHeading } from './ProjectSettingsParts'
import { SPECS_LINK_ACTION } from './specs-styles'

/** Where a repository has its specs and its steering documents. */
export function RepositoryFolders({ repository, className }: { repository: Pick<SpecProjectRepository, 'specsRoot' | 'steeringRoot'>; className: string }) {
  const { t } = useTranslation()
  return (
    <div className={`flex-col font-mono text-label-sm ${className}`} data-repository-folders="">
      <span className="break-all">{t('specs.project.repositories.specsFolderShort', { folder: repository.specsRoot })}</span>
      <span className="break-all">{t('specs.project.repositories.steeringFolderShort', { folder: repository.steeringRoot })}</span>
    </div>
  )
}

/** Why nothing of a repository can be read now, or that it can only be read. */
export function WhyUnread({ repository: { removed, unread, archived } }: { repository: Pick<SpecProjectRepository, 'removed' | 'unread' | 'archived'> }) {
  const { t } = useTranslation()
  if (!removed && !unread) return archived ? <span className="text-label-sm" data-repository-archived="">{t('specs.project.repositories.archived')}</span> : null
  const why = removed || unread!.why === 'removed' ? 'specs.project.repositories.removed' : unread!.why === 'suspended' ? 'specs.project.repositories.unread.suspended' : 'specs.project.repositories.unread.refused'
  return <span className="text-destructive" data-repository-unread={unread?.why ?? 'removed'}>{t(why)}</span>
}

/** Under the list: where the access of what cannot be read is given again, or who can do that. */
export function RepairUnread({ org, repositories }: { org: Pick<CurrentOrg, 'slug' | 'role'>; repositories: readonly Pick<SpecProjectRepository, 'removed' | 'unread'>[] }) {
  const { t } = useTranslation()
  if (!repositories.some(r => r.removed || r.unread)) return null
  return (
    <p className="text-label-sm" data-repositories-repair="">
      {canInstallApp(org)
        ? <ShellLink href={orgGitSettingsPath(org.slug)} className={`${SPECS_LINK_ACTION} font-medium text-accent`}>{t('specs.unread.repair')}</ShellLink>
        : t('specs.unread.ask')}
    </p>
  )
}

export function ConnectedRepositories({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [connected, list] = usePagedList<SpecProjectRepository>(`repositories:${org.orgId}:${project.id}`, cursor =>
    client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
  )
  useChangedSettings(org.orgId, project.id, ['specs.repository.'], () => void list.refresh())
  // HLP-4: how much of each is read
  const codeRead = useCodeReads(!seesLess(project) ? { client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key } : null, connected.items.map(r => r.id).join(' '))
  return (
    <div className="flex min-w-0 flex-col gap-5" data-repositories-settings="">
      <ProjectSettingsHeading title={t('specs.project.repositories.title')} description={t('specs.project.repositories.description')} />
      <ConnectedRepositoriesList
        project={project}
        connected={connected}
        codeRead={codeRead}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (connected.status === 'error' ? list.load() : list.loadMore())}
      />
      <RepairUnread org={org} repositories={connected.items} />
      {connected.status === 'ready' && connected.items.length > 0 && <CodeOwnersSetting orgId={org.orgId} projectId={project.id} repositories={connected.items} client={client} />}
    </div>
  )
}

/** The list without its data (unit tests render it with `react-dom/server`). */
export function ConnectedRepositoriesList({ project, connected, codeRead, onLoadMore, onRetry }: {
  project: Pick<SpecProjectDetail, 'name'>
  connected: PagedListSnapshot<SpecProjectRepository>
  codeRead?: { state: CodeRepositoriesState; reads: CodeReads | null }
  onLoadMore(): void
  onRetry(): void
}) {
  const { t } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const columns = useMemo<SettingsColumn<SpecProjectRepository>[]>(() => [
    {
      key: 'name',
      header: t('specs.project.repositories.columnRepository'),
      cell: r => (
        <div className="flex min-w-0 flex-col">
          <span className="break-all font-mono" data-repository-name="">{r.fullName}</span>
          <WhyUnread repository={r} />
          {codeRead && !r.removed && !r.unread && <CodeReadCell {...codeRead} repositoryId={r.gitRepositoryId} />}
          {/* uploaded code and an imported database have no folders of ours */}
          {r.provider !== 'import' && <RepositoryFolders repository={r} className="flex @2xl:hidden" />}
        </div>
      ),
    },
    {
      key: 'folders',
      header: t('specs.project.repositories.columnFolders'),
      wideOnly: 'table',
      cell: r => r.provider !== 'import' && <RepositoryFolders repository={r} className="flex min-w-56" />,
    },
  ], [t, codeRead])
  if (connected.status === 'ready' && connected.items.length === 0) {
    return (
      <ProjectEmpty icon={FolderGit2} data-specs-empty="repositories">
        <h3 className="text-label-lg font-semibold">{t('specs.project.repositories.emptyTitle')}</h3>
        <p className="text-label-sm text-foreground/70">{onlyRead ?? t('specs.project.repositories.whoManages')}</p>
      </ProjectEmpty>
    )
  }
  return (
    <>
      <p className="text-label-sm text-foreground/70" data-repositories-read-only="">{onlyRead ?? t('specs.project.repositories.whoManages')}</p>
      <SettingsTable
        name="project-repositories"
        caption={t('specs.project.repositories.caption', { project: project.name })}
        columns={columns}
        snapshot={connected}
        rowKey={r => r.id}
        rowLabel={r => r.fullName}
        emptyText={t('specs.project.repositories.emptyTitle')}
        onLoadMore={onLoadMore}
        onRetry={onRetry}
      />
    </>
  )
}
