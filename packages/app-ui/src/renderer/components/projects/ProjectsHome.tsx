/**
 * ProjectsHome — the Projects page (sidebar "Projects"): every project of the workspace as a card
 * grid, pinned ones first.
 *
 * Header: serif title · search (filters by name) · sort (recently updated, name, date created) ·
 * New project. A card opens the project page; right-click or "···" pins / unpins it (pinned
 * projects also sit in the sidebar's Pinned section), archives or unarchives it, or deletes it.
 * The Projects / Archived switch shows the archived projects (PRJ-04).
 * While Threads is on, each card says what its threads do: "2 working · 1 needs you" (THR-02).
 */

import { matchesSearchQuery } from '@nexgile/shared/search'
import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { ArrowUpDown, Check, FileText, MoreHorizontal, Search, X } from 'lucide-react'
import { ProjectIcon } from '@/components/projects/ProjectIcon'
import { toast } from 'sonner'
import { toastWithUndo } from '@/lib/undo-toast'
import { cn } from '@/lib/utils'
import { projectsAtom } from '@/atoms/projects'
import { newProjectRequestAtom, projectDraftsAtom, readDraft, withDraft } from '@/atoms/project-drafts'
import { useAppShellContext } from '@/context/AppShellContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { PanelHeader } from '@/components/app-shell/PanelHeader'
import { isProjectPinned } from '@/components/app-shell/SidebarHistory'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import {
  ContextMenu,
  ContextMenuTrigger,
  StyledContextMenuContent,
  StyledContextMenuItem,
} from '@/components/ui/styled-context-menu'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { useProjectActions } from './ProjectActions'
import { canDeleteProject, isProjectArchived, projectsForView, type ProjectListView } from './project-archive'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { projectLineParts, type ProjectThreadsSummary } from '@nexgile/shared/threads/state'
import { hostNow } from '@nexgile/ui/host-clock'
import { useRoleAllows } from '@/host'
import { useReconnectCount } from '@/hooks/useReconnectCount'

/** Each project's thread counts while Threads is on, kept current from `threads:changed`. */
function useProjectThreadSummaries(workspaceId: string | null | undefined, enabled: boolean, projectCount: number) {
  const [summaries, setSummaries] = React.useState<Record<string, ProjectThreadsSummary>>({})
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    if (!enabled || !workspaceId) {
      setSummaries({})
      return
    }
    let cancelled = false
    const load = () => {
      window.electronAPI.threads.getSummaries(workspaceId)
        .then(next => { if (!cancelled) setSummaries(next) })
        .catch(err => console.error('[ProjectsHome] Failed to read thread counts:', err))
    }
    load()
    const off = window.electronAPI.threads.onChanged(event => { if (event.workspaceId === workspaceId) load() })
    return () => { cancelled = true; off() }
  }, [workspaceId, enabled, projectCount, reconnects])
  return summaries
}

type ProjectSort = 'updated' | 'name' | 'created'

export function ProjectsHome() {
  const { t, i18n } = useTranslation()
  const { activeWorkspaceId, onAddProject } = useAppShellContext()
  const { navigate } = useNavigation()
  const projects = useAtomValue(projectsAtom)
  const [sort, setSort] = React.useState<ProjectSort>('updated')
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [view, setView] = React.useState<ProjectListView>('active')
  const projectActions = useProjectActions(activeWorkspaceId)
  const threadsEnabled = useThreadsEnabled()
  const threadSummaries = useProjectThreadSummaries(activeWorkspaceId, threadsEnabled, projects.length)
  // "2 working · 1 needs you", or "No threads yet" (THR-02); none for an archived project.
  const threadsLine = (project: LoadedProject): string | undefined => {
    if (!threadsEnabled || isProjectArchived(project)) return undefined
    const summary = threadSummaries[project.config.id]
    if (!summary) return undefined
    if (summary.unreadable) return t('threads.line.unreadable')
    return projectLineParts(summary)
      .map(part => ('count' in part ? t(`threads.line.${part.key}`, { count: part.count }) : t(`threads.line.${part.key}`)))
      .join(' · ')
  }
  const [drafts, setDrafts] = useAtom(projectDraftsAtom)
  const requestNewProject = useSetAtom(newProjectRequestAtom)
  // A New project form closed after typing (PRJ-01): resume it or delete it from here.
  const draft = readDraft(drafts, activeWorkspaceId)
  const deleteDraft = () => {
    if (!activeWorkspaceId || !draft) return
    setDrafts(prev => withDraft(prev, activeWorkspaceId, null))
    // Undo, unless another one was begun meanwhile
    toastWithUndo(t('newProject.draftDeleted'), () => setDrafts(prev => (readDraft(prev, activeWorkspaceId) ? prev : withDraft(prev, activeWorkspaceId, draft))), { id: 'project-draft' })
  }

  const dateFormat = React.useMemo(
    () => new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: 'short', day: 'numeric' }),
    [i18n.resolvedLanguage],
  )
  const yearDateFormat = React.useMemo(
    () => new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: 'short', day: 'numeric', year: 'numeric' }),
    [i18n.resolvedLanguage],
  )
  const formatDate = (ts: number) =>
    (new Date(ts).getFullYear() === new Date(hostNow()).getFullYear() ? dateFormat : yearDateFormat).format(ts)

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = projectsForView(projects, view).filter(p => matchesSearchQuery(q, p.config.name))
    const compare: Record<ProjectSort, (a: LoadedProject, b: LoadedProject) => number> = {
      updated: (a, b) => (b.config.updatedAt ?? 0) - (a.config.updatedAt ?? 0),
      created: (a, b) => (b.config.createdAt ?? 0) - (a.config.createdAt ?? 0),
      name: (a, b) => a.config.name.localeCompare(b.config.name, i18n.resolvedLanguage, { sensitivity: 'base' }),
    }
    return list.sort(compare[sort])
  }, [projects, query, sort, view, i18n.resolvedLanguage])

  // Archived projects are listed on their own, without the Pinned section
  const pinned = view === 'active' ? visible.filter(isProjectPinned) : []
  const others = view === 'active' ? visible.filter(p => !isProjectPinned(p)) : visible

  const mayChange = useRoleAllows('projects:update')
  const setPinned = async (project: LoadedProject, pinnedNext: boolean) => {
    if (!activeWorkspaceId) return
    try {
      await window.electronAPI.updateProject(activeWorkspaceId, project.config.slug, { pinnedAt: pinnedNext ? hostNow() : null })
    } catch (err) {
      console.error('[ProjectsHome] Failed to update project pin:', err)
      toast.error(t('toast.failedToUpdateProject'), { description: err instanceof Error ? err.message : undefined })
    }
  }

  const openProject = (project: LoadedProject) => navigate(routes.view.projects(project.config.slug))

  const sortLabels: Record<ProjectSort, string> = {
    updated: t('projectsPage.sortUpdated'),
    name: t('projectsPage.sortName'),
    created: t('projectsPage.sortCreated'),
  }

  const renderGrid = (list: LoadedProject[]) => (
    <div className="grid grid-cols-1 gap-3 @min-[40rem]/panel:grid-cols-2">
      {list.map(project => (
        <ProjectCard
          key={project.config.id}
          project={project}
          date={formatDate(sort === 'created' ? project.config.createdAt : (project.config.updatedAt ?? project.config.createdAt))}
          pinned={isProjectPinned(project)}
          threadsLine={threadsLine(project)}
          onOpen={() => openProject(project)}
          onSetPinned={mayChange ? (next) => { void setPinned(project, next) } : undefined}
          onArchive={projectActions.mayArchive ? () => { void projectActions.archive(project) } : undefined}
          onUnarchive={projectActions.mayArchive ? () => { void projectActions.unarchive(project) } : undefined}
          onDelete={projectActions.mayDelete ? () => projectActions.requestDelete(project) : undefined}
        />
      ))}
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      {/* The window's title row over this panel (draggable; no title — the page has its own) */}
      <PanelHeader />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn("w-full max-w-full px-8 pt-8", visible.length === 0 ? "flex min-h-full flex-col" : "pb-16")}>
          {/* Beside an open editor the page can be too narrow for one row: the actions go below the title */}
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="min-w-0 flex-1 basis-40 truncate font-serif text-display text-foreground">{t('sidebar.projects')}</h1>
            <div role="tablist" aria-label={t('projectsPage.viewLabel')} className="flex h-8 shrink-0 items-center gap-0.5 rounded-lg bg-fill-hover p-0.5">
              {(['active', 'archived'] as const).map(key => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={view === key}
                  onClick={() => setView(key)}
                  className={cn(
                    'h-7 rounded-md px-2.5 text-label font-medium transition-[background-color,color] duration-micro',
                    view === key ? 'bg-floating text-foreground shadow-elev-1' : 'text-secondary hover:text-foreground',
                  )}
                >
                  {key === 'active' ? t('projectsPage.viewActive') : t('projectsPage.viewArchived')}
                </button>
              ))}
            </div>
            {searchOpen && (
              <div className="flex h-8 w-56 items-center gap-1.5 rounded-lg border border-[color:var(--border-control)] bg-background px-2 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-1 has-[input:focus-visible]:outline-focus">
                <Search className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); setSearchOpen(false) } }}
                  placeholder={t('projectsPage.searchPlaceholder')}
                  aria-label={t('projectsPage.searchPlaceholder')}
                  className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-tertiary"
                />
                <button
                  type="button"
                  onClick={() => { setQuery(''); setSearchOpen(false) }}
                  aria-label={t('common.close')}
                  className="flex size-5 items-center justify-center rounded text-tertiary hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )}
            {!searchOpen && (
              <IconAction label={t('projectsPage.search')} onClick={() => setSearchOpen(true)}>
                <Search className="size-[18px]" />
              </IconAction>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconAction label={t('projectsPage.sort')}>
                  <ArrowUpDown className="size-[18px]" />
                </IconAction>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end" minWidth="min-w-48">
                {(Object.keys(sortLabels) as ProjectSort[]).map(key => (
                  <StyledDropdownMenuItem key={key} onClick={() => setSort(key)}>
                    <span className="flex-1">{sortLabels[key]}</span>
                    {sort === key && <Check className="size-3.5" />}
                  </StyledDropdownMenuItem>
                ))}
              </StyledDropdownMenuContent>
            </DropdownMenu>
            {onAddProject && <button
              type="button"
              onClick={onAddProject}
              disabled={!activeWorkspaceId}
              className="h-8 shrink-0 rounded-lg bg-foreground px-3 text-[0.875rem] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {t('projectsPage.newProject')}
            </button>}
          </div>

          <div className={cn("flex flex-col gap-8", visible.length === 0 ? "flex-1" : "mt-10")}>
            {draft && onAddProject && !query.trim() && view === 'active' && (
              <section className={visible.length === 0 ? "mt-10" : undefined}>
                <h2 className="mb-3 text-[0.9375rem] text-secondary">{t('newProject.drafts')}</h2>
                <div className="grid grid-cols-1 gap-3 @min-[40rem]/panel:grid-cols-2">
                  <DraftCard
                    name={draft.name.trim() || t('newProject.untitled')}
                    date={formatDate(draft.savedAt || hostNow())}
                    onResume={() => requestNewProject({ resume: true, nonce: Date.now() })}
                    onDelete={deleteDraft}
                  />
                </div>
              </section>
            )}
            {visible.length === 0 ? (
              <p className="pane-empty py-4 text-copy text-tertiary">
                {query.trim() ? t('projectsPage.noMatches') : view === 'archived' ? t('projectsPage.emptyArchived') : onAddProject ? t('projectsPage.empty') : t('projectsPage.emptyViewer')}
              </p>
            ) : (
              <>
                {pinned.length > 0 && (
                  <section>
                    <h2 className="mb-3 text-[0.9375rem] text-secondary">{t('sidebar.pinned')}</h2>
                    {renderGrid(pinned)}
                  </section>
                )}
                {others.length > 0 && (
                  <section>
                    {pinned.length > 0 && <h2 className="mb-3 text-[0.9375rem] text-secondary">{t('projectsPage.allProjects')}</h2>}
                    {renderGrid(others)}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {projectActions.deleteDialog}
    </div>
  )
}

const IconAction = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(
  ({ label, children, className, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-lg text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  ),
)
IconAction.displayName = 'IconAction'

function ProjectCard({
  project,
  date,
  pinned,
  threadsLine,
  onOpen,
  onSetPinned,
  onArchive,
  onUnarchive,
  onDelete,
}: {
  project: LoadedProject
  date: string
  pinned: boolean
  /** What its threads do (THR-02), while Threads is on. */
  threadsLine?: string
  onOpen: () => void
  /** Each is absent where the person's role does not allow it. */
  onSetPinned?: (pinned: boolean) => void
  onArchive?: () => void
  onUnarchive?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const pinLabel = pinned ? t('historyMenu.unpin') : t('historyMenu.pin')
  const archived = isProjectArchived(project)
  const items: { key: string; label: string; onSelect: () => void; destructive?: boolean }[] = [
    ...(!archived && onSetPinned ? [{ key: 'pin', label: pinLabel, onSelect: () => onSetPinned(!pinned) }] : []),
    ...(archived && onUnarchive ? [{ key: 'unarchive', label: t('projectArchive.unarchive'), onSelect: onUnarchive }] : []),
    ...(!archived && onArchive ? [{ key: 'archive', label: t('projectArchive.archive'), onSelect: onArchive }] : []),
    ...(onDelete && canDeleteProject(project) ? [{ key: 'delete', label: t('projectsList.delete'), onSelect: onDelete, destructive: true }] : []),
  ]
  const hasActions = items.length > 0
  return (
    <ContextMenu modal={true}>
      <ContextMenuTrigger asChild disabled={!hasActions}>
        <div className="group relative">
          <button
            type="button"
            onClick={onOpen}
            data-testid="project-card"
            className="flex h-16 w-full items-center gap-3 rounded-xl bg-fill-hover px-4 text-left transition-[background-color] duration-micro hover:bg-fill-pressed"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background shadow-elev-0">
              <ProjectIcon icon={project.config.icon} color={project.config.color} className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[0.9375rem] text-foreground" title={project.config.name}>{project.config.name}</span>
              <span className="truncate text-label text-tertiary">
                {date}
                {threadsLine && <span data-testid="project-threads-line"> · {threadsLine}</span>}
              </span>
            </span>
          </button>
          {hasActions && (
            <div className="absolute inset-y-0 right-3 flex items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t('projectsPage.projectActions', { name: project.config.name })}
                    className="flex size-7 items-center justify-center rounded-md text-secondary hover:bg-fill-pressed hover:text-foreground data-[state=open]:bg-fill-pressed"
                  >
                    <MoreHorizontal className="size-4" />
                  </button>
                </DropdownMenuTrigger>
                <StyledDropdownMenuContent align="end" minWidth="min-w-40">
                  {items.map(item => (
                    <StyledDropdownMenuItem key={item.key} onClick={item.onSelect} variant={item.destructive ? 'destructive' : undefined}>
                      <span className="flex-1">{item.label}</span>
                    </StyledDropdownMenuItem>
                  ))}
                </StyledDropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        {items.map(item => (
          <StyledContextMenuItem key={item.key} onClick={item.onSelect} variant={item.destructive ? 'destructive' : undefined}>
            <span className="flex-1">{item.label}</span>
          </StyledContextMenuItem>
        ))}
      </StyledContextMenuContent>
    </ContextMenu>
  )
}

/** The workspace's New project draft, shown above the projects (PRJ-01). */
function DraftCard({ name, date, onResume, onDelete }: { name: string; date: string; onResume: () => void; onDelete: () => void }) {
  const { t } = useTranslation()
  return (
    <ContextMenu modal={true}>
      <ContextMenuTrigger asChild>
        <div className="group relative" data-testid="project-draft-card">
          <button
            type="button"
            onClick={onResume}
            aria-label={t('newProject.resumeDraftNamed', { name })}
            className="flex h-16 w-full items-center gap-3 rounded-xl border border-dashed border-border px-4 text-left transition-[background-color] duration-micro hover:bg-fill-hover"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-fill-hover">
              <FileText className="size-4 text-secondary" aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[0.9375rem] text-foreground">{name}</span>
              <span className="truncate text-label text-tertiary">{t('newProject.draft')} · {date}</span>
            </span>
          </button>
          <div className="absolute inset-y-0 right-3 flex items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={t('projectsPage.projectActions', { name })}
                  className="flex size-7 items-center justify-center rounded-md text-secondary hover:bg-fill-pressed hover:text-foreground data-[state=open]:bg-fill-pressed"
                >
                  <MoreHorizontal className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end" minWidth="min-w-40">
                <StyledDropdownMenuItem onClick={onResume}>
                  <span className="flex-1">{t('newProject.resumeDraft')}</span>
                </StyledDropdownMenuItem>
                <StyledDropdownMenuItem variant="destructive" onClick={onDelete}>
                  <span className="flex-1">{t('newProject.deleteDraft')}</span>
                </StyledDropdownMenuItem>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <StyledContextMenuItem onClick={onResume}>
          <span className="flex-1">{t('newProject.resumeDraft')}</span>
        </StyledContextMenuItem>
        <StyledContextMenuItem variant="destructive" onClick={onDelete}>
          <span className="flex-1">{t('newProject.deleteDraft')}</span>
        </StyledContextMenuItem>
      </StyledContextMenuContent>
    </ContextMenu>
  )
}
