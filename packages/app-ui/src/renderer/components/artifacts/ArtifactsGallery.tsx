/**
 * The Artifacts gallery (ART-27, #260): where the person finds everything the agent made, across
 * chats, project chats, threads and scheduled tasks. It replaced the Pages home: the sidebar's
 * Artifacts row opens it, and the old `pages` route lands here.
 *
 * Header: "Artifacts" and its count; chips All / Yours / Shared with you; Search, Filter (type,
 * project, made in, date), Sort (last updated, created, name), List / Grid and + (a new artifact by
 * type). Pinned artifacts come first. Grid: the gallery cards (ART-28); list: a table with the
 * type, the project, the thread that made it and when it changed. Each item has a menu: Open, Open
 * in chat, Rename, Pin or Unpin, Duplicate, Export and Delete (asks first).
 *
 * What is shown (tab, search, filters, sort, view) is kept per window and workspace in
 * `sessionStorage`. Cards are drawn 24 at a time, more as the end scrolls into view, so a workspace
 * with hundreds of artifacts stays smooth. Filtering and sorting are `artifact-gallery-model.ts`.
 */

import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  ArrowUpDown,
  Copy,
  ExternalLink,
  Globe,
  FolderInput,
  LayoutGrid,
  Layers,
  List,
  ListFilter,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { ARTIFACT_TYPES, type ArtifactConfig, type ArtifactType } from '@nexgile/core/types'
import { LoadingIndicator } from '@nexgile/ui'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useArtifactTypeLabel } from '@nexgile/ui/artifacts'
import { artifactDownloadExtension } from '@nexgile/ui/artifacts/registry'
import { hostNow } from '@nexgile/ui/host-clock'
import { EachMinute } from '@nexgile/ui/each-minute'
import { usePageSearch } from '@nexgile/ui/page-search'
import { openArtifactInBrowser } from './artifact-open'
import { useAppShellContext } from '@/context/AppShellContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { artifactsAtom, artifactsLoadedAtom } from '@/atoms/artifacts'
import { useOpenArtifactInChat } from './artifact-navigation'
import { projectsAtom } from '@/atoms/projects'
import { formatShortAge } from '@/utils/session'
import { Button, IconButton } from '@/components/ui/button'
import { PanelHeaderButton, PanelHeaderRow } from '@/components/app-shell/PanelHeaderRow'
import { Input } from '@/components/ui/input'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { artifactTypeIcon } from './artifact-icons'
import { allowedArtifactExportersFor, downloadedExtension, downloadExportFormat, runArtifactExport } from './artifact-exporters'
import { ArtifactExportMenuItems } from './ArtifactExportMenu'
import { useArtifactShareMenu } from './useArtifactShareMenu'
import { useSharedArtifactDrop } from './ArtifactShare'
import { openSharedArtifactsFromDialog } from './artifact-share'
import { PLAIN_EXPORT_MENU_PARTS } from './artifact-export-ui'
import type { ArtifactExportDestination } from '@nexgile/shared/artifacts/export-formats'
import { useArtifactsPolicy } from '@/hooks/useArtifactsPolicy'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { useHostCapabilities } from '@/host'
import { ARTIFACT_BETA_TYPES, isExportFormatAllowed } from '@nexgile/shared/artifacts/policy'
import { artifactFileName, artifactTime } from './artifact-view-model'
import { LiveArtifactGalleryCard } from './LiveArtifactGalleryCard'
import { RenameArtifactDialog } from './ArtifactCard'
import { DeleteArtifactDialog } from './DeleteArtifactDialog'
import { MakeSomethingNewRow, makeNewTypesShown, useMakeNew, type MakeNewType } from './MakeSomethingNew'
import {
  DEFAULT_GALLERY_STATE,
  GALLERY_DATE_RANGES,
  GALLERY_MADE_IN,
  GALLERY_PAGE_SIZE,
  GALLERY_SORTS,
  GALLERY_TABS,
  activeFilterCount,
  clearFilters,
  galleryItems,
  isNarrowed,
  madeInOf,
  parseGalleryState,
  projectIdOf,
  tabCounts,
  threadIdOf,
  toggled,
  type GalleryDateRange,
  type GalleryMadeIn,
  type GallerySort,
  type GalleryState,
} from './artifact-gallery-model'


const storageKey = (workspaceId: string) => `nexgile-artifacts-gallery:${workspaceId}`

/** The gallery's state for this window and workspace, read from and written to `sessionStorage`. */
function useGalleryState(workspaceId: string | null | undefined): [GalleryState, (next: (state: GalleryState) => GalleryState) => void] {
  const read = React.useCallback((): GalleryState => {
    if (!workspaceId) return { ...DEFAULT_GALLERY_STATE }
    try {
      const raw = window.sessionStorage.getItem(storageKey(workspaceId))
      return parseGalleryState(raw ? JSON.parse(raw) : null)
    } catch {
      return { ...DEFAULT_GALLERY_STATE }
    }
  }, [workspaceId])
  const [state, setState] = React.useState<GalleryState>(read)
  const [stateFor, setStateFor] = React.useState(workspaceId)
  if (stateFor !== workspaceId) {
    setStateFor(workspaceId)
    setState(read())
  }
  const update = React.useCallback((next: (state: GalleryState) => GalleryState) => {
    setState(prev => {
      const value = next(prev)
      if (workspaceId) {
        try {
          window.sessionStorage.setItem(storageKey(workspaceId), JSON.stringify(value))
        } catch {
          // Storage refused (private window, quota): the state still applies to this view
        }
      }
      return value
    })
  }, [workspaceId])
  return [state, update]
}

/** The titles of the threads that made the listed artifacts, by project then thread id. */
function useThreadTitles(workspaceId: string | null | undefined, artifacts: readonly ArtifactConfig[], enabled: boolean) {
  const projectKey = React.useMemo(() => {
    const ids = new Set<string>()
    for (const artifact of artifacts) {
      const project = projectIdOf(artifact)
      if (project && threadIdOf(artifact)) ids.add(project)
    }
    return [...ids].sort().join('\n')
  }, [artifacts])
  const [titles, setTitles] = React.useState<Record<string, Record<string, string>>>({})
  React.useEffect(() => {
    if (!enabled || !workspaceId || !projectKey) return
    let stale = false
    window.electronAPI.getArtifactThreadTitles(workspaceId, projectKey.split('\n'))
      .then(found => { if (!stale) setTitles(found ?? {}) })
      .catch(() => {})
    return () => { stale = true }
  }, [enabled, workspaceId, projectKey])
  return titles
}

/**
 * Cards added to the page per frame while a new page is drawn (#288). A page of 24 drawn in one
 * frame restyles ~500 elements (10 to 18 ms) on top of layout and paint, which on a busy machine
 * made a frame of over 50 ms; a third of a page a frame keeps each one short.
 */
const GALLERY_REVEAL_STEP = 8

/**
 * Items drawn so far: a page at first, the next page each time the sentinel nears the view. A new
 * page is drawn a few cards a frame; the next one is asked for only once it is all on screen, so
 * at rest the count is a whole number of pages.
 */
function useLazyCount(total: number, resetKey: unknown, root: React.RefObject<HTMLElement | null>) {
  const [target, setTarget] = React.useState(GALLERY_PAGE_SIZE)
  const [revealed, setRevealed] = React.useState(GALLERY_PAGE_SIZE)
  const [keyed, setKeyed] = React.useState(resetKey)
  if (keyed !== resetKey) {
    setKeyed(resetKey)
    setTarget(GALLERY_PAGE_SIZE)
    setRevealed(GALLERY_PAGE_SIZE)
  }
  const goal = Math.min(target, total)
  const caughtUp = revealed >= goal
  React.useEffect(() => {
    if (caughtUp) return
    const frame = requestAnimationFrame(() => setRevealed(n => Math.min(goal, n + GALLERY_REVEAL_STEP)))
    return () => cancelAnimationFrame(frame)
  }, [caughtUp, goal, revealed])
  const sentinelRef = React.useRef<HTMLDivElement | null>(null)
  React.useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || !caughtUp || target >= total) return
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setTarget(n => Math.min(total, n + GALLERY_PAGE_SIZE))
      },
      { root: root.current, rootMargin: '800px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [caughtUp, target, total, root])
  return { count: Math.min(revealed, total), sentinelRef }
}

export function ArtifactsGallery() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const { navigate } = useNavigation()
  const artifacts = useAtomValue(artifactsAtom)
  const loaded = useAtomValue(artifactsLoadedAtom)
  const projects = useAtomValue(projectsAtom)
  const typeLabel = useArtifactTypeLabel()
  const [state, setState] = useGalleryState(activeWorkspaceId)
  // ART-37: with artifacts off the gallery shows what exists, read-only, under a banner
  const policy = useArtifactsPolicy()
  // ART-41: shared artifact files dropped on the gallery open under Shared with you
  const { mayMake } = useArtifactRights()
  const sharedDrop = useSharedArtifactDrop(mayMake ? activeWorkspaceId : null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)

  const counts = React.useMemo(() => tabCounts(artifacts), [artifacts])
  const items = React.useMemo(() => galleryItems(artifacts, state, hostNow(), type => typeLabel(type as ArtifactType)), [artifacts, state, typeLabel])
  const filterKey = `${state.tab}|${state.query}|${state.types}|${state.projectIds}|${state.madeIn}|${state.dateRange}|${state.sort}|${state.view}`
  const { count, sentinelRef } = useLazyCount(items.length, filterKey, scrollRef)
  const isSearched = usePageSearch()
  const shown = isSearched ? items : items.slice(0, count)

  const projectNames = React.useMemo(() => new Map(projects.map(p => [p.config.id, p.config.name])), [projects])
  const threadTitles = useThreadTitles(activeWorkspaceId, shown, state.view === 'list')

  const open = React.useCallback((artifact: ArtifactConfig) => navigate(routes.view.artifacts(artifact.id)), [navigate])
  // "Make something new" (ART-29): Start opens the chat in the project when the gallery shows one
  // ART-37: only the types the organisation allows
  const makeNewTypes = React.useMemo(() => makeNewTypesShown(new Set(policy.allowedTypes)), [policy.allowedTypes])
  const makeNew = useMakeNew({ workspaceId: activeWorkspaceId, projectId: state.projectIds.length === 1 ? state.projectIds[0] : undefined, onOpenArtifact: open })
  const startNew = makeNew.open

  const [renaming, setRenaming] = React.useState<ArtifactConfig | null>(null)
  const [deleting, setDeleting] = React.useState<ArtifactConfig | null>(null)
  const confirmDelete = React.useCallback(async () => {
    const target = deleting
    setDeleting(null)
    if (!activeWorkspaceId || !target) return
    const at = shown.findIndex(artifact => artifact.id === target.id)
    const next = shown[at + 1] ?? shown[at - 1]
    try {
      await window.electronAPI.deleteArtifact(activeWorkspaceId, target.id)
      // What had the focus went with its card: the keyboard goes on at the one that stands there now
      const item = (id: string) => scrollRef.current?.querySelector(`[data-artifact-id="${CSS.escape(id)}"]`)
      if (next) focusSoon(() => (item(target.id) ? null : item(next.id)?.querySelector('button')))
      toast.success(t('artifacts.gallery.deleted', { name: target.name }))
    } catch (err) {
      toast.error(t('artifacts.viewer.deleteFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [activeWorkspaceId, deleting, shown, t])

  const workspaceId = activeWorkspaceId ?? ''
  const menuFor = (artifact: ArtifactConfig, className?: string) => (
    <GalleryItemMenu artifact={artifact} workspaceId={workspaceId} onOpen={open} onRename={setRenaming} onDelete={setDeleting} className={className} />
  )

  // The creations of a cloud workspace are its people's: nobody's in particular
  const inCloud = useHostCapabilities().kind === 'web'
  const narrowed = isNarrowed(state)
  const header = (
    <div className="flex shrink-0 flex-col gap-2 px-gutter pb-3" data-testid="artifacts-gallery-toolbar">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t('artifacts.gallery.show')} className="flex flex-wrap items-center gap-1.5">
          {GALLERY_TABS.map(tab => (
            <Chip
              key={tab}
              pressed={state.tab === tab}
              onClick={() => setState(s => ({ ...s, tab }))}
              data-testid={`artifacts-gallery-tab-${tab}`}
              count={counts[tab]}
            >
              {t(tab === 'yours' && inCloud ? 'artifacts.gallery.tab.yoursCloud' : `artifacts.gallery.tab.${tab}`)}
            </Chip>
          ))}
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <div className="relative w-56 min-w-0 max-w-full @max-mobile/shell:w-full">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" />
            <Input
              type="search"
              value={state.query}
              onChange={event => {
                const query = event.target.value
                setState(s => ({ ...s, query }))
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && state.query) {
                  event.preventDefault()
                  setState(s => ({ ...s, query: '' }))
                }
              }}
              placeholder={t('artifacts.gallery.searchPlaceholder')}
              aria-label={t('artifacts.gallery.search')}
              className="h-control w-full pl-8"
              data-testid="artifacts-gallery-search"
            />
          </div>
          <FilterMenu state={state} setState={setState} projects={projects.map(p => ({ id: p.config.id, name: p.config.name, color: p.config.color }))} />
          <SortMenu sort={state.sort} onChange={sort => setState(s => ({ ...s, sort }))} />
          <div role="group" aria-label={t('artifacts.gallery.viewLabel')} className="flex items-center rounded-md border border-default p-0.5">
            <IconButton
              icon={<LayoutGrid />}
              aria-label={t('artifacts.gallery.grid')}
              aria-pressed={state.view === 'grid'}
              tooltip
              size="sm"
              className={cn(state.view === 'grid' && 'bg-fill-hover text-foreground')}
              onClick={() => setState(s => ({ ...s, view: 'grid' }))}
              data-testid="artifacts-gallery-view-grid"
            />
            <IconButton
              icon={<List />}
              aria-label={t('artifacts.gallery.list')}
              aria-pressed={state.view === 'list'}
              tooltip
              size="sm"
              className={cn(state.view === 'list' && 'bg-fill-hover text-foreground')}
              onClick={() => setState(s => ({ ...s, view: 'list' }))}
              data-testid="artifacts-gallery-view-list"
            />
          </div>
          {mayMake && <NewArtifactMenu types={makeNewTypes} onStart={startNew} />}
        </div>
      </div>
    </div>
  )

  let body: React.ReactNode
  if (!loaded) {
    body = (
      <div className="flex h-full items-center justify-center">
        <LoadingIndicator label={t('common.loading')} />
      </div>
    )
  } else if (artifacts.length === 0) {
    body = (
      <EntityListEmptyScreen className="min-h-full" icon={<Layers />} title={t('artifacts.gallery.emptyTitle')} description={mayMake ? t('artifacts.home.empty') : t('artifacts.home.emptyViewer')}>
        {mayMake && <NewArtifactMenu types={makeNewTypes} onStart={startNew} label={t('artifacts.gallery.newArtifact')} />}
      </EntityListEmptyScreen>
    )
  } else if (items.length === 0) {
    body = (
      <div className="pane-empty min-h-full gap-3 p-gutter" data-testid="artifacts-gallery-no-results">
        <p className="text-label text-tertiary">
          {narrowed ? t('artifacts.gallery.noResults') : t(`artifacts.gallery.emptyTab.${state.tab}`)}
        </p>
        {narrowed && (
          <Button type="button" variant="secondary" onClick={() => setState(clearFilters)}>
            <X /> {t('artifacts.gallery.clearFilters')}
          </Button>
        )}
      </div>
    )
  } else if (state.view === 'grid') {
    body = (
      <div
        className="mx-auto grid w-full max-w-[1440px] gap-x-4 gap-y-6 px-gutter pb-8 pt-1" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(240px, 100%), 1fr))' }}
        data-testid="artifacts-gallery-grid"
      >
        {shown.map(artifact => (
          <GalleryGridItem key={artifact.id} artifact={artifact} workspaceId={workspaceId} onOpen={open} onRename={setRenaming} onDelete={setDeleting} />
        ))}
      </div>
    )
  } else {
    body = (
      <div className="px-gutter pb-8" data-testid="artifacts-gallery-list">
        <table className="w-full table-fixed border-collapse text-label">
          <caption className="sr-only">{t('sidebar.artifacts')}</caption>
          <thead>
            <tr className="border-b border-default text-left text-label-sm text-tertiary">
              <th scope="col" className="py-2 pr-3 font-medium">{t('artifacts.gallery.column.name')}</th>
              <th scope="col" className="w-28 py-2 pr-3 font-medium @max-mobile/shell:hidden">{t('artifacts.gallery.column.type')}</th>
              <th scope="col" className="w-40 py-2 pr-3 font-medium @max-[48rem]/panel:hidden">{t('artifacts.gallery.column.project')}</th>
              <th scope="col" className="w-44 py-2 pr-3 font-medium @max-[60rem]/panel:hidden">{t('artifacts.gallery.column.thread')}</th>
              <th scope="col" className="w-24 py-2 pr-3 font-medium">{t('artifacts.gallery.column.updated')}</th>
              <th scope="col" className="w-10 py-2"><span className="sr-only">{t('artifacts.gallery.column.actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(artifact => {
              const Icon = artifactTypeIcon(artifact.type)
              const project = projectIdOf(artifact)
              const thread = threadIdOf(artifact)
              const threadTitle = project && thread ? threadTitles[project]?.[thread] : undefined
              return (
                <tr key={artifact.id} className="border-b border-default/60 hover:bg-fill-hover" data-testid="artifacts-gallery-row" data-artifact-id={artifact.id}>
                  <td className="py-1.5 pr-3">
                    <button
                      type="button"
                      onClick={() => open(artifact)}
                      className="flex w-full min-w-0 items-center gap-2.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <Icon aria-hidden className="size-4 shrink-0 text-secondary" />
                      <span className="truncate font-medium text-foreground" title={artifact.name}>{artifact.name}</span>
                      {artifact.pinned && <Pin aria-label={t('sidebar.favorite')} className="size-3 shrink-0 text-tertiary" />}
                    </button>
                  </td>
                  <td className="truncate py-1.5 pr-3 text-secondary @max-mobile/shell:hidden">{typeLabel(artifact.type)}</td>
                  <td className="truncate py-1.5 pr-3 text-secondary @max-[48rem]/panel:hidden" data-column="project">
                    {project ? projectNames.get(project) ?? (artifact.projectDeleted ? t('artifacts.gallery.projectDeleted') : '—') : '—'}
                  </td>
                  <td className="truncate py-1.5 pr-3 text-secondary @max-[60rem]/panel:hidden" data-column="thread">
                    {threadTitle ?? (madeInOf(artifact) === 'thread' ? t('artifacts.gallery.madeIn.thread') : '—')}
                  </td>
                  <td className="py-1.5 pr-3 tabular-nums text-tertiary"><EachMinute>{() => formatShortAge(artifactTime(artifact.updatedAt))}</EachMinute></td>
                  <td className="py-1.5 text-right">{menuFor(artifact)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    // Tab walks the gallery's controls one by one (data-tab-scope="local"), not the app's zones
    <div className="relative flex h-full flex-col [@media(max-height:32rem)]:overflow-y-auto" data-testid="artifacts-gallery" data-view={state.view} data-tab-scope="local" {...sharedDrop.handlers}>
      {/* The panel's title row (PanelHeaderRow): at the window's right edge it keeps the corner free
          for the title-bar controls. Crowded, the title truncates and Open shared turns icon-only. */}
      <PanelHeaderRow className="px-gutter" contentClassName="gap-2">
        <h1 className="min-w-0 truncate text-label-lg font-semibold">{t('sidebar.artifacts')}</h1>
        <span className="text-label-sm tabular-nums text-tertiary" data-testid="artifacts-gallery-count">{items.length}</span>
        {/* ART-41: a .nexgile-artifact file someone sent (it can also be dropped here) */}
        {activeWorkspaceId && mayMake && (
          <PanelHeaderButton
            variant="ghost"
            className="ml-auto h-7 gap-1.5 px-2 text-label-sm text-secondary"
            icon={<FolderInput className="size-3.5" aria-hidden />}
            label={t('artifacts.share.openShared')}
            iconOnlyBelow="sm"
            onClick={() => void openSharedArtifactsFromDialog(activeWorkspaceId)}
            data-testid="artifacts-open-shared"
          />
        )}
      </PanelHeaderRow>
      {sharedDrop.overlay}
      {!policy.enabled && (
        <div role="status" className="mx-gutter mb-2 rounded-md border border-default bg-sunken px-3 py-2 text-label text-secondary" data-testid="artifacts-gallery-off">
          {t(policy.managed.includes('enabled') ? 'artifacts.gallery.offByOrganisation' : 'artifacts.gallery.offInSettings')}
        </div>
      )}
      {loaded && mayMake && <MakeSomethingNewRow types={makeNewTypes} onPick={startNew} className="shrink-0 px-gutter pb-3" />}
      {loaded && artifacts.length > 0 && header}
      {/* `contain: strict`: a new page of cards lays out inside the list, not the whole window */}
      <div ref={scrollRef} className="min-h-0 flex-1 [@media(max-height:32rem)]:min-h-72 overflow-y-auto overflow-x-hidden" style={{ contain: 'strict' }} data-testid="artifacts-gallery-scroll">
        {body}
        {count < items.length && <div ref={sentinelRef} className="h-px" aria-hidden data-testid="artifacts-gallery-more" />}
      </div>
      {renaming && activeWorkspaceId && (
        <RenameArtifactDialog workspaceId={activeWorkspaceId} artifact={renaming} onClose={() => setRenaming(null)} />
      )}
      <DeleteArtifactDialog artifactName={deleting?.name ?? null} onConfirm={() => void confirmDelete()} onCancel={() => setDeleting(null)} />
      {makeNew.dialog}
    </div>
  )
}

interface GalleryItemProps {
  artifact: ArtifactConfig
  workspaceId: string
  onOpen: (artifact: ArtifactConfig) => void
  onRename: (artifact: ArtifactConfig) => void
  onDelete: (artifact: ArtifactConfig) => void
}

/**
 * One card with its menu. Memoised, and skipped by layout and paint while off screen
 * (`content-visibility`), so drawing the next page of a long gallery costs only the new cards.
 */
const GalleryGridItem = React.memo(function GalleryGridItem({ artifact, workspaceId, onOpen, onRename, onDelete }: GalleryItemProps) {
  return (
    <div
      className="group/gallery-item relative min-w-0"
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 300px' }}
      data-testid="artifacts-gallery-item"
      data-artifact-id={artifact.id}
    >
      <LiveArtifactGalleryCard workspaceId={workspaceId} artifact={artifact} onOpen={onOpen} />
      {artifact.projectDeleted && <ProjectDeletedBadge />}
      <GalleryItemMenu
        artifact={artifact}
        workspaceId={workspaceId}
        onOpen={onOpen}
        onRename={onRename}
        onDelete={onDelete}
        className="absolute left-2 top-2 bg-background/90 shadow-minimal opacity-0 transition-opacity duration-150 group-hover/gallery-item:opacity-100 group-focus-within/gallery-item:opacity-100 data-[state=open]:opacity-100 motion-reduce:transition-none"
      />
    </div>
  )
})

/** ART-37: the project it was made in was deleted, and the person kept it. */
function ProjectDeletedBadge() {
  const { t } = useTranslation()
  return (
    <span
      // Beside the item menu (top left), clear of a type's badge (top right)
      className="pointer-events-none absolute left-11 top-2 rounded-full bg-background/90 px-2 py-0.5 text-label-sm text-secondary shadow-minimal"
      data-testid="artifacts-gallery-project-deleted"
    >
      {t('artifacts.gallery.projectDeleted')}
    </span>
  )
}

function Chip({ pressed, count, children, ...props }: { pressed: boolean; count: number; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        'inline-flex h-control items-center gap-1.5 rounded-full border px-3 text-label font-medium outline-none @max-mobile/shell:h-9',
        'transition-[background-color,color] duration-micro ease-out-subtle hover:duration-instant focus-visible:ring-2 focus-visible:ring-accent',
        pressed ? 'border-transparent bg-foreground text-background' : 'border-default text-secondary hover:bg-fill-hover hover:text-foreground',
      )}
      {...props}
    >
      {children}
      <span className={cn('tabular-nums text-label-sm', pressed ? 'text-background/70' : 'text-tertiary')}>{count}</span>
    </button>
  )
}

const toolbarButton =
  'inline-flex h-control items-center gap-1.5 rounded-md border border-default px-2.5 text-label font-medium text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-fill-hover data-[state=open]:text-foreground @max-mobile/shell:h-9'

function FilterMenu({
  state,
  setState,
  projects,
}: {
  state: GalleryState
  setState: (next: (state: GalleryState) => GalleryState) => void
  projects: { id: string; name: string; color?: string }[]
}) {
  const { t } = useTranslation()
  const typeLabel = useArtifactTypeLabel()
  const active = activeFilterCount(state)
  const keepOpen = (event: Event) => event.preventDefault()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={toolbarButton} data-testid="artifacts-gallery-filter" aria-label={active ? t('artifacts.gallery.filterCount', { count: active }) : t('artifacts.gallery.filter')}>
          <ListFilter aria-hidden className="size-3.5" />
          <span className="@max-mobile/shell:sr-only">{t('artifacts.gallery.filter')}</span>
          {active > 0 && <span className="rounded-full bg-accent-solid px-1.5 text-[0.6875rem] tabular-nums text-on-accent">{active}</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t('artifacts.gallery.filterType')}{state.types.length > 0 && ` (${state.types.length})`}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
            {ARTIFACT_TYPES.map(type => (
              <DropdownMenuCheckboxItem
                key={type}
                checked={state.types.includes(type)}
                onCheckedChange={() => setState(s => ({ ...s, types: toggled(s.types, type) }))}
                onSelect={keepOpen}
              >
                {typeLabel(type)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={projects.length === 0}>{t('artifacts.gallery.filterProject')}{state.projectIds.length > 0 && ` (${state.projectIds.length})`}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 max-w-[260px] overflow-y-auto">
            {projects.map(project => (
              <DropdownMenuCheckboxItem
                key={project.id}
                checked={state.projectIds.includes(project.id)}
                onCheckedChange={() => setState(s => ({ ...s, projectIds: toggled(s.projectIds, project.id) }))}
                onSelect={keepOpen}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: project.color ?? 'var(--text-tertiary)' }} aria-hidden />
                  <span className="truncate">{project.name}</span>
                </span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t('artifacts.gallery.filterMadeIn')}{state.madeIn.length > 0 && ` (${state.madeIn.length})`}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {GALLERY_MADE_IN.map((place: GalleryMadeIn) => (
              <DropdownMenuCheckboxItem
                key={place}
                checked={state.madeIn.includes(place)}
                onCheckedChange={() => setState(s => ({ ...s, madeIn: toggled(s.madeIn, place) }))}
                onSelect={keepOpen}
              >
                {t(`artifacts.gallery.madeIn.${place}`)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t('artifacts.gallery.filterDate')}{state.dateRange !== 'any' && ' (1)'}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={state.dateRange} onValueChange={value => setState(s => ({ ...s, dateRange: value as GalleryDateRange }))}>
              {GALLERY_DATE_RANGES.map(range => (
                <DropdownMenuRadioItem key={range} value={range} onSelect={keepOpen}>
                  {t(`artifacts.gallery.date.${range}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!isNarrowed(state)} onSelect={() => setState(clearFilters)}>
          <X /> {t('artifacts.gallery.clearFilters')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SortMenu({ sort, onChange }: { sort: GallerySort; onChange: (sort: GallerySort) => void }) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={toolbarButton} data-testid="artifacts-gallery-sort" aria-label={t('artifacts.gallery.sortBy', { sort: t(`artifacts.gallery.sort.${sort}`) })}>
          <ArrowUpDown aria-hidden className="size-3.5" />
          <span className="@max-mobile/shell:sr-only">{t(`artifacts.gallery.sort.${sort}`)}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('artifacts.gallery.sortLabel')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={sort} onValueChange={value => onChange(value as GallerySort)}>
          {GALLERY_SORTS.map(option => (
            <DropdownMenuRadioItem key={option} value={option}>
              {t(`artifacts.gallery.sort.${option}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NewArtifactMenu({ types, onStart, label }: { types: readonly MakeNewType[]; onStart: (type: MakeNewType) => void; label?: string }) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {label ? (
          <Button type="button" variant="secondary" data-testid="artifacts-gallery-new">
            <Plus /> {label}
          </Button>
        ) : (
          <button type="button" className={toolbarButton} aria-label={t('artifacts.gallery.newArtifact')} data-testid="artifacts-gallery-new">
            <Plus aria-hidden className="size-4" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('artifacts.gallery.newArtifact')}</DropdownMenuLabel>
        {types.map(type => {
          const Icon = artifactTypeIcon(type)
          return (
            <DropdownMenuItem key={type} onSelect={() => onStart(type)} data-testid={`artifacts-gallery-new-${type}`}>
              <Icon aria-hidden />
              {t(`artifacts.makeNew.tile.${type}`)}
              {ARTIFACT_BETA_TYPES.includes(type) && <span className="ml-auto text-[0.6875rem] text-tertiary">{t('artifacts.gallery.beta')}</span>}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One item's menu, on its card and on its row. */
function GalleryItemMenu({ artifact, workspaceId, onOpen, onRename, onDelete, className }: GalleryItemProps & { className?: string }) {
  const { t } = useTranslation()
  const openArtifactInChat = useOpenArtifactInChat(workspaceId)
  const sessionId = artifact.savedFrom?.sessionId || artifact.provenance?.sessionId
  const policy = useArtifactsPolicy()
  // A dashboard's formats depend on what it holds (no chart: no PNG or SVG), so its current version is read when the menu opens
  const [partsContent, setPartsContent] = React.useState<{ version: number; content: string } | null>(null)
  const readParts = (open: boolean) => {
    if (!open || artifact.type !== 'data' || partsContent?.version === artifact.currentVersion) return
    window.electronAPI.getArtifactVersion(workspaceId, artifact.id, artifact.currentVersion)
      .then(result => {
        if (!('error' in result)) setPartsContent({ version: artifact.currentVersion, content: result.content })
      })
      .catch(() => {})
  }
  const shownContent = partsContent?.version === artifact.currentVersion ? partsContent.content : null
  const { mayChange, mayExport, mayWrite } = useArtifactRights()
  const exporters = mayExport ? allowedArtifactExportersFor(artifact.type, policy, artifact.language, shownContent) : []
  const extension = artifactDownloadExtension(artifact.type, artifact.language)
  // Where Download is an export, the workspace builds the file
  const canDownload = isExportFormatAllowed(policy, downloadedExtension(artifact.type, artifact.language)) && (mayExport || !downloadExportFormat(artifact.type))
  // ART-41: Send a copy… and Publish to Claude, of the current version
  const shareMenu = useArtifactShareMenu(workspaceId, artifact, artifact.currentVersion)
  // ART-37: read-only while artifacts are off (or its type is not allowed): no rename or duplicate
  const writable = mayWrite(artifact.type)
  const fail = (key: string) => (err: unknown) =>
    toast.error(t(key), { description: err instanceof Error ? err.message : String(err) })

  const readCurrent = async () => {
    const result = await window.electronAPI.getArtifactVersion(workspaceId, artifact.id, artifact.currentVersion)
    if ('error' in result) throw new Error(t('artifacts.viewer.unreadableTitle', { n: artifact.currentVersion }))
    return result
  }

  const openInChat = () => void openArtifactInChat(artifact)
  const togglePin = () => window.electronAPI.pinArtifact(workspaceId, artifact.id, !artifact.pinned).catch(fail('artifacts.viewer.pinFailed'))
  const duplicate = () =>
    window.electronAPI.duplicateArtifact(workspaceId, artifact.id)
      .then(copy => toast.success(t('artifacts.viewer.duplicated', { name: copy.name })))
      .catch(fail('artifacts.viewer.duplicateFailed'))
  const download = async () => {
    // A kind with a file of its own downloads as that file (a page, a workbook, slides …); the rest as stored
    const asExport = downloadExportFormat(artifact.type)
    if (asExport) {
      await runArtifactExport({ workspaceId, artifact, version: artifact.currentVersion, format: asExport, destination: 'download' })
      return
    }
    try {
      // The version as stored, once it passed the secret check (ART-36)
      await readCurrent()
      const checked = await window.electronAPI.copyArtifact(workspaceId, artifact.id, artifact.currentVersion, 'source')
      const content = 'text' in checked ? checked.text : ''
      const saved = await window.electronAPI.saveTextFile({
        defaultFileName: artifactFileName(artifact.name, extension),
        content,
        title: t('artifacts.viewer.download'),
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      })
      if (saved) toast.success(t('artifacts.viewer.downloaded'), { description: saved.filePath })
    } catch (err) {
      fail('artifacts.viewer.downloadFailed')(err)
    }
  }
  const runExport = async (id: string, destination: ArtifactExportDestination = 'download') => {
    const exporter = exporters.find(e => e.id === id)
    if (!exporter) return
    try {
      const { version, content } = await readCurrent()
      await exporter.run({ workspaceId, artifact, version, content, destination })
    } catch (err) {
      fail('toast.exportFailed')(err)
    }
  }

  return (
    <DropdownMenu onOpenChange={readParts}>
      <DropdownMenuTrigger asChild>
        <IconButton icon={<MoreHorizontal />} aria-label={t('artifacts.card.more', { name: artifact.name })} size="sm" className={className} data-testid="artifacts-gallery-item-menu" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuItem onSelect={() => onOpen(artifact)}>
          <ExternalLink /> {t('artifacts.gallery.open')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void openArtifactInBrowser(workspaceId, { id: artifact.id, name: artifact.name })}>
          <Globe /> {t('artifacts.browser.open')}
        </DropdownMenuItem>
        {sessionId && (
          <DropdownMenuItem onSelect={openInChat}>
            <MessageSquare /> {t('artifacts.viewer.openInChat')}
          </DropdownMenuItem>
        )}
        {(mayChange || canDownload || exporters.length > 0) && <DropdownMenuSeparator />}
        {writable && (
          <DropdownMenuItem onSelect={() => onRename(artifact)}>
            <Pencil /> {t('artifacts.viewer.rename')}
          </DropdownMenuItem>
        )}
        {mayChange && (
          <DropdownMenuItem onSelect={() => void togglePin()}>
            {artifact.pinned ? <PinOff /> : <Pin />} {artifact.pinned ? t('artifacts.viewer.unpin') : t('artifacts.viewer.pin')}
          </DropdownMenuItem>
        )}
        {writable && (
          <DropdownMenuItem onSelect={() => void duplicate()}>
            <Copy /> {t('artifacts.viewer.duplicate')}
          </DropdownMenuItem>
        )}
        {(canDownload || exporters.length > 0) && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Upload /> {t('artifacts.viewer.export')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <ArtifactExportMenuItems
              parts={PLAIN_EXPORT_MENU_PARTS}
              artifact={artifact}
              exporters={exporters}
              download={canDownload && !downloadExportFormat(artifact.type) ? { extension, run: () => void download() } : undefined}
              onExport={(id, destination) => void runExport(id, destination)}
              {...shareMenu}
            />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        )}
        {mayChange && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onDelete(artifact)}>
              <Trash2 /> {t('artifacts.viewer.delete')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

