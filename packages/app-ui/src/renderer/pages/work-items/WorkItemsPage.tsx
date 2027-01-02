/**
 * Work items (HND-03, #435): the person's Nexgile Cloud work items, read through the workspace's `nexgile-specs` source
 * (`workItems:*`, all local), full width like Workflows: the list on the left, the selected item's page on the right.
 *
 * - Without a signed-in source the view is its empty state with **Sign in to Nexgile Cloud** (Settings → Account).
 * - It reloads on window focus and every 2 minutes while shown; never while the window is hidden, and the list at most
 *   once per 2 minutes by itself (a filter change, Refresh or a push reload at once).
 * - A push (`workItems:changed`, `cloudSpecs:changed`) reloads it; a 429 tries again after its `Retry-After`.
 * - Nothing here starts work: only the person's Start buttons do.
 * - On a phone (the compact shell) it is one of the two at a time: the list, or the pressed item with a way back.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ListTodo, RefreshCw } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { Button } from '@/components/ui/button'
import { PanelHeaderCenterButton } from '@/components/ui/PanelHeaderCenterButton'
import { PanelHeaderRow } from '@/components/app-shell/PanelHeaderRow'
import { cn } from '@/lib/utils'
import { deriveConnectionStatus } from '@/components/ui/source-connection-status'
import { NEXGILE_SPECS_SOURCE_SLUG } from '@nexgile/shared/cloud/config'
import type { CloudSpecProject, CloudWorkItemSummary, WorkItemsListFilter, WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import { WorkItemList, type WorkItemListFilters } from './WorkItemList'
import { WorkItemDetail } from './WorkItemDetail'
import { ProblemNote } from './ProblemNote'
import { isSignInProblem, projectOfFilter, statusesOf, WORK_ITEMS_REFRESH_MS } from './work-items-view'

const DEFAULT_FILTERS: WorkItemListFilters = { status: 'open', project: 'all', assignee: 'me' }

function listFilter(filters: WorkItemListFilters, cursor?: string): WorkItemsListFilter {
  const project = projectOfFilter(filters.project)
  const statuses = statusesOf(filters.status)
  return {
    assignee: filters.assignee,
    ...(statuses ? { status: statuses } : {}),
    ...(project ? { organisation: project.organisation, project: project.project } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

export function WorkItemsPage({ selected }: { selected: { organisation: string; key: string } | null }) {
  const { t } = useTranslation()
  const { activeWorkspaceId, isCompactMode, leadingAction } = useAppShellContext()
  const { navigate } = useNavigation()
  const [filters, setFilters] = useState<WorkItemListFilters>(DEFAULT_FILTERS)
  const [items, setItems] = useState<CloudWorkItemSummary[]>([])
  const [projects, setProjects] = useState<CloudSpecProject[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [problem, setProblem] = useState<WorkItemsProblem | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [detailToken, setDetailToken] = useState(0)
  const lastListAt = useRef(0)
  /** Whether the page shows the sign-in state, for the sources push (read outside render). */
  const showsSignIn = useRef(false)
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return
    const seq = ++loadSeq.current
    lastListAt.current = Date.now()
    setLoading(true)
    try {
      const result = await window.electronAPI.listWorkItems(activeWorkspaceId, listFilter(filters))
      if (seq !== loadSeq.current) return
      if (result.ok) {
        setItems(result.items)
        setProjects(result.projects)
        setNextCursor(result.nextCursor)
        setProblem(null)
      } else {
        setProblem(result.problem)
        if (isSignInProblem(result.problem)) {
          setItems([])
          setNextCursor(null)
        }
      }
    } catch (error) {
      if (seq === loadSeq.current) setProblem({ code: 'unreachable', message: error instanceof Error ? error.message : String(error) })
    } finally {
      if (seq === loadSeq.current) {
        setLoading(false)
        setLoadedOnce(true)
      }
    }
  }, [activeWorkspaceId, filters])

  // What comes after the rows that are there is of the filter of before: it is asked for only once the new rows say where they end
  const changeFilters = useCallback((next: WorkItemListFilters) => {
    setFilters(next)
    setNextCursor(null)
  }, [])

  const loadMore = useCallback(async () => {
    if (!activeWorkspaceId || !nextCursor) return
    // The next page belongs to the list that is there: after another choice it is not added to the new one
    const seq = loadSeq.current
    const result = await window.electronAPI.listWorkItems(activeWorkspaceId, listFilter(filters, nextCursor))
    if (seq !== loadSeq.current) return
    if (result.ok) {
      setItems(current => [...current, ...result.items.filter(item => !current.some(known => known.organisation === item.organisation && known.key === item.key))])
      setNextCursor(result.nextCursor)
    } else {
      setProblem(result.problem)
    }
  }, [activeWorkspaceId, filters, nextCursor])

  /** Everything again: the list and the open item. */
  const reload = useCallback(() => {
    void load()
    setDetailToken(n => n + 1)
  }, [load])

  useEffect(() => {
    void load()
  }, [load])

  // By itself: on focus and every 2 minutes while the window is shown, the list at most once per 2 minutes
  useEffect(() => {
    const due = () => Date.now() - lastListAt.current >= WORK_ITEMS_REFRESH_MS - 1000
    const onFocus = () => {
      if (due()) void load()
      setDetailToken(n => n + 1)
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && due()) reload()
    }, WORK_ITEMS_REFRESH_MS)
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [load, reload])

  // Pushes: an item changed (or, with null, the list), or the workspace's sign-in changed
  useEffect(() => {
    const offItems = window.electronAPI.onWorkItemsChanged((workspaceId, key) => {
      if (workspaceId !== activeWorkspaceId) return
      void load()
      if (key === null || key === selected?.key) setDetailToken(n => n + 1)
    })
    const offCloud = window.electronAPI.onCloudSpecsChanged(workspaceId => {
      if (workspaceId === null || workspaceId === activeWorkspaceId) reload()
    })
    // The source's own sign-in ends after Settings' push (the browser answers later), and a refused one marks it:
    // read again when the source and the page disagree, so an open view never keeps saying "Sign in" after it finished
    const offSources = window.electronAPI.onSourcesChanged((workspaceId, sources) => {
      if (workspaceId !== activeWorkspaceId) return
      const source = sources.find(s => s.config.slug === NEXGILE_SPECS_SOURCE_SLUG)
      const signedIn = !!source?.config.enabled && deriveConnectionStatus(source) === 'connected'
      if (signedIn === showsSignIn.current) reload()
    })
    return () => {
      offItems()
      offCloud()
      offSources()
    }
  }, [activeWorkspaceId, selected?.key, load, reload])

  // 429: try again once its Retry-After has passed
  useEffect(() => {
    if (problem?.code !== 'rate_limited') return
    const timer = setTimeout(reload, Math.max(1, problem.retryAfterSeconds) * 1000)
    return () => clearTimeout(timer)
  }, [problem, reload])

  const openSettings = useCallback(() => navigate(routes.view.settings('account')), [navigate])

  const signIn = problem && isSignInProblem(problem)
  useEffect(() => {
    showsSignIn.current = !!signIn
  }, [signIn])

  if (!activeWorkspaceId) return null

  return (
    <div className="flex h-full flex-col" data-testid="work-items-page">
      <PanelHeaderRow className="px-gutter" contentClassName="justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isCompactMode && (selected && !signIn ? (
            <PanelHeaderCenterButton
              icon={<ChevronLeft className="h-4 w-4" />}
              onClick={() => navigate(routes.view.workItems())}
              tooltip={t('common.backToList')}
              className="panel-header-back"
              data-testid="work-items-back"
            />
          ) : leadingAction)}
          <h1 className="min-w-0 truncate text-label-lg font-semibold" title={t('specs.workItems.list.title')}>{t('specs.workItems.list.title')}</h1>
          {!signIn && loadedOnce && <span className="text-label-sm tabular-nums text-tertiary" data-testid="work-items-count">{items.length}{nextCursor !== null && '+'}</span>}
          {loading && <Spinner className="size-3" />}
        </div>
        {!signIn && (
          <Button type="button" variant="ghost" size="sm" onClick={reload} aria-label={t('specs.workItems.desktop.refresh')}>
            <RefreshCw /> <span className="max-[16rem]:hidden">{t('specs.workItems.desktop.refresh')}</span>
          </Button>
        )}
      </PanelHeaderRow>

      {signIn ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-gutter text-center" data-testid="work-items-empty">
          <ListTodo className="size-6 text-tertiary" />
          <h2 className="text-label-lg font-semibold">{t('specs.workItems.desktop.signInTitle')}</h2>
          <ProblemNote problem={problem!} onSignIn={openSettings} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-4 px-gutter py-4">
          {(!isCompactMode || !selected) && <div className={cn('flex flex-col gap-2', isCompactMode ? 'min-w-0 flex-1' : 'w-[26rem] shrink-0')} role="region" aria-label={t('specs.workItems.list.title')}>
            {problem && <ProblemNote problem={problem} onRetry={reload} onSignIn={openSettings} compact />}
            {!loadedOnce ? (
              <span className="flex items-center gap-2 px-2 py-6 text-label text-tertiary"><Spinner /> {t('specs.workItems.list.loading')}</span>
            ) : (
              <WorkItemList
                items={items}
                projects={projects}
                filters={filters}
                onFiltersChange={changeFilters}
                selected={selected}
                onSelect={item => navigate(routes.view.workItems({ organisation: item.organisation, key: item.key }))}
                loading={loading}
                unread={problem !== null}
                hasMore={nextCursor !== null}
                onLoadMore={() => void loadMore()}
              />
            )}
          </div>}
          {(!isCompactMode || selected) && <div className="flex min-w-0 flex-1 flex-col overflow-y-auto rounded-md border border-subtle">
            {selected ? (
              <WorkItemDetail
                key={`${activeWorkspaceId}/${selected.organisation}/${selected.key}`}
                workspaceId={activeWorkspaceId}
                organisation={selected.organisation}
                itemKey={selected.key}
                reloadToken={detailToken}
                onRetrySignIn={openSettings}
                onOpenItem={key => navigate(routes.view.workItems({ organisation: selected.organisation, key }))}
              />
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-label text-tertiary">{t('specs.workItems.desktop.selectItem')}</div>
            )}
          </div>}
        </div>
      )}
    </div>
  )
}
