/**
 * ProjectsHome — the Projects page (sidebar "Projects"): every project of the workspace as a card
 * grid, pinned ones first.
 *
 * Header: serif title · search (filters by name) · sort (recently updated, name, date created) ·
 * New project. A card opens the project page; right-click or "···" pins / unpins it (pinned
 * projects also sit in the sidebar's Pinned section).
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { ArrowUpDown, Check, FolderKanban, MoreHorizontal, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { projectsAtom } from '@/atoms/projects'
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

type ProjectSort = 'updated' | 'name' | 'created'

export function ProjectsHome() {
  const { t, i18n } = useTranslation()
  const { activeWorkspaceId, onAddProject } = useAppShellContext()
  const { navigate } = useNavigation()
  const projects = useAtomValue(projectsAtom)
  const [sort, setSort] = React.useState<ProjectSort>('updated')
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')

  const dateFormat = React.useMemo(
    () => new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: 'short', day: 'numeric' }),
    [i18n.resolvedLanguage],
  )
  const yearDateFormat = React.useMemo(
    () => new Intl.DateTimeFormat(i18n.resolvedLanguage, { month: 'short', day: 'numeric', year: 'numeric' }),
    [i18n.resolvedLanguage],
  )
  const formatDate = (ts: number) =>
    (new Date(ts).getFullYear() === new Date().getFullYear() ? dateFormat : yearDateFormat).format(ts)

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = projects.filter(p => !p.config.archivedAt && (!q || p.config.name.toLowerCase().includes(q)))
    const compare: Record<ProjectSort, (a: LoadedProject, b: LoadedProject) => number> = {
      updated: (a, b) => (b.config.updatedAt ?? 0) - (a.config.updatedAt ?? 0),
      created: (a, b) => (b.config.createdAt ?? 0) - (a.config.createdAt ?? 0),
      name: (a, b) => a.config.name.localeCompare(b.config.name, i18n.resolvedLanguage, { sensitivity: 'base' }),
    }
    return list.sort(compare[sort])
  }, [projects, query, sort, i18n.resolvedLanguage])

  const pinned = visible.filter(isProjectPinned)
  const others = visible.filter(p => !isProjectPinned(p))

  const setPinned = async (project: LoadedProject, pinnedNext: boolean) => {
    if (!activeWorkspaceId) return
    try {
      await window.electronAPI.updateProject(activeWorkspaceId, project.config.slug, { pinnedAt: pinnedNext ? Date.now() : null })
    } catch (err) {
      console.error('[ProjectsHome] Failed to update project pin:', err)
      toast.error(t('toast.failedToUpdateProject'))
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
          onOpen={() => openProject(project)}
          onSetPinned={(next) => { void setPinned(project, next) }}
        />
      ))}
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      {/* The window's title row over this panel (draggable; no title — the page has its own) */}
      <PanelHeader />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[960px] px-8 pt-8 pb-16">
          <div className="flex items-center gap-3">
            <h1 className="min-w-0 flex-1 truncate font-serif text-display text-foreground">{t('sidebar.projects')}</h1>
            {searchOpen && (
              <div className="flex h-8 w-56 items-center gap-1.5 rounded-lg border border-border bg-background px-2">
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
            <button
              type="button"
              onClick={() => onAddProject?.()}
              disabled={!activeWorkspaceId || !onAddProject}
              className="h-8 shrink-0 rounded-lg bg-foreground px-3 text-[14px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {t('projectsPage.newProject')}
            </button>
          </div>

          <div className="mt-10 flex flex-col gap-8">
            {visible.length === 0 ? (
              <p className="py-16 text-center text-copy text-tertiary">
                {query.trim() ? t('projectsPage.noMatches') : t('projectsPage.empty')}
              </p>
            ) : (
              <>
                {pinned.length > 0 && (
                  <section>
                    <h2 className="mb-3 text-[15px] text-secondary">{t('sidebar.pinned')}</h2>
                    {renderGrid(pinned)}
                  </section>
                )}
                {others.length > 0 && (
                  <section>
                    {pinned.length > 0 && <h2 className="mb-3 text-[15px] text-secondary">{t('projectsPage.allProjects')}</h2>}
                    {renderGrid(others)}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      </div>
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
  onOpen,
  onSetPinned,
}: {
  project: LoadedProject
  date: string
  pinned: boolean
  onOpen: () => void
  onSetPinned: (pinned: boolean) => void
}) {
  const { t } = useTranslation()
  const pinLabel = pinned ? t('historyMenu.unpin') : t('historyMenu.pin')
  return (
    <ContextMenu modal={true}>
      <ContextMenuTrigger asChild>
        <div className="group relative">
          <button
            type="button"
            onClick={onOpen}
            className="flex h-16 w-full items-center gap-3 rounded-xl bg-fill-hover px-4 text-left transition-[background-color] duration-micro hover:bg-fill-pressed"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background shadow-elev-0">
              <FolderKanban className="size-4" style={{ color: project.config.color ?? 'var(--text-secondary)' }} aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[15px] text-foreground">{project.config.name}</span>
              <span className="truncate text-label text-tertiary">{date}</span>
            </span>
          </button>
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
                <StyledDropdownMenuItem onClick={() => onSetPinned(!pinned)}>
                  <span className="flex-1">{pinLabel}</span>
                </StyledDropdownMenuItem>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <StyledContextMenuItem onClick={() => onSetPinned(!pinned)}>
          <span className="flex-1">{pinLabel}</span>
        </StyledContextMenuItem>
      </StyledContextMenuContent>
    </ContextMenu>
  )
}
