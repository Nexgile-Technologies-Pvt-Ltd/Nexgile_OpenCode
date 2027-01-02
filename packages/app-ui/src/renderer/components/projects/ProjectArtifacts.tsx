/**
 * A project's artifacts (ART-25, #258): what its chats, its coordinator and its threads made.
 *
 * - `ReportArtifacts`: the artifacts a thread's report names (`report.artifacts`, the version as it
 *   was when it reported), as compact artifact cards before its delivered files.
 * - `ThreadArtifacts`: in a thread's pane, every artifact the thread made or changed.
 * - `ProjectArtifactsGrid`: the project's **Artifacts** panel or tab, the gallery's cards with a
 *   thread filter (All, the project chat and its chats, or one thread).
 * - `ProjectArtifactLinks`: the Library's link rows (never a copy); a row opens the viewer.
 *
 * The list comes from `artifacts:listForProject` (server-core `ArtifactService.listForProject`), read
 * again when an artifact of the workspace changes. Artifacts live in the workspace's store, so a
 * thread's removed worktree or a resolved thread keeps them here.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactConfig } from '@nexgile/core/types'
import type { ProjectArtifactEntry } from '@nexgile/shared/artifacts/project-artifacts'
import type { ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { ArtifactCard } from '@/components/artifacts/ArtifactCard'
import { LiveArtifactGalleryCard } from '@/components/artifacts/LiveArtifactGalleryCard'
import { ArtifactPanelContext, openArtifact } from '@/components/artifacts/artifact-open'
import { MakeSomethingNewRow, makeNewTypesShown, useMakeNew } from '@/components/artifacts/MakeSomethingNew'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { useSharedArtifactDrop } from '@/components/artifacts/ArtifactShare'
import { artifactTypeIcon, artifactTypeTint } from '@/components/artifacts/artifact-icons'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useReconnectCount } from '@/hooks/useReconnectCount'

/** The project's artifacts (by id or slug), newest change first; null while loading. */
export function useProjectArtifacts(workspaceId: string, project: string, reloadKey?: string): ProjectArtifactEntry[] | null {
  const [entries, setEntries] = React.useState<ProjectArtifactEntry[] | null>(null)
  const load = React.useCallback(() => {
    let live = true
    window.electronAPI.listProjectArtifacts(workspaceId, project)
      .then(list => { if (live) setEntries(Array.isArray(list) ? list : []) })
      .catch(() => { if (live) setEntries([]) })
    return () => { live = false }
  }, [workspaceId, project])
  const reconnects = useReconnectCount()
  React.useEffect(() => load(), [load, reloadKey, reconnects])
  React.useEffect(() => {
    return window.electronAPI.onArtifactsChanged((wsId) => { if (wsId === workspaceId) load() })
  }, [workspaceId, load])
  return entries
}

/** A thread report's artifacts, as compact cards (the version it reported). Nothing when it named none. */
export function ReportArtifacts({ report, className }: { report: Pick<ThreadReport, 'artifacts'>; className?: string }) {
  const { t } = useTranslation()
  const artifacts = report.artifacts ?? []
  if (artifacts.length === 0) return null
  return (
    <div className={cn('space-y-1', className)} data-testid="thread-report-artifacts">
      <div className="text-label-sm font-medium text-secondary">{t('projectArtifacts.reportTitle', { count: artifacts.length })}</div>
      <div className="space-y-1.5">
        {artifacts.map(artifact => (
          <ArtifactCard
            key={`${artifact.id}@${artifact.version}`}
            compact
            card={{ kind: 'ref', key: `${artifact.id}@${artifact.version}`, id: artifact.id, version: artifact.version, action: artifact.version === 1 ? 'created' : 'updated', name: artifact.name, ...(artifact.type ? { type: artifact.type } : {}) }}
          />
        ))}
      </div>
    </div>
  )
}

/** In a thread's pane: every artifact it made or changed (its current version). Nothing when none. */
export function ThreadArtifacts({ workspaceId, projectSlug, threadId, reloadKey }: { workspaceId: string; projectSlug: string; threadId: string; reloadKey?: string }) {
  const { t } = useTranslation()
  const entries = useProjectArtifacts(workspaceId, projectSlug, reloadKey)
  const mine = React.useMemo(() => (entries ?? []).filter(entry => entry.threadIds.includes(threadId)), [entries, threadId])
  if (mine.length === 0) return null
  return (
    <section className="space-y-1" aria-label={t('projectArtifacts.title')} data-testid="thread-artifacts">
      <div className="text-label-sm font-medium text-secondary">{t('projectArtifacts.threadTitle', { count: mine.length })}</div>
      <div className="space-y-1.5">
        {mine.map(({ artifact }) => (
          <ArtifactCard
            key={artifact.id}
            compact
            card={{ kind: 'ref', key: artifact.id, id: artifact.id, version: artifact.currentVersion, action: artifact.provenance.threadId === threadId ? 'created' : 'updated', name: artifact.name, type: artifact.type }}
          />
        ))}
      </div>
    </section>
  )
}

/** The entries with the pinned ones first, each group in its own order. */
export function pinnedFirst(entries: readonly ProjectArtifactEntry[]): ProjectArtifactEntry[] {
  return [...entries.filter(entry => entry.artifact.pinned), ...entries.filter(entry => !entry.artifact.pinned)]
}

/** "All", "Project chat" (no thread) or a thread id. */
export type ProjectArtifactsFilter = 'all' | 'project' | string

/** Filters the project's artifacts by thread: `project` keeps those no thread made or changed. */
export function filterProjectArtifacts(entries: readonly ProjectArtifactEntry[], filter: ProjectArtifactsFilter): ProjectArtifactEntry[] {
  if (filter === 'all') return [...entries]
  if (filter === 'project') return entries.filter(entry => entry.threadIds.length === 0)
  return entries.filter(entry => entry.threadIds.includes(filter))
}

/** The project's Artifacts: a thread filter, then the gallery's cards. */
export function ProjectArtifactsGrid({ workspaceId, project, threads, reloadKey, className }: {
  workspaceId: string
  /** The project's id or slug */
  project: string
  threads: readonly Pick<ThreadRecord, 'id' | 'title'>[]
  reloadKey?: string
  className?: string
}) {
  const { t } = useTranslation()
  const entries = useProjectArtifacts(workspaceId, project, reloadKey)
  const panel = React.useContext(ArtifactPanelContext)
  const [filter, setFilter] = React.useState<ProjectArtifactsFilter>('all')
  // The filter offers the threads that made or changed one, in the project's order.
  const threadOptions = React.useMemo(() => {
    const used = new Set((entries ?? []).flatMap(entry => entry.threadIds))
    return threads.filter(thread => used.has(thread.id))
  }, [entries, threads])
  React.useEffect(() => {
    if (filter !== 'all' && filter !== 'project' && entries && !threadOptions.some(thread => thread.id === filter)) setFilter('all')
  }, [filter, entries, threadOptions])
  // Pinned ones first (the project's status board, ART-47, is pinned when it is made)
  const shown = React.useMemo(() => pinnedFirst(filterProjectArtifacts(entries ?? [], filter)), [entries, filter])
  const open = React.useCallback((artifact: ArtifactConfig) => openArtifact({ id: artifact.id }, panel), [panel])
  // "Make something new" (ART-29): Start opens the chat in this project
  const makeNew = useMakeNew({ workspaceId, projectId: project, onOpenArtifact: open })
  // ART-37: no tiles while artifacts are off, and only the types the organisation allows
  const artifactsPolicy = useArtifactsPolicy()
  const { mayMake } = useArtifactRights()
  // ART-41: a shared artifact file dropped here opens in this project
  const sharedDrop = useSharedArtifactDrop(mayMake ? workspaceId : null, project)

  if (!entries) return null
  return (
    <div className={cn('relative space-y-3', shown.length === 0 && 'flex min-h-full flex-col', className)} data-testid="project-artifacts" {...sharedDrop.handlers}>
      {sharedDrop.overlay}
      {mayMake && <MakeSomethingNewRow types={makeNewTypesShown(new Set(artifactsPolicy.allowedTypes))} onPick={makeNew.open} />}
      {makeNew.dialog}
      {entries.length > 0 && (threadOptions.length > 0 || filter !== 'all') && (
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger aria-label={t('projectArtifacts.filterLabel')} className="w-64" data-testid="project-artifacts-filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-floating-menu">
            <SelectItem value="all">{t('projectArtifacts.filterAll')}</SelectItem>
            <SelectItem value="project">{t('projectArtifacts.filterProject')}</SelectItem>
            {threadOptions.map(thread => (
              <SelectItem key={thread.id} value={thread.id}>{thread.title}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {entries.length === 0 ? (
        <div className="pane-empty rounded-lg border border-dashed border-border px-3 py-6 text-label text-tertiary" data-testid="project-artifacts-empty">
          {t('projectArtifacts.empty')}
        </div>
      ) : shown.length === 0 ? (
        <div className="pane-empty px-1 text-label text-tertiary" data-testid="project-artifacts-none-shown">{t('projectArtifacts.noneForFilter')}</div>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }} data-testid="project-artifacts-grid">
          {shown.map(({ artifact }) => (
            <LiveArtifactGalleryCard key={artifact.id} workspaceId={workspaceId} artifact={artifact} onOpen={open} />
          ))}
        </div>
      )}
    </div>
  )
}

/** The Library's artifact rows: a link to each (type icon, name, version); a row opens the viewer. */
export function ProjectArtifactLinks({ workspaceId, project, reloadKey }: { workspaceId: string; project: string; reloadKey?: string }) {
  const { t } = useTranslation()
  const entries = useProjectArtifacts(workspaceId, project, reloadKey)
  const panel = React.useContext(ArtifactPanelContext)
  if (!entries || entries.length === 0) return null
  return (
    <section className="space-y-1" aria-label={t('projectArtifacts.title')} data-testid="library-artifacts">
      <div className="text-label-sm font-medium text-secondary">{t('projectArtifacts.title')}</div>
      <ul className="-mx-1.5 space-y-px">
        {entries.map(({ artifact }) => {
          const Icon = artifactTypeIcon(artifact.type)
          return (
            <li key={artifact.id}>
              <button
                type="button"
                className="flex min-h-7 w-full items-center gap-2 rounded px-1.5 py-0.5 text-left text-label hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => openArtifact({ id: artifact.id }, panel)}
                aria-label={t('projectArtifacts.openNamed', { name: artifact.name })}
                data-testid="library-artifact-link"
                data-artifact-id={artifact.id}
              >
                <Icon className="size-4 shrink-0" style={{ color: artifactTypeTint(artifact.type) }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{artifact.name}</span>
                <span className="shrink-0 text-label-sm text-tertiary">{t(`artifacts.type.${artifact.type}`, { defaultValue: artifact.type })}</span>
                <span className="shrink-0 tabular-nums text-label-sm text-tertiary">{t('projectLibrary.versionShort', { n: artifact.currentVersion })}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
