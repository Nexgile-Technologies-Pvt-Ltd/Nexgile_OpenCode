/**
 * A project while Threads is on, as Claude's project view: opening a project opens its chat.
 *
 * - Header: the project's icon (its Settings), its name with a menu (Pin / Unpin, Rename…,
 *   Settings, Archive / Unarchive, Delete), then **Threads** (with how many wait on the person),
 *   **Library** and ··· (Scheduled tasks, Pause / Resume, Settings).
 * - The project chat fills the page (`ProjectChatColumn`). Its own `/` commands run here
 *   (`runCommand`, `project-chat-commands.ts`): each opens a part of the project or the app.
 * - A panel at its right shows the threads list (`ProjectThreadsPanel`, with the project's plain
 *   chats), a thread (`ThreadPane`: "Threads › title"), the Library (artifacts, files and links), the
 *   project's Artifacts (ART-25: the gallery's cards with a thread filter), one artifact (its side
 *   panel: an artifact card anywhere on the page opens there), the scheduled tasks, the `/btw` side
 *   questions, or Compare side by side. It can fill the page
 *   (Expand) and closes with ✕; a thread's card or link in the chat opens the thread in it. Where the
 *   chat and a panel do not fit side by side (a phone, the editor open beside the project), it fills
 *   the page until it is closed.
 * - Settings open as a pop-up (`ProjectSettingsDialog`).
 * - A thread's browser opens at the right of the thread's chat, and the panel widens for both: most
 *   of the page, the project chat keeping its least. Where the page has no room for the project chat
 *   too, the panel fills it until the browser closes (Back to project / Collapse gives the project
 *   chat back, the browser then above the thread's chat). Dragged, its width is kept apart.
 *
 * Which panel is open is kept per project (`projectPanelAtom`, `projectOpenThreadAtom`), so moving
 * away from the project and back finds it as it was.
 */

import * as React from 'react'
import { MarkdownLinkScope } from '@nexgile/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import {
  Archive,
  ArchiveRestore,
  CalendarClock,
  ChevronDown,
  Layers,
  Library,
  ListTodo,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Settings,
  Target,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { PanelHeader } from '@/components/app-shell/PanelHeader'
import { ProjectGoalLine } from './ProjectGoalLine'
import { isProjectPinned } from '@/components/app-shell/SidebarHistory'
import { Info_Alert, Info_Badge } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { RenameDialog } from '@/components/ui/rename-dialog'
import { useAppShellContext } from '@/context/AppShellContext'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { opensInBrowserPanel } from '@/lib/link-destination'
import { showChatNotStarted } from '@/lib/chat-not-started'
import { navigate, navigateFromHere, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { CHAT_LAYOUT } from '@/config/layout'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { browserDockSessionsAtom, browserDockTabsAtom, toggleBrowserDockAtom } from '@/atoms/browser-dock'
import { LiveDock } from '@/components/screen/LiveDock'
import {
  feedbackDialogRequestAtom,
  projectChatPickerRequestAtom,
  projectOpenThreadAtom,
  projectPageTabRequestAtom,
  projectArtifactAtom,
  projectGoalPagesAtom,
  projectPanelAtom,
  projectRenameRequestAtom,
  projectSettingsOpenAtom,
  type ProjectPanel,
  type ProjectSettingsSection,
  projectSideBySideAtom,
} from '@/atoms/project-page'
import { useShowSideBySide } from '@/components/projects/threads/useShowSideBySide'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { isSnoozed, isWaiting } from '@nexgile/shared/threads/overview'
import { ProjectIcon } from '@/components/projects/ProjectIcon'
import { useProjectActions } from '@/components/projects/ProjectActions'
import { canDeleteProject, isProjectArchived } from '@/components/projects/project-archive'
import { GoalPage, GoalSide } from '@/components/projects/goal/GoalPage'
import { useWorkstreamGoal } from '@/components/projects/goal/use-goal'
import { addressWithoutThread, asksForChanges, projectOfAddress, useGoalOfAddress, useThreadOfAddress } from './thread-in-address'
import { ProjectRunBar } from '@/components/projects/ProjectEnvironment'
import { ProjectLibrarySection } from '@/components/projects/ProjectLibrary'
import { ProjectArtifactLinks, ProjectArtifactsGrid } from '@/components/projects/ProjectArtifacts'
import { ArtifactView } from '@/components/artifacts/ArtifactView'
import { ArtifactPanelContext, type ArtifactPanelOpener } from '@/components/artifacts/artifact-open'
import { ProjectLinksSection } from '@/components/projects/ProjectLinks'
import { ProjectSchedulesSection } from '@/components/projects/ProjectSchedules'
import { LoadError, ProjectChatColumn, stopThread, useProjectThreads } from '@/components/projects/threads/ProjectThreadsTabs'
import { projectBrowserDockId } from '@nexgile/shared/projects/browser-dock'
import { ProjectThreadsPanel, type ProjectChatRow } from '@/components/projects/threads/ProjectOverview'
import { ThreadPane } from '@/components/projects/threads/ThreadPane'
import { WorkedOutPlace } from '@/components/databases/WorkedOutPlace'
import { ThreadAppsProvider } from '@/components/projects/threads/ThreadApp'
import { ThreadMachinesContext } from '@/components/projects/threads/ThreadOwnMachine'
import { ThreadsSideBySide } from '@/components/projects/threads/ProjectAttempts'
import { ProjectSidePane, useProjectSideQuestions } from '@/components/projects/threads/ProjectSidePane'
import { setProjectPaused } from '@/components/projects/threads/ThreadLimitLines'
import { ProjectSettingsDialog } from './ProjectSettingsDialog'
import { projectCommandAction } from './project-chat-commands'
import { parseGoalCommand, type ParsedProjectCommand } from '@nexgile/shared/threads/project-commands'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { localPort } from '@/lib/local-port'
import { goalConditionOf } from '@nexgile/shared/slash-commands/goal'
import { hostNow } from '@nexgile/ui/host-clock'
import { notifyGoalChanged } from '@/components/editor-commands/GoalChip'
import { getContextDisplay, getContextDisplayLabels } from '@/components/app-shell/input/context-display'
import { chatIsMade, startTypingAhead } from '@/components/app-shell/input/typed-ahead'
import { isListedChat } from '@/utils/session'
import {
  BROWSER_PANEL_WIDTH_KEY,
  PROJECT_CHAT_MIN_WIDTH,
  THREAD_BROWSER_PANEL_MIN_WIDTH,
  ProjectPanelSash,
  browserPanelWidth,
  rowTooNarrow,
  useProjectPanelWidth,
} from './ProjectPanelSash'
import { unlessTypedOn } from '@/hooks/useTypedOn'

export function ProjectWorkspace({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const slug = project.config.slug
  const name = project.config.name
  const { state, error, reload } = useProjectThreads(workspaceId, slug, project.config.id)
  const [panes, setPanes] = useAtom(projectOpenThreadAtom)
  const [panels, setPanels] = useAtom(projectPanelAtom)
  const [settings, setSettings] = useAtom(projectSettingsOpenAtom)
  const [artifactTargets, setArtifactTargets] = useAtom(projectArtifactAtom)
  const [tabRequest, setTabRequest] = useAtom(projectPageTabRequestAtom)
  const [expanded, setExpanded] = useState(false)
  // THR-17: threads side by side, filling the page (also from a thread's menu in the threads list).
  const compared = useAtomValue(projectSideBySideAtom)[slug] ?? null
  const showSideBySide = useShowSideBySide(slug)
  const setCompared = useCallback((ids: readonly string[] | null) => showSideBySide(ids ?? []), [showSideBySide])
  // The right panel's width, dragged on its left edge (kept on this device).
  const panelRef = useRef<HTMLElement>(null)
  const { width: panelWidth, setWidth: setPanelWidth, keep: keepPanelWidth } = useProjectPanelWidth()
  const browserWidth = useProjectPanelWidth(BROWSER_PANEL_WIDTH_KEY)
  const hostKind = useHostCapabilities().kind
  // The row the chat and the panel share: how wide it is decides where a thread's browser fits
  const rowRef = useRef<HTMLDivElement>(null)
  const [rowWidth, setRowWidth] = useState(0)
  useLayoutEffect(() => {
    const row = rowRef.current
    if (!row) return
    const measure = () => setRowWidth(Math.round(row.getBoundingClientRect().width))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])
  const [renaming, setRenaming] = useState<string | null>(null)
  const side = useProjectSideQuestions(workspaceId, slug)
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const { onCreateSession, onInputChange, onOpenUrl, isCompactMode } = useAppShellContext()
  const browserSessions = useAtomValue(browserDockSessionsAtom)
  const browserDockId = projectBrowserDockId(workspaceId, project.config.id)
  const browserExpanded = useAtomValue(browserDockTabsAtom)[browserDockId]?.expanded
  const toggleBrowserDock = useSetAtom(toggleBrowserDockAtom)
  const closeBrowser = useCallback(() => {
    toggleBrowserDock({ sessionId: browserDockId, open: false })
  }, [toggleBrowserDock, browserDockId])
  const projectActions = useProjectActions(workspaceId, { onDeleted: (_, goFromHere) => goFromHere(routes.view.projects()) })
  const pane = panes[slug]
  const panel = panels[slug]
  const archived = isProjectArchived(project)
  const pinned = isProjectPinned(project)

  // AUT-7: the page Goal takes the place of the chat's messages, where a workstream can have a goal that is a number
  const [goalPages, setGoalPage] = useAtom(projectGoalPagesAtom)
  const wantsGoal = goalPages.includes(project.config.id)
  const measuredGoal = useWorkstreamGoal(workspaceId, project.config.id, slug, wantsGoal)
  const hasGoalPage = measuredGoal.view !== null && (measuredGoal.view !== undefined || measuredGoal.error !== null)
  const goalOpen = wantsGoal && measuredGoal.view !== null
  const showGoal = useCallback((isOpen: boolean) => setGoalPage(project.config.id, isOpen), [setGoalPage, project.config.id])

  const setPanel = useCallback((next: ProjectPanel | undefined) => {
    setPanels(prev => (prev[slug] === next ? prev : { ...prev, [slug]: next }))
  }, [setPanels, slug])
  const setPane = useCallback((next: { threadId: string; runInsights?: boolean; changes?: boolean } | undefined) => {
    setPanes(prev => ({ ...prev, [slug]: next }))
  }, [setPanes, slug])

  // The threads and the open one as they are when an address is clicked, for `openThreadUrl`
  const threadsNow = useRef<ReadonlyMap<string, ThreadRecord>>(new Map())
  const openPane = useRef(pane)
  const openThread = useCallback((threadId: string, runInsights?: boolean, changes?: boolean) => {
    setCompared(null)
    setPane({ threadId, ...(runInsights && { runInsights }), ...(changes && { changes }) })
    void window.electronAPI.threads.markRead(workspaceId, slug, [threadId]).catch(() => {})
  }, [setPane, workspaceId, slug])
  const closePanel = useCallback(() => {
    setPane(undefined)
    setPanel(undefined)
    setCompared(null)
    setExpanded(false)
  }, [setPane, setPanel, setCompared])
  const openProjectUrl = useCallback((url: string, external = false) => {
    // The panel makes room for the page's browser, when the link opens there
    const panelAvailable = window.electronAPI.isChannelAvailable('browser-pane:create')
    if (opensInBrowserPanel({ url, external, host: hostKind, panelId: browserDockId, panelAvailable })) closePanel()
    onOpenUrl(url, external, browserDockId)
  }, [onOpenUrl, browserDockId, closePanel, hostKind])
  // MCH-2: an app on a thread's own machine is at `localhost` only there: it opens in that thread's browser
  const openThreadUrl = useCallback((threadId: string, url: string, external = false) => {
    const thread = threadsNow.current.get(threadId)
    if (!thread?.machine || !thread.sessionId || localPort(url) === null) {
      openProjectUrl(url, external)
      return
    }
    if (openPane.current?.threadId !== threadId) openThread(threadId)
    onOpenUrl(url, external, thread.sessionId)
  }, [openProjectUrl, openThread, onOpenUrl])
  const showPanel = useCallback((next: ProjectPanel, toggle = true) => {
    if (toggle && panel === next && !pane && !compared) {
      closePanel()
      return
    }
    setPane(undefined)
    setCompared(null)
    setPanel(next)
  }, [panel, pane, compared, closePanel, setPane, setPanel])
  // ART-25: an artifact card anywhere on the page (a report, a thread's pane, the Artifacts panel,
  // the Library) opens the artifact in the project's panel, as a chat's cards open its side panel.
  const artifactTarget = artifactTargets[slug]
  const artifactOpener = useMemo<ArtifactPanelOpener>(() => ({
    open(target) {
      setArtifactTargets(prev => ({ ...prev, [slug]: target }))
      setPane(undefined)
      setCompared(null)
      setPanel('artifact')
    },
  }), [setArtifactTargets, slug, setPane, setPanel, setCompared])
  const backToList = useCallback(() => {
    setPane(undefined)
    setCompared(null)
    setPanel('threads')
  }, [setPane, setPanel])
  const openSettings = useCallback((section: ProjectSettingsSection = 'general') => {
    setSettings({ projectSlug: slug, section })
  }, [setSettings, slug])

  // A Threads command (or Create in New project) asked for a part of the project: the chat, or its threads
  useEffect(() => {
    if (!tabRequest || tabRequest.projectSlug !== slug) return
    if (tabRequest.tab === 'threads' || tabRequest.tab === 'overview') showPanel('threads', false)
    else if (tabRequest.tab === 'schedules') showPanel('schedules', false)
    else if (tabRequest.tab === 'context') showPanel('library', false)
    else if (tabRequest.tab === 'artifacts') showPanel('artifacts', false)
    else if (tabRequest.tab === 'settings') openSettings()
    if (tabRequest.tab === 'goal' || tabRequest.tab === 'chat') showGoal(tabRequest.tab === 'goal')
    setTabRequest(null)
  }, [tabRequest, slug, showPanel, openSettings, showGoal, setTabRequest])

  // Leaving the project (a session opened from Settings > Usage, say) closes its Settings pop-up,
  // so it does not open again by itself when the person comes back.
  useEffect(() => () => {
    setSettings(prev => (prev?.projectSlug === slug ? null : prev))
  }, [setSettings, slug])

  // Rename… from the sidebar's project menu
  const [renameRequest, setRenameRequest] = useAtom(projectRenameRequestAtom)
  useEffect(() => {
    if (renameRequest !== slug) return
    setRenaming(name)
    setRenameRequest(null)
  }, [renameRequest, slug, name, setRenameRequest])

  // The project's plain chats: its sessions that are no thread's
  const chats = useMemo<ProjectChatRow[]>(() => {
    const threadSessions = new Set((state?.threads ?? []).flatMap(th => (th.sessionId ? [th.sessionId] : [])))
    const rows: ProjectChatRow[] = []
    for (const meta of sessionMetaMap.values()) {
      if (meta.projectId !== project.config.id || !isListedChat(meta) || meta.isArchived || meta.parentSessionId) continue
      if (threadSessions.has(meta.id)) continue
      rows.push({
        id: meta.id,
        name: meta.name || t('projectUsage.unnamedSession'),
        at: meta.lastMessageAt ?? meta.createdAt ?? 0,
        working: meta.isProcessing,
        unread: meta.hasUnread,
      })
    }
    return rows
  }, [sessionMetaMap, project.config.id, state?.threads, t])

  const requestPicker = useSetAtom(projectChatPickerRequestAtom)
  const requestFeedback = useSetAtom(feedbackDialogRequestAtom)
  const goal = project.config.goal
  // `/goal` (MSH-09): `/goal <condition>` is sent and starts a goal thread; its open ones are those
  // whose task is a /goal. `/goal clear` clears their goal, as Claude Code's /goal clear does.
  const goalThreads = useMemo(() => (state?.threads ?? []).filter(th => !th.resolvedAt && goalConditionOf(th.task) !== null), [state?.threads])
  const clearGoals = useCallback(async () => {
    const live = goalThreads.filter(th => th.sessionId)
    if (live.length === 0) {
      toast.info(t('threads.commands.goalNothingToClear'))
      return
    }
    try {
      await Promise.all(live.map(th => window.electronAPI.sessionCommand(th.sessionId!, { type: 'editorCommand', request: { kind: 'goalClear' } })))
      for (const th of live) notifyGoalChanged(th.sessionId!)
      toast.success(t('threads.commands.goalCleared'), { description: live.map(th => th.title).join(' · ') })
    } catch (err) {
      console.error('[ProjectWorkspace] Clearing the goals failed:', err)
      toast.error(t('editorCommands.failed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }, [goalThreads, t])
  const showContext = useCallback(async () => {
    const sessionId = state?.coordinatorSessionId
    const session = sessionId ? await window.electronAPI.getSessionMessages(sessionId).catch(() => null) : null
    const usage = session?.tokenUsage
    const display = getContextDisplay(usage ? { inputTokens: usage.inputTokens, contextWindow: usage.contextWindow, contextUsage: usage.contextUsage } : undefined)
    if (!usage || !display.visible) {
      toast.info(t('threads.commands.contextTitle'), { description: t('threads.commands.contextNone') })
      return
    }
    const labels = getContextDisplayLabels(display, t)
    toast.info(t('threads.commands.contextTitle'), {
      description: [labels.usage, labels.percent, labels.qualifier].filter(Boolean).join(' · '),
    })
  }, [state?.coordinatorSessionId, t])
  /** The project chat's own `/` commands (`/btw` and `/batch` never come here). */
  const runCommand = useCallback(({ command, args }: ParsedProjectCommand) => {
    const action = projectCommandAction(command.name)
    if (!action) return
    switch (action.kind) {
      case 'settings': openSettings(action.section); return
      case 'panel': showPanel(action.panel, false); return
      case 'picker': requestPicker({ projectSlug: slug, picker: action.picker }); return
      case 'rename': setRenaming(name); return
      case 'plugins': navigate(routes.view.settings('plugins')); return
      case 'feedback': requestFeedback(n => n + 1); return
      case 'context': void showContext(); return
      case 'pause':
        if (state?.pausedAt) toast.info(t('threads.commands.alreadyPaused'))
        else void setProjectPaused(workspaceId, slug, true, t)
        return
      case 'goal': {
        // `/goal <condition>` never gets here: the box sends it, and a goal thread starts
        if (parseGoalCommand(args).kind === 'clear') {
          void clearGoals()
          return
        }
        const lines = [...(goal ? [t('threads.commands.goalLine', { goal })] : []), ...goalThreads.map(th => th.title)]
        if (lines.length === 0) toast.info(t('threads.commands.goalNone'), { description: t('threads.commands.goalNoneHint') })
        else toast.info(t('threads.commands.goalShow'), { description: lines.join(' · ') })
        return
      }
    }
  }, [openSettings, showPanel, requestPicker, slug, name, requestFeedback, showContext, state?.pausedAt, workspaceId, t, clearGoals, goalThreads, goal])

  const waiting = state ? state.threads.filter(th => isWaiting(th, state.threads) && !isSnoozed(th, hostNow())).length : 0

  const newChat = useCallback(async () => {
    const goFromHere = navigateFromHere()
    startTypingAhead(t('chatInput.placeholder.describeTask'), onInputChange)
    try {
      const session = await onCreateSession(workspaceId, { projectId: project.config.id })
      chatIsMade(session?.id ?? null)
      if (session?.id) goFromHere(routes.view.allSessions(session.id))
    } catch (err) {
      chatIsMade(null)
      showChatNotStarted(t, err)
    }
  }, [onCreateSession, onInputChange, workspaceId, project.config.id, t])

  const mayChange = useRoleAllows('projects:update')
  const mayPause = useRoleAllows('threads:setPaused')
  const setPinned = async (next: boolean) => {
    try {
      await window.electronAPI.updateProject(workspaceId, slug, { pinnedAt: next ? hostNow() : null })
    } catch (err) {
      console.error('[ProjectWorkspace] Failed to update project pin:', err)
      toast.error(t('toast.failedToUpdateProject'), { description: err instanceof Error ? err.message : undefined })
    }
  }
  const rename = async () => {
    const next = renaming?.trim()
    if (!next) return
    try {
      await window.electronAPI.updateProject(workspaceId, slug, { name: next })
      setRenaming(unlessTypedOn(renaming, null))
      toast.success(t('projectInfo.saved'))
    } catch (err) {
      console.error('[ProjectWorkspace] Rename failed:', err)
      toast.error(t('projectInfo.saveFailed'), { description: err instanceof Error ? err.message : undefined })
    }
  }

  const paneThread = pane && state ? state.threads.find(th => th.id === pane.threadId) : undefined
  const threadDirectory = paneThread?.worktreeRemovedAt ? paneThread.folder : paneThread?.workDir || paneThread?.worktree || paneThread?.folder
  const threadsById = useMemo(() => new Map((state?.threads ?? []).map(th => [th.id, th])), [state?.threads])
  threadsNow.current = threadsById
  openPane.current = pane
  const threadMachines = useMemo(() => (state?.machines ? { offer: state.machines, worksOn: projectThreadSettings(project.config).worksOn } : null), [state?.machines, project.config])
  // The address names one of this project's threads: it opens beside the chat as soon as the threads are here
  const threadAsked = useThreadOfAddress()
  const [lookedAgainFor, setLookedAgainFor] = useState<string | null>(null)
  useEffect(() => {
    if (!threadAsked) return
    if (!threadsById.has(threadAsked)) {
      // Another project's, whose page is not here yet, or this one's threads are not
      const named = projectOfAddress(window.location.search)
      if (!state || error || (named !== slug && named !== project.config.id)) return
      // It may have been started a moment ago, and the list on the screen is older: only a new one tells that it is gone
      if (lookedAgainFor !== threadAsked) {
        void reload().then(() => setLookedAgainFor(threadAsked))
        return
      }
      window.history.replaceState(window.history.state, '', addressWithoutThread(window.location.href))
      toast.info(t('threads.notHere'), { duration: 10_000 })
      return
    }
    const changes = asksForChanges(window.location.search)
    window.history.replaceState(window.history.state, '', addressWithoutThread(window.location.href))
    openThread(threadAsked, false, changes)
  }, [threadAsked, threadsById, openThread, state, error, lookedAgainFor, reload, slug, project.config.id, t])
  const goalAsked = useGoalOfAddress()
  useEffect(() => {
    if (!goalAsked || (goalAsked !== slug && goalAsked !== project.config.id)) return
    window.history.replaceState(window.history.state, '', addressWithoutThread(window.location.href))
    showGoal(true)
  }, [goalAsked, slug, project.config.id, showGoal])
  /** From the page Goal back to the chat, at one entry of it. */
  const goalButton = useRef<HTMLButtonElement>(null)
  const showEntry = useRef<((entryId: string) => void) | null>(null)
  const openChat = useCallback((entryId?: string) => {
    showGoal(false)
    // The messages are hidden until the page is gone, and what had the focus goes with it
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (entryId) showEntry.current?.(entryId)
      const card = entryId ? rowRef.current?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(entryId)}"]`) : null
      card?.scrollIntoView({ block: 'center' })
      ;(card?.querySelector('button') ?? goalButton.current)?.focus({ preventScroll: true })
    }))
  }, [showGoal])
  const panelOpen = !!compared || !!paneThread || !!panel
  const projectBrowserOpen = !panelOpen && browserSessions.has(browserDockId)
  // The open thread's browser (at the right of its chat): the panel takes room for both
  const threadBrowserOpen = !compared && !!paneThread?.sessionId && browserSessions.has(paneThread.sessionId) && !isCompactMode
  // Room for the project chat beside both (before the row is measured, taken as so)
  const roomBeside = rowWidth === 0 || rowWidth >= PROJECT_CHAT_MIN_WIDTH + THREAD_BROWSER_PANEL_MIN_WIDTH
  // Back to project / Collapse while the browser filled the page: the project chat stays, until the browser closes
  const [keptChat, setKeptChat] = useState(false)
  useEffect(() => { if (!threadBrowserOpen) setKeptChat(false) }, [threadBrowserOpen, paneThread?.id])
  const browserFills = threadBrowserOpen && !roomBeside && !keptChat
  // Not enough room for the chat and a panel side by side (a phone, or the editor open beside the project): the panel
  // takes the chat's place until it is closed
  const narrow = rowTooNarrow(rowWidth)
  const fill = expanded || !!compared || browserFills || narrow
  const browserBeside = threadBrowserOpen && roomBeside && !fill
  const toggleThreadExpand = useCallback(() => {
    if (!fill) {
      setExpanded(true)
      return
    }
    setExpanded(false)
    if (threadBrowserOpen && !roomBeside) setKeptChat(true)
  }, [fill, threadBrowserOpen, roomBeside])
  // The panel's width beside the chat: as dragged (kept apart while a thread's browser is open), else its default
  const draggedWidth = browserBeside ? browserWidth.width : panelWidth
  const panelStyle: React.CSSProperties | undefined = fill
    ? undefined
    : draggedWidth
      ? { width: draggedWidth, maxWidth: `calc(100% - ${PROJECT_CHAT_MIN_WIDTH}px)` }
      : browserBeside
        ? { width: browserPanelWidth(rowWidth || THREAD_BROWSER_PANEL_MIN_WIDTH + PROJECT_CHAT_MIN_WIDTH) }
        : undefined

  const frame = (title: string, testId: string, children: React.ReactNode) => (
    <div className="flex h-full min-h-0 flex-col" data-testid={testId}>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-separator pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-label font-medium text-foreground">{title}</h2>
        {!narrow && (
          <IconButton
            tooltipSide="bottom"
            size="md"
            aria-label={t(expanded ? 'projectWorkspace.collapse' : 'projectWorkspace.expand')}
            tooltip
            icon={expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            onClick={() => setExpanded(on => !on)}
          />
        )}
        <IconButton tooltipSide="bottom" size="md" aria-label={t('common.close')} tooltip icon={<X className="size-4" />} onClick={closePanel} data-testid="project-panel-close" />
      </header>
      <div className="relative min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
    </div>
  )

  let panelContent: React.ReactNode = null
  if (state && compared) {
    // THR-17: Compare side by side (the panel fills the page); a column's title opens its thread
    panelContent = (
      <div className="relative h-full overflow-y-auto p-4">
        <ThreadsSideBySide workspaceId={workspaceId} projectSlug={slug} threadIds={compared} threads={threadsById} onChange={setCompared} onClose={() => setCompared(null)} onOpen={(id) => openThread(id)} />
      </div>
    )
  } else if (state && paneThread) {
    panelContent = (
      <ThreadPane
        key={paneThread.id}
        workspaceId={workspaceId}
        projectSlug={slug}
        thread={paneThread}
        threads={state.threads}
        // A thread without its own profile runs on the project's threads one, else its New sessions one
        threadsConnection={projectThreadSettings(project.config).threads.connection ?? project.config.sessionDefaults?.llmConnection}
        runInsights={pane?.runInsights}
        changes={pane?.changes}
        pausedAt={state.pausedAt}
        runningElsewhere={state.runningElsewhere}
        onClose={closePanel}
        onBackToList={backToList}
        expanded={fill}
        onToggleExpand={narrow ? undefined : toggleThreadExpand}
        onStop={(threadId) => stopThread(workspaceId, slug, threadId, t)}
      />
    )
  } else if (panel === 'threads' && state) {
    panelContent = (
      <ProjectThreadsPanel
        workspaceId={workspaceId}
        projectSlug={slug}
        projectName={name}
        state={state}
        chats={chats}
        onOpenThread={(id) => openThread(id)}
        onOpenChat={(id) => navigate(routes.view.allSessions(id))}
        onNewChat={archived ? undefined : () => { void newChat() }}
        expanded={expanded}
        onToggleExpand={narrow ? undefined : () => setExpanded(on => !on)}
        onClose={closePanel}
      />
    )
  } else if (panel === 'artifact' && artifactTarget) {
    // ART-25: the artifact a card opened, as a chat's side panel shows it
    panelContent = (
      <div className="flex h-full min-h-0 flex-col" data-testid="artifact-side-panel" data-artifact-id={artifactTarget.id}>
        <ArtifactView
          key={`${artifactTarget.id}@${artifactTarget.version ?? 'latest'}`}
          artifactId={artifactTarget.id}
          version={artifactTarget.version}
          surface="panel"
          onClose={closePanel}
        />
      </div>
    )
  } else if (panel === 'artifacts') {
    panelContent = frame(t('projectArtifacts.title'), 'artifacts-panel', (
      <ProjectArtifactsGrid
        workspaceId={workspaceId}
        project={project.config.id}
        threads={state?.threads ?? []}
        reloadKey={(state?.threads ?? []).map(th => th.lastReport?.at ?? '').join('|')}
      />
    ))
  } else if (panel === 'library') {
    panelContent = frame(t('projectWorkspace.library'), 'library-panel', (
      <>
        <ProjectArtifactLinks workspaceId={workspaceId} project={project.config.id} />
        <ProjectLibrarySection workspaceId={workspaceId} projectSlug={slug} threadsEnabled reloadKey={(state?.threads ?? []).map(th => th.lastReport?.at ?? '').join('|')} />
        <ProjectLinksSection workspaceId={workspaceId} project={project} />
      </>
    ))
  } else if (panel === 'schedules') {
    panelContent = frame(t('projectSchedules.tab'), 'schedules-panel', (
      <ProjectSchedulesSection
        workspaceId={workspaceId}
        projectId={project.config.id}
        projectName={name}
        projectSlug={slug}
        threadsEnabled={!!project.config.workingDirectory?.trim()}
        inPanel
      />
    ))
  } else if (panel === 'side') {
    panelContent = <ProjectSidePane side={side} onClose={closePanel} />
  }

  // "This week" and "Planned" stand beside the goal where there is room, as a panel of the project would
  const goalBeside = goalOpen && !panelOpen && !projectBrowserOpen && !narrow && !!measuredGoal.view?.file
  const goalProps = {
    workspaceId, projectSlug: slug, projectId: project.config.id, state: measuredGoal, chat: state?.chat ?? [], projectName: name, channels: state?.channels ?? [], threads: threadsById,
    onOpenThread: openThread, onOpenChat: openChat,
  }
  const goalSide = measuredGoal.view?.file ? <GoalSide {...goalProps} view={{ ...measuredGoal.view, file: measuredGoal.view.file }} isTitled={!goalBeside} /> : null

  const headerTitle = (
    <div className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        // On a phone the name needs its room; Settings in the name's menu opens the same page
        className="grid size-7 shrink-0 place-items-center rounded-md bg-fill-hover transition-colors duration-micro hover:bg-fill-pressed in-data-compact:pointer-coarse:hidden"
        aria-label={t('projectWorkspace.customizeIcon')}
        title={t('projectWorkspace.customizeIcon')}
        onClick={() => openSettings('general')}
        data-testid="project-header-icon"
      >
        <ProjectIcon icon={project.config.icon} color={project.config.color} className="size-4" />
      </button>
      <DropdownMenu>
        {/* The page's heading is the project's name, as every panel's title is (its name opens the menu) */}
        <h1 className="flex min-w-0" aria-label={name}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-label font-medium text-foreground transition-colors duration-micro hover:bg-fill-hover data-[state=open]:bg-fill-hover"
              aria-label={t('projectWorkspace.projectMenu', { name })}
              data-testid="project-name-menu"
            >
              <span className="min-w-0 truncate" title={name}>{name}</span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
        </h1>
        <StyledDropdownMenuContent align="start" minWidth="min-w-48">
          {!archived && mayChange && (
            <StyledDropdownMenuItem onClick={() => void setPinned(!pinned)} data-testid="project-menu-pin">
              {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
              <span className="flex-1">{pinned ? t('historyMenu.unpin') : t('historyMenu.pin')}</span>
            </StyledDropdownMenuItem>
          )}
          {mayChange && (
            <StyledDropdownMenuItem onClick={() => setRenaming(name)} data-testid="project-menu-rename">
              <Pencil className="h-3.5 w-3.5" />
              <span className="flex-1">{t('common.rename')}</span>
            </StyledDropdownMenuItem>
          )}
          <StyledDropdownMenuItem onClick={() => openSettings()} data-testid="project-menu-settings">
            <Settings className="h-3.5 w-3.5" />
            <span className="flex-1">{t('projectInfo.tabSettings')}</span>
          </StyledDropdownMenuItem>
          {(projectActions.mayArchive || projectActions.mayDelete) && <StyledDropdownMenuSeparator />}
          {!projectActions.mayArchive ? null : archived ? (
            <StyledDropdownMenuItem onClick={() => void projectActions.unarchive(project)} data-testid="project-menu-unarchive">
              <ArchiveRestore className="h-3.5 w-3.5" />
              <span className="flex-1">{t('projectArchive.unarchive')}</span>
            </StyledDropdownMenuItem>
          ) : (
            <StyledDropdownMenuItem onClick={() => void projectActions.archive(project)} data-testid="project-menu-archive">
              <Archive className="h-3.5 w-3.5" />
              <span className="flex-1">{t('projectArchive.archive')}</span>
            </StyledDropdownMenuItem>
          )}
          {projectActions.mayDelete && canDeleteProject(project) && (
            <StyledDropdownMenuItem variant="destructive" onClick={() => projectActions.requestDelete(project)} data-testid="project-menu-delete">
              <Trash2 className="h-3.5 w-3.5" />
              <span className="flex-1">{t('projectsList.delete')}</span>
            </StyledDropdownMenuItem>
          )}
        </StyledDropdownMenuContent>
      </DropdownMenu>
      {goalOpen ? <span className="shrink-0 text-label text-secondary" data-testid="project-header-page">{t('projectGoal.page')}</span> : <ProjectGoalLine goal={goal} />}
      {archived && <Info_Badge>{t('projectArchive.archivedBadge')}</Info_Badge>}
    </div>
  )

  const headerActions = (
    <div className="flex items-center gap-0.5" data-testid="project-header-actions">
      {hasGoalPage && (
        <IconButton
          ref={goalButton}
          tooltipSide="bottom"
          size="md"
          aria-label={t('projectGoal.page')}
          tooltip
          aria-pressed={goalOpen}
          icon={<Target className="size-4" />}
          onClick={() => {
            showGoal(!goalOpen)
            // On a small screen the panel stands over it
            if (!goalOpen && panelOpen && fill) closePanel()
          }}
          data-testid="project-goal-button"
        />
      )}
      <span className="relative">
        <IconButton
          tooltipSide="bottom"
          size="md"
          aria-label={waiting > 0 ? t('projectWorkspace.threadsWaiting', { count: waiting }) : t('threads.tab.threads')}
          tooltip={t('threads.tab.threads')}
          aria-pressed={panel === 'threads' && !paneThread && !compared}
          icon={<ListTodo className="size-4" />}
          onClick={() => showPanel('threads')}
          data-testid="project-threads-button"
        />
        {waiting > 0 && (
          <span className="pointer-events-none absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-info px-1 text-[0.625rem] font-semibold text-background tabular-nums" aria-hidden="true">
            {waiting}
          </span>
        )}
      </span>
      <IconButton
        tooltipSide="bottom"
        size="md"
        aria-label={t('projectArtifacts.title')}
        tooltip
        aria-pressed={panel === 'artifacts' && !paneThread && !compared}
        icon={<Layers className="size-4" />}
        onClick={() => showPanel('artifacts')}
        data-testid="project-artifacts-button"
      />
      <IconButton
        tooltipSide="bottom"
        size="md"
        aria-label={t('projectWorkspace.library')}
        tooltip
        aria-pressed={panel === 'library' && !paneThread && !compared}
        icon={<Library className="size-4" />}
        onClick={() => showPanel('library')}
        data-testid="project-library-button"
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton tooltipSide="bottom" size="md" aria-label={t('projectWorkspace.moreOptions')} tooltip icon={<MoreHorizontal className="size-4" />} data-testid="project-more-menu" />
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="end" minWidth="min-w-48">
          <StyledDropdownMenuItem onClick={() => showPanel('schedules', false)} data-testid="project-menu-schedules">
            <CalendarClock className="h-3.5 w-3.5" />
            <span className="flex-1">{t('projectSchedules.tab')}</span>
          </StyledDropdownMenuItem>
          {state && !archived && mayPause && (
            <StyledDropdownMenuItem
              disabled={!!state.runningElsewhere}
              onClick={() => void setProjectPaused(workspaceId, slug, !state.pausedAt, t)}
              data-testid={state.pausedAt ? 'project-menu-resume' : 'project-menu-pause'}
            >
              {state.pausedAt ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              <span className="flex-1">{t(state.pausedAt ? 'threads.pane.resumeProject' : 'threads.pane.pauseProject')}</span>
            </StyledDropdownMenuItem>
          )}
          <StyledDropdownMenuItem onClick={() => openSettings()} data-testid="project-more-settings">
            <Settings className="h-3.5 w-3.5" />
            <span className="flex-1">{t('projectInfo.tabSettings')}</span>
          </StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  return (
    <ArtifactPanelContext.Provider value={artifactOpener}>
    <MarkdownLinkScope directory={state?.folder || project.config.workingDirectory || project.folderPath} onUrlClick={openProjectUrl}>
    <ThreadMachinesContext.Provider value={threadMachines}>
    <ThreadAppsProvider workspaceId={workspaceId} projectSlug={slug} available={state?.appsAvailable === true} openUrl={openThreadUrl}>
    <WorkedOutPlace dockId={browserDockId} onOpen={closePanel}>
    <div className="@container/chatpage flex h-full min-h-0 flex-col" data-testid="project-workspace" data-project-slug={slug}>
      {/* A hairline under the title row, as the session view's when content scrolls under it. */}
      {/* On a phone an open thread has the page to itself: its own header leads back here */}
      <PanelHeader titleRow={headerTitle} actions={headerActions} className={cn('border-b border-subtle', isCompactMode && paneThread && !compared && 'hidden')} />
      <div ref={rowRef} className={cn('flex min-h-0 flex-1', projectBrowserOpen && '@max-[719px]/chatpage:flex-col')}>
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', ((panelOpen && fill) || (projectBrowserOpen && browserExpanded)) && 'hidden')}>
          {archived && (
            <div className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto w-full shrink-0 px-6 pt-4')}>
              <Info_Alert icon={<Archive />} data-testid="project-archived-banner">
                <Info_Alert.Title>{t('projectArchive.bannerTitle')}</Info_Alert.Title>
                <Info_Alert.Description>{t('projectArchive.bannerBody')}</Info_Alert.Description>
                {projectActions.mayArchive && (
                  <Button size="sm" variant="secondary" className="mt-2" onClick={() => void projectActions.unarchive(project)}>
                    <ArchiveRestore className="size-3.5" />
                    {t('projectArchive.unarchive')}
                  </Button>
                )}
              </Info_Alert>
            </div>
          )}
          {/* Run / Run setup (PRJ-07): only when the project has a run or setup command */}
          {!archived && (
            <div className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto w-full shrink-0 px-6 pt-3 empty:hidden')}>
              <ProjectRunBar workspaceId={workspaceId} project={project} />
            </div>
          )}
          {error ? (
            <div className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto w-full px-6 py-6')}><LoadError error={error} /></div>
          ) : !state ? (
            <div className="flex flex-1 items-center justify-center text-tertiary" role="status">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            </div>
          ) : (
            <ProjectChatColumn
              workspaceId={workspaceId}
              projectSlug={slug}
              projectName={name}
              goal={project.config.goal}
              project={project}
              state={state}
              reload={() => { void reload() }}
              instead={goalOpen ? <GoalPage {...goalProps} side={goalBeside ? null : goalSide} /> : undefined}
              showEntry={showEntry}
              onOpenGoal={hasGoalPage ? () => showGoal(true) : undefined}
              onSent={() => showGoal(false)}
              onOpenThread={openThread}
              onSideQuestion={(question) => {
                showPanel('side', false)
                if (question) void side.ask(question)
              }}
              onCommand={runCommand}
              onCompare={(ids) => { setPane(undefined); setCompared(ids) }}
            />
          )}
        </div>
        {goalBeside && state && (
          <aside className="flex w-[clamp(300px,28%,400px)] shrink-0 flex-col border-l border-separator bg-background" aria-label={t('projectGoal.week.title')} data-testid="goal-side">
            <header className="flex h-12 shrink-0 items-center border-b border-separator px-4">
              <h2 className="truncate text-label font-medium text-foreground">{t('projectGoal.week.title')}</h2>
            </header>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">{goalSide}</div>
          </aside>
        )}
        {projectBrowserOpen && (
          <LiveDock key={browserDockId} dockId={browserDockId} sessionId={state?.coordinatorSessionId} onClose={closeBrowser} followPlace />
        )}
        {panelOpen && panelContent && (
          <aside
            ref={panelRef}
            className={cn(
              'relative isolate flex min-h-0 flex-col border-l border-separator bg-background',
              fill ? 'min-w-0 flex-1' : panelStyle ? 'shrink-0' : 'w-[clamp(360px,46%,760px)] shrink-0',
            )}
            // A dragged width, never leaving the chat less than its least (a smaller window).
            style={panelStyle}
            data-testid="project-panel"
            data-thread-browser={threadBrowserOpen ? (fill ? 'fills' : browserBeside ? 'beside' : 'above') : undefined}
          >
            {!fill && (browserBeside ? (
              <ProjectPanelSash panelRef={panelRef} onResize={browserWidth.setWidth} onResized={browserWidth.keep} onReset={() => browserWidth.keep(null)} />
            ) : (
              <ProjectPanelSash panelRef={panelRef} onResize={setPanelWidth} onResized={keepPanelWidth} onReset={() => keepPanelWidth(null)} />
            ))}
            <MarkdownLinkScope directory={threadDirectory} {...(paneThread?.machine && !compared && { onUrlClick: (url: string, external?: boolean) => openThreadUrl(paneThread.id, url, external) })}>
              {panelContent}
            </MarkdownLinkScope>
          </aside>
        )}
      </div>
      {projectActions.deleteDialog}
      <ProjectSettingsDialog
        open={settings?.projectSlug === slug}
        section={settings?.section ?? 'general'}
        onSectionChange={(section) => setSettings({ projectSlug: slug, section })}
        onOpenChange={(open) => { if (!open) setSettings(null) }}
        workspaceId={workspaceId}
        project={project}
        threadsEnabled
        pausedAt={state?.pausedAt}
        projectActions={projectActions}
      />
      <RenameDialog
        open={renaming !== null}
        onOpenChange={(open) => { if (!open) setRenaming(null) }}
        title={t('projectWorkspace.renameTitle')}
        value={renaming ?? ''}
        onValueChange={setRenaming}
        onSubmit={() => { void rename() }}
        placeholder={t('projectsList.createDialogNamePlaceholder')}
      />
    </div>
    </WorkedOutPlace>
    </ThreadAppsProvider>
    </ThreadMachinesContext.Provider>
    </MarkdownLinkScope>
    </ArtifactPanelContext.Provider>
  )
}
