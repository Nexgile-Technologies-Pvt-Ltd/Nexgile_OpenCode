import { useArtifactWatchNotices } from '@/components/artifacts/ArtifactComments'
import * as React from "react"
import { useTranslation } from "react-i18next"
import { useRef, useState, useEffect, useCallback, useMemo } from "react"
import { useAtom, useAtomValue, useStore } from "jotai"
import { motion, AnimatePresence } from "motion/react"
import {
  Archive,
  Settings,
  ChevronRight,
  ChevronDown,
  MessagesSquare,
  MoreHorizontal,
  RotateCw,
  Flag,
  ListFilter,
  Tag,
  Check,
  X,
  Search,
  Plus,
  Trash2,
  DatabaseZap,
  Zap,
  Inbox,
  Globe,
  FolderOpen,
  Cake,
  Calendar,
  Layers,
  ListTodo,
  Clock,
  Radio,
  Bot,
  Info,
  MailOpen,
  FolderKanban,
  Briefcase,
  Store,
  Telescope,
} from "lucide-react"
// SessionStatusIcons no longer used - icons come from dynamic sessionStatuses
import { SourceAvatar } from "@/components/ui/source-avatar"
import { TopBar } from "./TopBar"
import {
  TitleBarNav,
  TitleBarActions,
  TitleBarFloatingToggle,
  TITLE_BAR_FLOATING_TOGGLE_INSET,
  TITLE_BAR_CAPTION_INSET,
  TITLE_BAR_STOPLIGHT_INSET,
  TITLE_BAR_STOPLIGHT_HEADER_INSET,
  TITLE_BAR_RIGHT_SIDEBAR_MIN_WIDTH,
  titleBarFloatingToggleWidth,
} from "./TitleBar"
import { computeShellLayout } from "./shell-layout"
import { sidebarPositionAtom, editorPositionAtom, toggleSidebarPositionAtom, toggleEditorPositionAtom } from "@/atoms/layout"
import { SquarePenRounded } from "../icons/SquarePenRounded"
import { McpIcon } from "../icons/McpIcon"
import { cn } from "@/lib/utils"
import { controlHasFocus, shiftTabCyclesPermissionMode } from "@/lib/tab-focus"
import { confirmDelete } from "@/lib/confirm-delete"
import { isMac } from "@/lib/platform"
import { isMarkdownReviewPath } from "@/lib/markdown-review"
import { Button } from "@/components/ui/button"
import { HeaderIconButton } from "@/components/ui/HeaderIconButton"
import { resolveInheritedFilterParams, withoutTaskLabels, type FilterMode } from "./inherited-filter-params"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipTrigger, TooltipContent, DocumentFormattedMarkdownOverlay } from "@nexgile/ui"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuSub,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubTrigger,
  StyledDropdownMenuSubContent,
} from "@/components/ui/styled-dropdown"
import {
  ContextMenu,
  ContextMenuTrigger,
  StyledContextMenuContent,
} from "@/components/ui/styled-context-menu"
import { ContextMenuProvider } from "@/components/ui/menu-context"
import { SidebarMenu } from "./SidebarMenu"
import { ScrollArea } from "@/components/ui/scroll-area"
import { FadingText } from "@/components/ui/fading-text"
import { SessionList, type ChatGroupingMode } from "./SessionList"
import { MainContentPanel } from "./MainContentPanel"
import { BoardListToggle } from "./kanban/BoardListToggle"
import { PanelStackContainer } from "./PanelStackContainer"
import { WorkbenchPane, getWorkbenchPaneWidth } from "@/components/workbench/WorkbenchPane"
import { MIN_WORKBENCH_WIDTH, WORKBENCH_TITLE_ROW_MIN_WIDTH } from "@/components/workbench/workbench-state"
import { useSidebarRoom } from "./sidebar-room"
import { PANEL_HEADER_CORNER_GAP } from "./PanelHeaderRow"
import { workbenchOpenAtom, workbenchStateAtom, toggleWorkbench, openFileInWorkbench, showInsteadOfWorkbench } from "@/atoms/workbench"
import { McpInstallHost } from "@/components/mcp/McpInstallHost"
import { ToComputerHost } from "@/components/chat-to-computer/ToComputerHost"
import { LocalFoldersHost } from "@/components/local-folders/LocalFoldersHost"
import { SendCopyDialogHost, SharedArtifactOpeningHost } from "@/components/artifacts/ArtifactShare"
import { ProjectMcpReviewHost } from "@/components/mcp/ProjectMcpReviewHost"
import { SkillMcpReviewHost } from "@/components/mcp/SkillMcpServers"
import { CompactSessionListFilter } from "./CompactSessionListFilter"
import type { ChatDisplayHandle } from "./ChatDisplay"
import type { SidebarItem as SidebarNavItem } from "./LeftSidebar"
import { SidebarPane, type SidebarNavRow } from "./SidebarPane"
import { useOpenSessionInWorkstream } from "@/components/projects/threads/useOpenSessionInWorkstream"
import { SidebarHistory, buildHistory, historyBuildOptions, DEFAULT_HISTORY_VIEW, HISTORY_PINNED_GROUP, historySessionItemId, historyProjectItemId, type HistorySessionActions, type HistoryViewOptions } from "./SidebarHistory"
import { PlaceItems, SidebarCustomizeMenu, SidebarMoreMenu } from "./SidebarNavMenus"
import { customizePlaces, morePlaces } from "../app-menu/sidebar-places"
import type { MenuPlace } from "../app-menu/types"
import { DetailEmptyState } from "./DetailEmptyState"
import { peekAppHost, useDatabasesOffered, useFeatureOn, useHostCapabilities, useHostPaneIsBeside, useRoleAllows, withoutWorkspaceText } from "@/host"
import { WorkspaceSwitcher } from "./WorkspaceSwitcher"
import { SearchPalette } from "./SearchPalette"
import { useSessionActions } from "@/hooks/useSessionActions"
import { CommandPalette } from "./CommandPalette"
import { SessionFoldersDialogHost } from "@/components/session-folders/SessionFoldersDialogHost"
import { sessionFoldersDialogAtom } from "@/atoms/session-folders"
import { RenameDialog } from "@/components/ui/rename-dialog"
import { TypedTextTrans } from "@/components/ui/typed-text-trans"
import { SettingsModal } from "@/components/settings/SettingsModal"
import { browserDockSessionsAtom, toggleBrowserDockAtom } from "@/atoms/browser-dock"
import { sourceControlDockSessionsAtom, toggleSourceControlDockAtom } from "@/atoms/source-control-dock"
import { terminalDockSessionsAtom, toggleTerminalDockAtom } from "@/atoms/terminal-dock"
import { noteTerminalSwitchedOff } from "@/components/terminal/terminal-switch"
import { statusBarVisibleAtom } from "@/atoms/status-bar"
import { StatusBar, STATUS_BAR_HEIGHT } from "./StatusBar"
import { SessionFilterMenu } from "./SessionFilterMenu"
import { ShellResizeHandle } from "./ShellResizeHandle"
import { useSession } from "@/hooks/useSession"
import { useWaitingFor } from "@/hooks/useWaitingFor"
import { useTerminalListSync } from "@/hooks/useTerminalListSync"
import { useChannelAvailable } from "@/hooks/useChannelAvailable"
import { useBrowserPaneSync } from "@/hooks/useBrowserPaneSync"
import { useDatabasePanelOpening } from "@/hooks/useDatabasePanelOpening"
import { useWorkspaceScreenSync } from "@/hooks/useWorkspaceScreenSync"
import { ensureSessionMessagesLoadedAtom } from "@/atoms/sessions"
import { AppShellProvider, WORKSPACE_SETTINGS_CHANGED_EVENT, type AppShellContextType } from "@/context/AppShellContext"
import { EscapeInterruptProvider, useEscapeInterrupt } from "@/context/EscapeInterruptContext"
import { useTheme } from "@/context/ThemeContext"
import { getResizeGradientStyle } from "@/hooks/useResizeGradient"
import { useAction, useActionLabel } from "@/actions"
import { holdFingerRoom } from "@nexgile/ui/finger-room"
import { useFocusZone } from "@/hooks/keyboard"
import { useFocusContext } from "@/context/FocusContext"
import { getSessionTitle, isListedChat } from "@/utils/session"
import { useSetAtom } from "jotai"
import { artifactsAtom } from "@/atoms/artifacts"
import { latestArtifact, useOpenArtifactBeside } from "@/components/artifacts/artifact-navigation"
import type { Session, Workspace, FileAttachment, PermissionRequest, LoadedSource, LoadedSkill, PermissionMode, SourceFilter, AutomationFilter } from "../../../shared/types"
import { activeSessionIdAtom, sessionMetaMapAtom, sendToWorkspaceAtom, type SessionMeta } from "@/atoms/sessions"
import { sourcesAtom } from "@/atoms/sources"
import { workflowsEnabledAtom } from "@/atoms/workflows"
import { DEFAULT_PERMISSION_MODES, permissionModeCycle } from "@nexgile/shared/agent/modes"
import { RtkUpdatePrompt } from "@/components/RtkUpdateDialog"
import { CrashReportingConsentPrompt } from "@/components/CrashReportingConsent"
import { skillsAtom } from "@/atoms/skills"
import { panelStackAtom, panelCountAtom, focusedPanelIdAtom, focusedSessionIdAtom, focusNextPanelAtom, focusPrevPanelAtom, movePanelAtom, parseSessionIdFromRoute } from "@/atoms/panel-stack"
import { type SessionStatusId, type SessionStatus, statusConfigsToSessionStatuses } from "@/config/session-status-config"
import { useAvailablePermissionModes } from "@/hooks/useAvailablePermissionModes"
import { useStatuses } from "@/hooks/useStatuses"
import { useLabels } from "@/hooks/useLabels"
import { useViews } from "@/hooks/useViews"
import { useContainerWidth } from "@/hooks/useContainerWidth"
import { LabelIcon, LabelValueTypeIcon } from "@/components/ui/label-icon"
import { filterSessionStatuses as filterLabelMenuStates } from "@/components/ui/label-menu"
import { createLabelMenuItems, filterItems as filterLabelMenuItems, type LabelMenuItem } from "@/components/ui/label-menu-utils"
import { buildLabelTree, getDescendantIds, getLabelDisplayName, flattenLabels, extractLabelId, findLabelById, sortLabelsForDisplay, matchesLabelFilter } from "@nexgile/shared/labels"
import type { LabelConfig, LabelTreeNode } from "@nexgile/shared/labels"
import { resolveEntityColor } from "@nexgile/shared/colors"
import { NEXGILE_SPECS_SOURCE_SLUG } from "@nexgile/shared/cloud/config"
import { hostNow } from "@nexgile/ui/host-clock"
import * as storage from "@/lib/local-storage"
import { toast } from "sonner"
import { navigate, navigateFromHere, routes, type Route } from "@/lib/navigate"
import { OPEN_WHATS_NEW_EVENT } from "./update-status/task-update-status"
import {
  useNavigation,
  useNavigationState,
  isSessionsNavigation,
  isSourcesNavigation,
  isSettingsNavigation,
  isSkillsNavigation,
  isSpecsNavigation,
  isSteeringNavigation,
  isAutomationsNavigation,
  isProjectsNavigation,
  isPagesNavigation,
  isArtifactsNavigation,
  isHooksNavigation,
  isWorkflowsNavigation,
  isWorkItemsNavigation,
  isAllWorkNavigation,
  type NavigationState,
} from "@/contexts/NavigationContext"
import { settingsRedirect } from "@/contexts/navigation-history"
import type { SettingsSubpage } from "../../../shared/types"
import { SourcesListPanel } from "./SourcesListPanel"
import { SkillsListPanel } from "./SkillsListPanel"
import { SpecsListPanel } from "./SpecsListPanel"
import { NewSpecDialog } from "../specs/NewSpecDialog"
import { useSpecActions } from "../specs/useSpecActions"
import { useSpecs, useSpecsList } from "@/hooks/useSpecs"
import { useSpecsFolder } from "@/hooks/useSpecsFolder"
import { folderName } from "@/lib/specs-folder"
import { resolveToolkitFolder } from "@/lib/toolkit-folder"
import { useLastFolder } from "@/hooks/useLastFolder"
import { getRecentWorkingDirs, normalizeRecentWorkingDirs } from "./input/working-directory-history"
import { SteeringListPanel, NewSteeringFileButton, GenerateSteeringDocsButton } from "./SteeringListPanel"
import { AutomationsListPanel } from "../automations/AutomationsListPanel"
import { ProjectsListPanel } from "./ProjectsListPanel"
import { HooksListPanel } from "./HooksListPanel"
import { NewHookButton } from "../hooks-panel/NewHookButton"
import { HookReviewDialog } from "../hooks-panel/HookReviewDialog"
import { APP_EVENTS, AGENT_EVENTS, type AutomationFilterKind, AUTOMATION_TYPE_TO_FILTER_KIND } from "../automations/types"
import { useAutomations } from "@/hooks/useAutomations"
import { useKeptRead } from '@/hooks/useKeptRead'
import { useProjects } from "@/hooks/useProjects"
import { useThreadsEnabled } from "@/hooks/useThreadsSettings"
import { continueChatAsProjectRequestAtom, feedbackDialogRequestAtom, moveChatToThreadRequestAtom, projectForThreadsCommand, projectPageTabRequestAtom, projectRenameRequestAtom, projectSettingsOpenAtom, type ProjectPageTab } from "@/atoms/project-page"
import { useArtifacts } from '@/hooks/useArtifacts'
import { usePages } from "@/hooks/usePages"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { PanelHeader } from "./PanelHeader"
import { FabNewChat } from "./FabNewChat"
import { SendToWorkspaceDialog } from "./SendToWorkspaceDialog"
import { useWatchChatsToCloud } from "@/hooks/useChatsToCloud"
import { useAllWork, useWatchAllWork } from "@/hooks/useAllWork"
import { useOverviews } from "@/hooks/useOverviews"
import { CreateProjectDialog } from "../projects/CreateProjectDialog"
import { MoveToThreadDialog } from "../projects/threads/MoveToThreadDialog"
import { ChatToProjectDialog, type ChatToProjectRequest } from "../projects/threads/ChatToProjectDialog"
import { setProjectPaused } from "../projects/threads/ThreadLimitLines"
import { useProjectActions } from "../projects/ProjectActions"
import { newProjectRequestAtom } from "@/atoms/project-drafts"
import { FeedbackDialog } from "../feedback/FeedbackDialog"
import { EditPopover, getEditConfig, type EditContextKey } from "@/components/ui/EditPopover"
import SettingsNavigator from "@/pages/settings/SettingsNavigator"
import {
  PANEL_GAP,
  PANEL_MIN_WIDTH,
  PANEL_EDGE_INSET,
  PANEL_SASH_HALF_HIT_WIDTH,
  PANEL_SASH_HIT_WIDTH,
  PANEL_SASH_LINE_WIDTH,
  PANEL_STACK_VERTICAL_OVERFLOW,
  RADIUS_EDGE,
  RADIUS_INNER,
} from "./panel-constants"
import { hasOpenOverlay } from "@/lib/overlay-detection"
import { clearSourceIconCaches } from "@/lib/icon-cache"
import { moveSessionsToProject, undoProjectMove, type ProjectCommandSender } from "@/lib/project-move"
import { dispatchFocusInputEvent } from "./input/focus-input-events"

/**
 * AppShellProps - Minimal props interface for AppShell component
 *
 * Data and callbacks come via contextValue (AppShellContextType).
 * Only UI-specific state is passed as separate props.
 *
 * Adding new features:
 * 1. Add to AppShellContextType in context/AppShellContext.tsx
 * 2. Update App.tsx to include in contextValue
 * 3. Use via useAppShellContext() hook in child components
 */
interface AppShellProps {
  /** All data and callbacks - passed directly to AppShellProvider */
  contextValue: AppShellContextType
  /** UI-specific props */
  defaultLayout?: number[]
  defaultCollapsed?: boolean
  menuNewChatTrigger?: number
  /** Focused mode - hides sidebars, shows only the chat content */
  isFocusedMode?: boolean
}


/**
 * AppShell - Main 3-panel layout container
 *
 * Layout: [LeftSidebar 20%] | [NavigatorPanel 32%] | [MainContentPanel 48%]
 *
 * Session Filters:
 * - 'allSessions': Shows all sessions
 * - 'flagged': Shows flagged sessions
 * - 'state': Shows sessions with a specific todo state
 */
export function AppShell(props: AppShellProps) {
  // Wrap with EscapeInterruptProvider so AppShellContent can use useEscapeInterrupt
  return (
    <EscapeInterruptProvider>
      <AppShellContent {...props} />
    </EscapeInterruptProvider>
  )
}

/**
 * AppShellContent - Inner component that contains all the AppShell logic
 * Separated to allow useEscapeInterrupt hook to work (must be inside provider)
 */
function AppShellContent({
  contextValue,
  defaultLayout = [20, 32, 48],
  defaultCollapsed = false,
  menuNewChatTrigger,
  isFocusedMode = false,
}: AppShellProps) {
  // Destructure commonly used values from context
  // Note: sessions is NOT destructured here - we use sessionMetaMapAtom instead
  // to prevent closures from retaining the full messages array
  const {
    workspaces,
    activeWorkspaceId,
    sessionOptions,
    onSelectWorkspace,
    onRefreshWorkspaces,
    onDeleteSession,
    onFlagSession,
    onUnflagSession,
    onArchiveSession,
    onUnarchiveSession,
    onMarkSessionRead,
    onMarkSessionUnread,
    onMarkAllSessionsRead,
    onSessionStatusChange,
    onRenameSession,
    onOpenSettings,
    onOpenKeyboardShortcuts,
    onOpenStoredUserPreferences,
    onReset,
    onSendMessage,
    openNewChat,
  } = contextValue

  const { t } = useTranslation()
  // Adding a source changes every member's sessions: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayAddSource = useRoleAllows('sources:create')
  const mayAddProject = useRoleAllows('projects:create')
  const mayArchiveProjects = useRoleAllows('projects:archive')
  const mayDeleteProjects = useRoleAllows('projects:delete')
  const mayCreateSpecs = useRoleAllows('specs:create')
  const mayTestAutomations = useRoleAllows('automations:test')
  const mayChangeAutomations = useRoleAllows('automations:setEnabled')
  const mayReplayAutomations = useRoleAllows('automations:replay')

  // Get hotkey labels from centralized action registry
  const newChatHotkey = useActionLabel('app.newChat').hotkey

  const [sidebarWidthSetting, setSidebarWidth] = React.useState(() => {
    // The sidebar holds the session history: 288px by default (resizable 180–400)
    return storage.get(storage.KEYS.sidebarWidth, 288)
  })
  // Movable shell (View → Move Sidebar Right / Move Editor Left): persisted layout preferences
  const sidebarPosition = useAtomValue(sidebarPositionAtom)
  const editorPosition = useAtomValue(editorPositionAtom)
  const toggleSidebarPosition = useSetAtom(toggleSidebarPositionAtom)
  const toggleEditorPosition = useSetAtom(toggleEditorPositionAtom)
  const sidebarOnRight = sidebarPosition === "right"
  // On the right the sidebar's first row also holds the window actions: it never gets narrower than that row
  const minSidebarWidth = sidebarOnRight ? Math.max(180, TITLE_BAR_RIGHT_SIDEBAR_MIN_WIDTH) : 180
  // (on Windows that row, with the caption buttons, can need more than the usual 400px: the sidebar
  // then still widens by 120px, or its minimum would be its maximum and it could not be resized)
  const maxSidebarWidth = Math.max(400, minSidebarWidth + 120)
  const sidebarWidth = Math.min(Math.max(sidebarWidthSetting, minSidebarWidth), maxSidebarWidth)
  // Auto-compact mode: shell width below mobile threshold hides sidebar/navigator
  // and switches to single-panel mode. Works in both webui (narrow viewport) and
  // desktop (narrow window or small screen).
  const shellRef = useRef<HTMLDivElement>(null)
  const shellWidth = useContainerWidth(shellRef, '[data-file-preview]')
  const MOBILE_THRESHOLD = 768
  const isAutoCompact = shellWidth > 0 && shellWidth < MOBILE_THRESHOLD
  const workbenchOpen = useAtomValue(workbenchOpenAtom)
  // SHW-6: with the host's editor beside the app, the sidebar becomes its rail before the chat gets narrower than it can be
  const isBesideHostPane = useHostPaneIsBeside()
  const { isVisible: isSidebarVisible, kept: keptSidebarVisible, setVisible: setIsSidebarVisible } = useSidebarRoom(
    () => storage.get(storage.KEYS.sidebarVisible, !defaultCollapsed),
    { isBeside: isBesideHostPane, isTight: shellWidth > 0 && shellWidth < sidebarWidth + PANEL_MIN_WIDTH + (workbenchOpen ? MIN_WORKBENCH_WIDTH : 0) + 3 * PANEL_GAP },
  )
  const displayedSidebarWidth = isSidebarVisible ? sidebarWidth : Math.max(56, TITLE_BAR_STOPLIGHT_INSET)
  // Desktop title bar: width of the top-right window actions (+ Windows caption buttons) that the
  // header of the panel at the window's right edge insets past (TitleBarActions reports it)
  const [titleBarRightInset, setTitleBarRightInset] = React.useState(0)
  // Desktop: Settings open as a modal over the current view (the page showing; null = closed)
  const [settingsModalPage, setSettingsModalPage] = useState<SettingsSubpage | null>(null)
  // Sidebar history: grouping / sorting / unread filter (per workspace)
  const [historyView, setHistoryViewState] = useState<HistoryViewOptions>(() =>
    storage.get(storage.KEYS.historyView, DEFAULT_HISTORY_VIEW, activeWorkspaceId ?? undefined))
  // "View all": the full session list (filters, search) beside the content in the history view
  const [allSessionsListOpen, setAllSessionsListOpen] = useState(false)
  // Create Project dialog (sidebar, Projects page "New project")
  const [createProjectDialogOpen, setCreateProjectDialogOpen] = useState(false)
  const [resumeProjectDraft, setResumeProjectDraft] = useState(false)
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false)
  // `/feedback` in a project's chat asks for Send feedback (each ask counts up)
  const feedbackRequest = useAtomValue(feedbackDialogRequestAtom)
  useEffect(() => {
    if (feedbackRequest > 0) setFeedbackDialogOpen(true)
  }, [feedbackRequest])
  // Search palette (sidebar "Search", ⌘K / Ctrl+K)
  const [searchPaletteOpen, setSearchPaletteOpen] = React.useState(false)
  // Rename dialog for a sidebar history row
  const [historyRename, setHistoryRename] = React.useState<{ sessionId: string; name: string } | null>(null)
  // Session list width in pixels (min 240, max 480)
  const [sessionListWidth, setSessionListWidth] = React.useState(() => {
    return storage.get(storage.KEYS.sessionListWidth, 304)
  })

  // Hides both sidebar and navigator (CMD+. toggle)
  // Seed from either focused window param or persisted preference, then keep it toggleable.
  const [isSidebarAndNavigatorHidden, setIsSidebarAndNavigatorHidden] = React.useState(() => {
    return isFocusedMode || storage.get(storage.KEYS.focusModeEnabled, false)
  })

  const effectiveSidebarAndNavigatorHidden = isSidebarAndNavigatorHidden || isAutoCompact

  // Everything that a finger presses is large enough for it (EVR-2)
  React.useLayoutEffect(() => holdFingerRoom(), [])

  // A phone has no room for the editor: a file is shown to be read, and a message says where it can be changed
  const { onOpenFile } = contextValue
  React.useEffect(() => isAutoCompact ? showInsteadOfWorkbench((tab) => {
    if (tab?.kind === 'chat') return navigate(routes.view.allSessions(tab.sessionId))
    if (tab?.path) void Promise.resolve(onOpenFile(tab.path))
    // A Markdown file opens where it can be changed on a phone too
    if (isMarkdownReviewPath(tab?.path)) return
    toast.info(t('workbench.phone'), { id: 'workbench-phone' })
  }) : undefined, [isAutoCompact, onOpenFile, t])

  // What's New overlay
  const [showWhatsNew, setShowWhatsNew] = React.useState(false)
  const [releaseNotesContent, setReleaseNotesContent] = React.useState('')
  const [hasUnseenReleaseNotes, setHasUnseenReleaseNotes] = React.useState(false)

  // Release notes, logs and feedback are the desktop app's (WEB-02 hides them in a browser)
  const { isMethodAvailable, isSettingsPageAvailable } = useHostCapabilities()
  const canShowReleaseNotes = isMethodAvailable('getReleaseNotes')
  const canSendFeedback = isMethodAvailable('submitFeedback')
  const canOpenOutput = isSettingsPageAvailable('output')

  // Check for unseen release notes on mount
  useEffect(() => {
    if (!canShowReleaseNotes) return
    window.electronAPI.getLatestReleaseVersion().then((latestVersion) => {
      if (!latestVersion) return
      const lastSeen = storage.get(storage.KEYS.whatsNewLastSeenVersion, '')
      setHasUnseenReleaseNotes(lastSeen !== latestVersion)
    })
  }, [canShowReleaseNotes])

  const [isResizing, setIsResizing] = React.useState<'sidebar' | 'session-list' | null>(null)
  const [sidebarHandleY, setSidebarHandleY] = React.useState<number | null>(null)
  const [sessionListHandleY, setSessionListHandleY] = React.useState<number | null>(null)
  const resizeHandleRef = React.useRef<HTMLDivElement>(null)
  const sessionListHandleRef = React.useRef<HTMLDivElement>(null)
  const [session, setSession] = useSession()
  const { resolvedMode, isDark, setMode } = useTheme()
  const { isRestored, canGoBack, canGoForward, goBack, goForward, navigateToSource, navigateToSession, leaveDeleted } = useNavigation()

  // Double-Esc interrupt feature: first Esc shows warning, second Esc interrupts
  const { handleEscapePress } = useEscapeInterrupt()

  // UNIFIED NAVIGATION STATE - single source of truth from NavigationContext
  // Derived from focused panel's route — all panels are peers
  const navState = useNavigationState()

  const store = useStore()
  const panelStack = useAtomValue(panelStackAtom)
  const panelCount = useAtomValue(panelCountAtom)
  const focusedSessionId = useAtomValue(focusedSessionIdAtom)

  // Navigate the focused panel to a session.
  // If the session is already open in another panel, focus that panel instead.
  const setFocusedPanel = useSetAtom(focusedPanelIdAtom)
  const navigateToSessionInPanel = useCallback((sessionId: string) => {
    // Check if the session is already open in any panel — focus it instead of navigating
    const stack = store.get(panelStackAtom)
    for (const entry of stack) {
      if (parseSessionIdFromRoute(entry.route) === sessionId) {
        setFocusedPanel(entry.id)
        return
      }
    }

    // Not open in any panel — navigate() updates the focused panel
    navigateToSession(sessionId)
  }, [store, setFocusedPanel, navigateToSession])

  const sessionsContext = React.useMemo(() => {
    if (isSessionsNavigation(navState)) {
      return {
        filter: navState.filter,
        sessionId: navState.details?.sessionId ?? null,
      }
    }
    return null
  }, [navState])

  const sessionFilter = sessionsContext?.filter ?? null

  // Board view replaces the session-list navigator with the full-width Kanban panel,
  // so the navigator (and its resize handle) collapse to zero width while it's active.
  const isBoardView = isSessionsNavigation(navState) && navState.viewMode === 'board'

  // Pages behaves the same way: both the library grid and an open page render
  // full-width in the content area — there is no pages navigator list.
  const isPagesView = isPagesNavigation(navState)
  // Artifacts too: the gallery and the full page viewer (ART-16 #249)
  const isArtifactsView = isArtifactsNavigation(navState)
  // Workflows too: the workflow / run list and the run's step tree share the content area.
  const isWorkflowsView = isWorkflowsNavigation(navState)
  // Work items too (HND-03): the list and the item's page share the content area.
  const isWorkItemsView = isWorkItemsNavigation(navState)
  // All work too (CLI-8): the list and what is selected in it share the content area.
  const isAllWorkView = isAllWorkNavigation(navState)

  // Desktop history lives in the sidebar: the default sessions view (all sessions) has no list
  // navigator, so a session fills the content area. Filtered views (status, label, pinned,
  // archived) keep the list. Projects render as a full-width grid / project page.
  const isHistoryView = isSessionsNavigation(navState) && navState.viewMode !== "board" && sessionFilter?.kind === "allSessions" && !allSessionsListOpen
  const isProjectsView = isProjectsNavigation(navState)
  const isNavigatorCollapsed = isBoardView || isPagesView || isArtifactsView || isWorkflowsView || isWorkItemsView || isAllWorkView || isHistoryView || isProjectsView
  // The pages of the sidebar's Customize menu: their list header has a × back to the chats
  const isCustomizeView = isSourcesNavigation(navState) || isSkillsNavigation(navState) || isSpecsNavigation(navState) || isAutomationsNavigation(navState) || isHooksNavigation(navState) || isSteeringNavigation(navState)
  // The title row's browser actions (globe, open browser windows) appear in session views only;
  // the globe opens the focused session's browser pane
  const browserDockSessions = useAtomValue(browserDockSessionsAtom)
  const toggleBrowserDock = useSetAtom(toggleBrowserDockAtom)
  const sourceControlDockSessions = useAtomValue(sourceControlDockSessionsAtom)
  const toggleSourceControlDock = useSetAtom(toggleSourceControlDockAtom)
  const openSessionFolders = useSetAtom(sessionFoldersDialogAtom)
  const terminalDockSessions = useAtomValue(terminalDockSessionsAtom)
  const toggleTerminalDock = useSetAtom(toggleTerminalDockAtom)
  // Dev servers the agent starts open the session's terminal panel on their tab (issue #30)
  useTerminalListSync()
  // The terminal and the Browser panel only where the server offers them (the web app: the runner's RUN-07 and RUN-06
  // channels, WEB-08). A workspace viewer is offered only their read channels, which show them watch-only
  const terminalOpenable = useChannelAvailable('terminal:open')
  const terminalReadable = useChannelAvailable('terminal:getOutput')
  const terminalAvailable = terminalOpenable || terminalReadable
  const browserOpenable = useChannelAvailable('browser-pane:create')
  const browserWatchable = useChannelAvailable('browser-pane:list')
  const browserAvailable = browserOpenable || browserWatchable
  // OPS-16's switches (the web app's organisation flags): a switched-off panel says so, and its toggle opens nothing
  const terminalSwitchedOff = !useFeatureOn('cloud.terminal')
  // its panel is also the place of the databases that a chat asks (WIS-4)
  const databasesOffered = useDatabasesOffered()
  const browserSwitchedOff = !useFeatureOn('cloud.browser_tool') && !databasesOffered
  // The runner stops the terminals while the switch is off: once it is on, a stopped one starts again when shown
  React.useEffect(() => { if (terminalSwitchedOff) noteTerminalSwitchedOff() }, [terminalSwitchedOff])
  // Desktop: browser state for the composer's status, and the agent's browser opens the session's pane
  useBrowserPaneSync(!isAutoCompact)
  // The web app: the workspace's screen for programs, and the panel of the chat whose agent uses it
  useWorkspaceScreenSync()
  // The web app: the databases that a chat asks, beside it from its first question
  useDatabasePanelOpening()
  const [statusBarVisible, setStatusBarVisible] = useAtom(statusBarVisibleAtom)
  const showTitleBarActions = isSessionsNavigation(navState) && navState.viewMode !== "board" && !!navState.details
  // A host's own control at the window's top right (the web's notification bell, WEB-15): in the compact top bar,
  // and on the desktop layout in the title-bar controls, which then show on every page
  const titleBarHostEnd = peekAppHost()?.topBarEnd
  const showTitleBarControls = showTitleBarActions || !!titleBarHostEnd

  // Desktop shell arrangement (shell-layout.ts): sidebar and list on either window edge, the code
  // editor on either side of the chat panels. Decides which headers clear the title-bar controls.
  const editorVisible = !isAutoCompact && workbenchOpen
  const shellLayout = React.useMemo(() => computeShellLayout({
    sidebarPosition,
    editorPosition,
    // A narrow right rail cannot host the window controls: the adjacent header clears them.
    hasSidebar: !effectiveSidebarAndNavigatorHidden && (isSidebarVisible || !sidebarOnRight),
    hasNavigator: !effectiveSidebarAndNavigatorHidden && !isNavigatorCollapsed,
    editorOpen: editorVisible,
  }), [sidebarPosition, sidebarOnRight, editorPosition, effectiveSidebarAndNavigatorHidden, isSidebarVisible, isNavigatorCollapsed, editorVisible])
  // Something sits at the window's top-left that the leftmost header must clear: the floating
  // sidebar toggle (sidebar hidden on the left) or the macOS traffic lights
  const leadingTitleBarInset = !sidebarOnRight || TITLE_BAR_STOPLIGHT_INSET > 0
  const floatingSidebarToggle = effectiveSidebarAndNavigatorHidden
  // The rightmost header clears the window actions / caption buttons, and the floating sidebar
  // toggle when the hidden sidebar belongs on the right
  const titleBarTrailingInset = (showTitleBarControls ? titleBarRightInset : TITLE_BAR_CAPTION_INSET)
    + (sidebarOnRight && floatingSidebarToggle ? titleBarFloatingToggleWidth(showTitleBarControls) : 0)
  // At the window's right edge the editor's title row also holds the title-bar controls (like the
  // sidebar on the right, TITLE_BAR_RIGHT_SIDEBAR_MIN_WIDTH): it is never narrower than its own row
  // beside the corner it keeps free for them (PanelHeaderRow). Only the Windows caption buttons make
  // this more than the editor's usual minimum.
  const editorMinWidth = shellLayout.rightmost === 'editor'
    ? Math.max(MIN_WORKBENCH_WIDTH, titleBarTrailingInset + PANEL_HEADER_CORNER_GAP + WORKBENCH_TITLE_ROW_MIN_WIDTH)
    : MIN_WORKBENCH_WIDTH
  // Leave the chat at least a panel's minimum width beside the sidebar and list.
  const editorMaxWidth = Math.max(editorMinWidth, shellWidth
    - (effectiveSidebarAndNavigatorHidden ? 0 : displayedSidebarWidth + (isNavigatorCollapsed ? 0 : sessionListWidth))
    - PANEL_MIN_WIDTH - 3 * PANEL_GAP)
  const workbenchWidthSetting = useAtomValue(workbenchStateAtom).width
  const editorPaneWidth = editorVisible ? getWorkbenchPaneWidth(workbenchWidthSetting, editorMaxWidth, editorMinWidth) : 0
  // Popovers opened from sidebar rows anchor just inside the content, beside the sidebar
  const sidebarPopoverAnchorX: React.CSSProperties = sidebarOnRight ? { right: displayedSidebarWidth + 20 } : { left: displayedSidebarWidth + 20 }

  // Derive source filter from navigation state (only when in sources navigator)
  const sourceFilter: SourceFilter | null = isSourcesNavigation(navState) ? navState.filter ?? null : null

  // Derive automation filter from navigation state (only when in automations navigator)
  const automationFilter: AutomationFilter | null = isAutomationsNavigation(navState) ? navState.filter ?? null : null

  // Per-view filter storage: each session list view (allSessions, flagged, state:X, label:X, view:X)
  // has its own independent set of status and label filters.
  // Each filter entry stores a mode ('include' or 'exclude') for tri-state filtering.
  type FilterEntry = Record<string, FilterMode> // id → mode
  type ViewFiltersMap = Record<string, { statuses: FilterEntry, labels: FilterEntry, projects?: FilterEntry, groupingMode?: ChatGroupingMode }>

  // Compute a stable key for the current chat filter view
  const sessionFilterKey = useMemo(() => {
    if (!sessionFilter) return null
    switch (sessionFilter.kind) {
      case 'allSessions': return 'allSessions'
      case 'flagged': return 'flagged'
      case 'archived': return 'archived'
      case 'state': return `state:${sessionFilter.stateId}`
      case 'label': return `label:${sessionFilter.labelId}`
      case 'view': return `view:${sessionFilter.viewId}`
      default: return 'allSessions'
    }
  }, [sessionFilter])

  const [viewFiltersMap, setViewFiltersMap] = React.useState<ViewFiltersMap>(() => {
    const saved = storage.get<ViewFiltersMap>(storage.KEYS.viewFilters, {})
    // Backward compat: migrate old format (arrays) into new format (Record<string, FilterMode>)
    if (saved.allSessions && Array.isArray((saved.allSessions as any).statuses)) {
      // Old format: { statuses: string[], labels: string[] } → new: { statuses: Record, labels: Record }
      for (const key of Object.keys(saved)) {
        const entry = saved[key] as any
        if (Array.isArray(entry.statuses)) {
          const newStatuses: FilterEntry = {}
          for (const id of entry.statuses) newStatuses[id] = 'include'
          const newLabels: FilterEntry = {}
          for (const id of entry.labels) newLabels[id] = 'include'
          saved[key] = { statuses: newStatuses, labels: newLabels }
        }
      }
    }
    // Also migrate legacy global filters if no allSessions entry exists
    if (!saved.allSessions) {
      const oldStatuses = storage.get<SessionStatusId[]>(storage.KEYS.listFilter, [])
      const oldLabels = storage.get<string[]>(storage.KEYS.labelFilter, [])
      if (oldStatuses.length > 0 || oldLabels.length > 0) {
        const statuses: FilterEntry = {}
        for (const id of oldStatuses) statuses[id] = 'include'
        const labels: FilterEntry = {}
        for (const id of oldLabels) labels[id] = 'include'
        saved.allSessions = { statuses, labels }
      }
    }
    return saved
  })

  // Derive current view's status filter as a Map<SessionStatusId, FilterMode>
  const listFilter = useMemo(() => {
    if (!sessionFilterKey) return new Map<SessionStatusId, FilterMode>()
    const entry = viewFiltersMap[sessionFilterKey]?.statuses ?? {}
    return new Map<SessionStatusId, FilterMode>(Object.entries(entry) as [SessionStatusId, FilterMode][])
  }, [viewFiltersMap, sessionFilterKey])

  // Derive current view's label filter as a Map<string, FilterMode>
  const labelFilter = useMemo(() => {
    if (!sessionFilterKey) return new Map<string, FilterMode>()
    const entry = viewFiltersMap[sessionFilterKey]?.labels ?? {}
    return new Map<string, FilterMode>(Object.entries(entry) as [string, FilterMode][])
  }, [viewFiltersMap, sessionFilterKey])

  // Derive current view's project filter as a Map<projectId, FilterMode>
  const projectFilter = useMemo(() => {
    if (!sessionFilterKey) return new Map<string, FilterMode>()
    const entry = viewFiltersMap[sessionFilterKey]?.projects ?? {}
    return new Map<string, FilterMode>(Object.entries(entry) as [string, FilterMode][])
  }, [viewFiltersMap, sessionFilterKey])

  // Setter for status filter — updates only the current view's entry in the map
  const setListFilter = useCallback((updater: Map<SessionStatusId, FilterMode> | ((prev: Map<SessionStatusId, FilterMode>) => Map<SessionStatusId, FilterMode>)) => {
    setViewFiltersMap(prev => {
      if (!sessionFilterKey) return prev
      const current = new Map<SessionStatusId, FilterMode>(Object.entries(prev[sessionFilterKey]?.statuses ?? {}) as [SessionStatusId, FilterMode][])
      const next = typeof updater === 'function' ? updater(current) : updater
      const existing = prev[sessionFilterKey]
      return {
        ...prev,
        [sessionFilterKey]: {
          statuses: Object.fromEntries(next),
          labels: existing?.labels ?? {},
          projects: existing?.projects ?? {},
          groupingMode: existing?.groupingMode,
        }
      }
    })
  }, [sessionFilterKey])

  // Setter for label filter — updates only the current view's entry in the map
  const setLabelFilter = useCallback((updater: Map<string, FilterMode> | ((prev: Map<string, FilterMode>) => Map<string, FilterMode>)) => {
    setViewFiltersMap(prev => {
      if (!sessionFilterKey) return prev
      const current = new Map<string, FilterMode>(Object.entries(prev[sessionFilterKey]?.labels ?? {}) as [string, FilterMode][])
      const next = typeof updater === 'function' ? updater(current) : updater
      const existing = prev[sessionFilterKey]
      return {
        ...prev,
        [sessionFilterKey]: {
          statuses: existing?.statuses ?? {},
          labels: Object.fromEntries(next),
          projects: existing?.projects ?? {},
          groupingMode: existing?.groupingMode,
        }
      }
    })
  }, [sessionFilterKey])

  // Setter for project filter — updates only the current view's entry in the map
  const setProjectFilter = useCallback((updater: Map<string, FilterMode> | ((prev: Map<string, FilterMode>) => Map<string, FilterMode>)) => {
    setViewFiltersMap(prev => {
      if (!sessionFilterKey) return prev
      const current = new Map<string, FilterMode>(Object.entries(prev[sessionFilterKey]?.projects ?? {}) as [string, FilterMode][])
      const next = typeof updater === 'function' ? updater(current) : updater
      const existing = prev[sessionFilterKey]
      return {
        ...prev,
        [sessionFilterKey]: {
          statuses: existing?.statuses ?? {},
          labels: existing?.labels ?? {},
          projects: Object.fromEntries(next),
          groupingMode: existing?.groupingMode,
        }
      }
    })
  }, [sessionFilterKey])

  // Jump to All Sessions filtered by a single project. Used by the Projects list
  // context menu — sets the allSessions view's project filter (preserving its
  // other filters), then navigates.
  const handleJumpToProjectSessions = useCallback((projectId: string) => {
    setViewFiltersMap(prev => {
      const existing = prev['allSessions']
      return {
        ...prev,
        allSessions: {
          statuses: existing?.statuses ?? {},
          labels: existing?.labels ?? {},
          projects: { [projectId]: 'include' },
          groupingMode: existing?.groupingMode,
        }
      }
    })
    navigate(routes.view.allSessions())
  }, [])

  // Jump to All Sessions scoped to a task: replace the allSessions view's label filter
  // (and project filter, when the task is bound to one) with the task's scope, then open
  // the session. These are the SAME user-clearable filters the list-header chips edit —
  // clearing them afterwards works exactly like any hand-set filter. Mirrors
  // handleJumpToProjectSessions; used by kanban tile/subtask clicks and post-create.
  const handleJumpToTaskSessions = useCallback(
    (sessionId: string, scope: { labelId: string; projectId?: string }) => {
      setViewFiltersMap(prev => {
        const existing = prev['allSessions']
        return {
          ...prev,
          allSessions: {
            statuses: existing?.statuses ?? {},
            labels: { [scope.labelId]: 'include' },
            projects: scope.projectId ? { [scope.projectId]: 'include' } : {},
            groupingMode: existing?.groupingMode,
          }
        }
      })
      navigate(routes.view.allSessions(sessionId))
    },
    []
  )

  // Search state for session list
  const [searchActive, setSearchActive] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState('')

  // Grouping mode for chat list: per-view (stored in viewFiltersMap), forced to 'date' for state sub-views
  const isStateSubView = sessionFilter?.kind === 'state'

  const chatGroupingMode: ChatGroupingMode = isStateSubView
    ? 'date'
    : (viewFiltersMap[sessionFilterKey ?? '']?.groupingMode ?? 'date')

  const setChatGroupingMode = useCallback((mode: ChatGroupingMode) => {
    setViewFiltersMap(prev => {
      if (!sessionFilterKey) return prev
      const existing = prev[sessionFilterKey] ?? { statuses: {}, labels: {} }
      return {
        ...prev,
        [sessionFilterKey]: { ...existing, groupingMode: mode }
      }
    })
  }, [sessionFilterKey])

  // Ref for ChatDisplay navigation (exposed via forwardRef)
  const chatDisplayRef = React.useRef<ChatDisplayHandle>(null)
  // Track match count and index from ChatDisplay (for SessionList navigation UI)
  const [chatMatchInfo, setChatMatchInfo] = React.useState<{ sessionId: string | null; count: number; index: number; isHighlighting?: boolean }>({ sessionId: null, count: 0, index: 0 })

  // Callback for immediate match info updates from ChatDisplay
  // Memo guard prevents render feedback loops from identical updates
  const handleChatMatchInfoChange = React.useCallback((info: { sessionId: string | null; count: number; index: number; isHighlighting: boolean }) => {
    setChatMatchInfo(prev => {
      if (prev.sessionId === info.sessionId && prev.count === info.count && prev.index === info.index && prev.isHighlighting === info.isHighlighting) {
        return prev
      }
      return info
    })
  }, [])

  // Reset match info when search is deactivated
  React.useEffect(() => {
    if (!searchActive || !searchQuery) {
      setChatMatchInfo({ sessionId: null, count: 0, index: 0 })
    }
  }, [searchActive, searchQuery])

  // Reset search only when navigator or filter changes (not when selecting sessions)
  const navFilterKey = React.useMemo(() => {
    if (isSessionsNavigation(navState)) {
      const filter = navState.filter
      return `chats:${filter.kind}:${filter.kind === 'state' ? filter.stateId : ''}`
    }
    return navState.navigator
  }, [navState])

  // A search that has to survive its own way to the session list (the palette's "Search inside sessions")
  const searchAfterNavigationRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    const query = searchAfterNavigationRef.current
    searchAfterNavigationRef.current = null
    setSearchActive(query !== null)
    setSearchQuery(query ?? '')
  }, [navFilterKey])
  const searchInsideSessions = (query: string) => {
    if (navFilterKey !== 'chats:allSessions:') searchAfterNavigationRef.current = query
    setAllSessionsListOpen(true)
    setSearchQuery(query)
    setSearchActive(true)
    // One panel fits on a phone: the list, not the chat that was open
    if (isAutoCompact) navigate(routes.view.allSessions(), { skipAutoSelect: true })
    else navigate(routes.view.allSessions(effectiveSessionId ?? undefined))
  }

  // Cmd+F to activate search
  // ⌘K / Ctrl+K: the search palette (sessions, projects, pages, scheduled automations)
  useAction('app.search', () => setSearchPaletteOpen(true))

  // Unified sidebar keyboard navigation state
  // Load expanded folders from localStorage (default: all collapsed)
  const [expandedFolders, setExpandedFolders] = React.useState<Set<string>>(() => {
    const saved = storage.get<string[]>(storage.KEYS.expandedFolders, [])
    return new Set(saved)
  })
  const [focusedSidebarItemId, setFocusedSidebarItemId] = React.useState<string | null>(null)
  const sidebarItemRefs = React.useRef<Map<string, HTMLElement>>(new Map())
  // Track which expandable sidebar items are collapsed
  // Labels are collapsed by default; user preference is persisted once toggled
  const [collapsedItems, setCollapsedItems] = React.useState<Set<string>>(() => {
    const saved = storage.get<string[] | null>(storage.KEYS.collapsedSidebarItems, null)
    if (saved !== null) return new Set(saved)
    return new Set(['nav:labels'])
  })
  const isExpanded = React.useCallback((id: string) => !collapsedItems.has(id), [collapsedItems])
  const toggleExpanded = React.useCallback((id: string) => {
    setCollapsedItems(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  // Sources state (workspace-scoped)
  const [sources, setSources] = React.useState<LoadedSource[]>([])
  const [chatStarters, setChatStarters] = React.useState<Array<{ label: string; prompt: string }> | undefined>(undefined)
  // Sync sources to atom for NavigationContext auto-selection
  const setSourcesAtom = useSetAtom(sourcesAtom)
  React.useEffect(() => {
    setSourcesAtom(sources)
  }, [sources, setSourcesAtom])

  // Skills state (workspace-scoped)
  const [skills, setSkills] = React.useState<LoadedSkill[]>([])
  // Sync skills to atom for NavigationContext auto-selection
  const setSkillsAtom = useSetAtom(skillsAtom)
  React.useEffect(() => {
    setSkillsAtom(skills)
  }, [skills, setSkillsAtom])
  // Automations — state, handlers, loading, subscriptions
  const activeWorkspace = workspaces.find(w => w.id === activeWorkspaceId)
  // Why the app has no workspace, in the host's words (the web host's Cowork before the first message)
  const noWorkspace = activeWorkspaceId ? undefined : withoutWorkspaceText()

  // Chats of this computer that go on in the cloud (CLI-5)
  useWatchChatsToCloud()

  // Every chat and thread, here and in the cloud (CLI-8)
  useWatchAllWork()
  const allWork = useAllWork()
  useAction('work.open', () => allWork?.open(), { enabled: () => allWork !== null })
  useAction('work.next', () => allWork?.open(true), { enabled: () => allWork !== null })
  // The pages that go over all workspaces (LST-6)
  const overviews = useOverviews()
  const hasOverviews = overviews.length > 0

  // Send to Workspace dialog state (driven by sendToWorkspaceAtom set from SessionMenu/BatchSessionMenu)
  const sendToWorkspaceIds = useAtomValue(sendToWorkspaceAtom)
  const setSendToWorkspaceIds = useSetAtom(sendToWorkspaceAtom)
  const handleTransferComplete = useCallback((targetWorkspaceId: string, _newSessionIds: string[]) => {
    onSelectWorkspace(targetWorkspaceId)
  }, [onSelectWorkspace])
  const {
    automations, automationTestResults,
    automationPendingDelete, pendingDeleteAutomation, setAutomationPendingDelete,
    handleTestAutomation, handleToggleAutomation, handleDuplicateAutomation, handleDeleteAutomation, confirmDeleteAutomation,
    getAutomationHistory, handleReplayAutomation,
  } = useAutomations(activeWorkspaceId)

  const { projects } = useProjects(activeWorkspaceId)
  const { pages } = usePages(activeWorkspaceId)
  // One list of artifacts for every surface, kept current by the artifacts:changed push (#249)
  useArtifacts(activeWorkspaceId)
  // ART-40: a version someone else writes of a watched artifact shows a notification with Open
  useArtifactWatchNotices(activeWorkspaceId)
  const projectMenuOptions = useMemo(
    () => projects.map(p => ({ id: p.config.id, slug: p.config.slug, name: p.config.name, color: p.config.color })),
    [projects],
  )
  // Single-chat menu and multi-select "Move to Project": the chats nested under the moved ones follow
  // on the server, so the toast says how many moved and offers to put them all back.
  const handleSetSessionProjects = useCallback(async (sessionIds: string[], projectId: string | null) => {
    if (sessionIds.length === 0) return
    const send: ProjectCommandSender = (sessionId, command) => window.electronAPI.sessionCommand(sessionId, command)
    try {
      const moved = await moveSessionsToProject(send, sessionIds, projectId)
      if (!moved?.length) return
      toast(t('toast.movedChats', { count: moved.length }), {
        duration: 8000,
        action: {
          label: t('toast.undo'),
          onClick: () => {
            undoProjectMove(send, moved).catch((err: unknown) => {
              console.error('[AppShell] Failed to undo the project move:', err)
              toast.error(t('toast.failedToUpdateProject'))
            })
          },
        },
      })
    } catch (err) {
      console.error('[AppShell] Failed to update session project:', err)
      toast.error(t('toast.failedToUpdateProject'), { description: err instanceof Error ? err.message : undefined })
    }
  }, [t])

  const handleSessionProjectChange = useCallback((sessionId: string, projectId: string | null) => {
    return handleSetSessionProjects([sessionId], projectId)
  }, [handleSetSessionProjects])

  // Whether local MCP servers are enabled (affects stdio source status)
  const [localMcpEnabled, setLocalMcpEnabled] = React.useState(true)

  // Enabled permission modes for Shift+Tab cycling (min 2 modes)
  const [enabledModes, setEnabledModes] = React.useState<PermissionMode[]>(DEFAULT_PERMISSION_MODES)

  // "Use workflows": shows the Workflows entry and the /workflow-run command (atom read by the composer)
  const [workflowsEnabled, setWorkflowsEnabled] = useAtom(workflowsEnabledAtom)

  // The folder new chats start in
  const [startFolder, setStartFolder] = React.useState<string>()

  // Load workspace settings (localMcpEnabled, cyclablePermissionModes, chatStarters, the folder) on workspace
  // change, and again when a settings page reports a change to the active workspace
  const loadWorkspaceSettings = React.useCallback(() => {
    if (!activeWorkspaceId) return
    window.electronAPI.getWorkspaceSettings(activeWorkspaceId).then((settings) => {
      if (settings) {
        setLocalMcpEnabled(settings.localMcpEnabled ?? true)
        setStartFolder(settings.workingDirectory)
        setWorkflowsEnabled(settings.workflowsEnabled ?? true)
        // Load cyclablePermissionModes from workspace settings
        if (settings.cyclablePermissionModes && settings.cyclablePermissionModes.length >= 2) {
          setEnabledModes(settings.cyclablePermissionModes)
        }
        setChatStarters(settings.chatStarters && settings.chatStarters.length > 0 ? settings.chatStarters : undefined)
      }
    }).catch((err) => {
      console.error('[Chat] Failed to load workspace settings:', err)
    })
  }, [activeWorkspaceId, setWorkflowsEnabled])

  React.useEffect(() => {
    loadWorkspaceSettings()
  }, [loadWorkspaceSettings])

  React.useEffect(() => {
    const handleChanged = (event: Event) => {
      const changedId = (event as CustomEvent<{ workspaceId?: string }>).detail?.workspaceId
      if (!changedId || changedId === activeWorkspaceId) loadWorkspaceSettings()
    }
    window.addEventListener(WORKSPACE_SETTINGS_CHANGED_EVENT, handleChanged)
    return () => window.removeEventListener(WORKSPACE_SETTINGS_CHANGED_EVENT, handleChanged)
  }, [activeWorkspaceId, loadWorkspaceSettings])

  // Reset UI state when workspace changes
  // This prevents stale search queries, focused items, and filter state from persisting
  const previousWorkspaceRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!activeWorkspaceId) return

    const previousWorkspaceId = previousWorkspaceRef.current

    // Clear transient UI state only on workspace SWITCH (not initial mount)
    if (previousWorkspaceId !== null && previousWorkspaceId !== activeWorkspaceId) {
      // Clear search state
      setSearchActive(false)
      setSearchQuery('')

      // (The filter dropdown's own query state resets by remounting per workspace — see SessionFilterMenu key.)

      // Clear focused sidebar item
      setFocusedSidebarItemId(null)
    }

    // Load workspace-scoped state on BOTH initial mount AND workspace switch
    // This fixes CMD+R losing filters - previously only ran on workspace switch
    if (previousWorkspaceId !== activeWorkspaceId) {
      const newViewFilters = storage.get<ViewFiltersMap>(storage.KEYS.viewFilters, {}, activeWorkspaceId)
      setViewFiltersMap(newViewFilters)

      const newExpandedFolders = storage.get<string[]>(storage.KEYS.expandedFolders, [], activeWorkspaceId)
      setExpandedFolders(new Set(newExpandedFolders))

      const newCollapsedItems = storage.get<string[] | null>(storage.KEYS.collapsedSidebarItems, null, activeWorkspaceId)
      setCollapsedItems(newCollapsedItems !== null ? new Set(newCollapsedItems) : new Set(['nav:labels']))
    }

    previousWorkspaceRef.current = activeWorkspaceId
  }, [activeWorkspaceId])

  // Load sources from backend on mount
  const readSources = React.useCallback(async (workspaceId: string, isCurrent: () => boolean) => {
    const loaded = await window.electronAPI.getSources(workspaceId)
    if (isCurrent()) setSources(loaded || [])
  }, [])
  const sourcesFailed = React.useCallback((err: unknown) => { console.error('[Chat] Failed to load sources:', err) }, [])
  useKeptRead(activeWorkspaceId, readSources, sourcesFailed)

  // Subscribe to live source updates (when sources are added/removed dynamically)
  React.useEffect(() => {
    const cleanup = window.electronAPI.onSourcesChanged((workspaceId, updatedSources) => {
      if (workspaceId !== activeWorkspaceId) return
      // Clear icon cache so updated source icons are re-fetched on render
      clearSourceIconCaches()
      setSources(updatedSources || [])
    })
    return cleanup
  }, [activeWorkspaceId])

  // Subscribe to live skill updates (when skills are added/removed dynamically)
  React.useEffect(() => {
    const cleanup = window.electronAPI.onSkillsChanged((workspaceId, updatedSkills) => {
      if (workspaceId !== activeWorkspaceId) return
      setSkills(updatedSkills || [])
    })
    return cleanup
  }, [activeWorkspaceId])

  // Handle session source selection changes
  const handleSessionSourcesChange = React.useCallback(async (sessionId: string, sourceSlugs: string[]) => {
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'setSources', sourceSlugs })
      // Session will emit a 'sources_changed' event that updates the session state
    } catch (err) {
      console.error('[Chat] Failed to set session sources:', err)
    }
  }, [])

  // Handle session label changes (add/remove via # menu or badge X)
  const handleSessionLabelsChange = React.useCallback(async (sessionId: string, labels: string[]) => {
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'setLabels', labels })
      // Session will emit a 'labels_changed' event that updates the session state
    } catch (err) {
      console.error('[Chat] Failed to set session labels:', err)
    }
  }, [])


  // Load dynamic statuses from workspace config
  const { statuses: statusConfigs, isLoading: isLoadingStatuses } = useStatuses(activeWorkspace?.id || null)
  const [sessionStatuses, setSessionStatuses] = React.useState<SessionStatus[]>([])

  // Convert StatusConfig to SessionStatus with resolved icons
  React.useEffect(() => {
    if (!activeWorkspace?.id || statusConfigs.length === 0) {
      setSessionStatuses([])
      return
    }

    setSessionStatuses(statusConfigsToSessionStatuses(statusConfigs, activeWorkspace.id, isDark))
  }, [statusConfigs, activeWorkspace?.id, isDark])

  // Optimistic status order: immediately reflects drag-drop order while IPC propagates.
  // Cleared when statusConfigs changes (config watcher is source of truth).
  const [optimisticStatusOrder, setOptimisticStatusOrder] = React.useState<string[] | null>(null)

  // Clear optimistic state when the config watcher fires (statusConfigs changes)
  React.useEffect(() => {
    setOptimisticStatusOrder(null)
  }, [statusConfigs])

  // Derive effective todo states: apply optimistic reorder if active, otherwise use canonical order
  const effectiveSessionStatuses = React.useMemo(() => {
    if (!optimisticStatusOrder) return sessionStatuses
    // Reorder sessionStatuses array to match optimistic order
    const stateMap = new Map(sessionStatuses.map(s => [s.id, s]))
    const reordered: SessionStatus[] = []
    for (const id of optimisticStatusOrder) {
      const state = stateMap.get(id)
      if (state) reordered.push(state)
    }
    // Append any states not in the optimistic order (shouldn't happen, but defensive)
    for (const state of sessionStatuses) {
      if (!optimisticStatusOrder.includes(state.id)) reordered.push(state)
    }
    return reordered
  }, [sessionStatuses, optimisticStatusOrder])

  // Load labels from workspace config
  const { labels: labelConfigs } = useLabels(activeWorkspace?.id || null)
  const displayLabelConfigs = useMemo(() => sortLabelsForDisplay(labelConfigs), [labelConfigs])

  // Views: compiled once on config load, evaluated per session in list/chat
  const { evaluateSession: evaluateViews, viewConfigs } = useViews(activeWorkspace?.id || null)

  // Build hierarchical label tree from the display-sorted label config structure
  const labelTree = useMemo(() => buildLabelTree(displayLabelConfigs), [displayLabelConfigs])


  // Ensure session messages are loaded when selected
  const ensureMessagesLoaded = useSetAtom(ensureSessionMessagesLoadedAtom)

  // Handle selecting a source from the list (preserves current filter type)
  const handleSourceSelect = React.useCallback((source: LoadedSource) => {
    if (!activeWorkspaceId) return
    navigateToSource(source.config.slug)
  }, [activeWorkspaceId, navigateToSource])

  // Handle selecting a skill from the list
  const handleSkillSelect = React.useCallback((skill: LoadedSkill) => {
    if (!activeWorkspaceId) return
    navigate(routes.view.skills(skill.slug))
  }, [activeWorkspaceId, navigate])

  // Handle selecting an automation from the list
  const handleAutomationSelect = React.useCallback((automationId: string) => {
    // Preserve current automation filter when selecting an automation
    const type = isAutomationsNavigation(navState) ? navState.filter?.automationType : undefined
    navigate(routes.view.automations({ automationId, type }))
  }, [navState, navigate])

  // Focus zone management
  const { focusZone, focusNextZone, focusPreviousZone, zoneHasDOMFocus, hasZoneOnScreen } = useFocusContext()

  // Register focus zones
  const { zoneRef: sidebarRef, isFocused: sidebarFocused, shouldMoveDOMFocus: sidebarTakesFocus } = useFocusZone({ zoneId: 'sidebar' })

  // Global keyboard shortcuts using centralized action registry
  // Actions are defined in @/actions/definitions.ts

  // Zone navigation - explicit keyboard intent, always move DOM focus
  useAction('nav.focusSidebar', () => focusZone('sidebar', { intent: 'keyboard' }))
  useAction('nav.focusNavigator', () => focusZone('navigator', { intent: 'keyboard' }))
  useAction('nav.focusChat', () => focusZone('chat', { intent: 'keyboard' }))

  // Tab with nothing focused goes to a zone, where one is on screen (a workstream on a phone has none); from a control it is
  // the browser's (`tab-focus.ts`). A view whose
  // controls Tab walks one by one (the artifact viewer, ART-16 #249) marks itself data-tab-scope="local" too.
  useAction('nav.nextZone', () => {
    focusNextZone()
  }, { enabled: () => !controlHasFocus() && hasZoneOnScreen() && !document.querySelector('[role="dialog"]') && !document.activeElement?.closest('[data-tab-scope="local"]') })

  // Shift+Tab cycles permission mode through enabled modes, in the message box and with nothing focused
  // In multi-panel, targets the focused panel's session
  const effectiveSessionId = focusedSessionId ?? session.selected

  // Focus chat input for the target session only (multi-panel safe).
  const focusChatInputForSession = useCallback((targetSessionId?: string | null) => {
    if (!targetSessionId) return
    dispatchFocusInputEvent({ sessionId: targetSessionId })
  }, [])

  const permittedModes = useAvailablePermissionModes()
  useAction('chat.cyclePermissionMode', () => {
    if (effectiveSessionId) {
      const currentOptions = contextValue.sessionOptions.get(effectiveSessionId)
      const currentMode = currentOptions?.permissionMode ?? 'ask'
      // Cycle in Claude Code's order (Manual → Edit automatically → Plan → Auto) through the
      // workspace's enabled modes, without the one the organization may forbid
      const cycled = enabledModes.filter(mode => permittedModes.includes(mode))
      const modes = permissionModeCycle(cycled.length >= 2 ? cycled : DEFAULT_PERMISSION_MODES.filter(mode => permittedModes.includes(mode)))
      const currentIndex = modes.indexOf(currentMode)
      // If current mode not in enabled list, jump to first enabled mode
      const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % modes.length
      const nextMode = modes[nextIndex]
      contextValue.onSessionOptionsChange(effectiveSessionId, { permissionMode: nextMode })
    }
  }, {
    // While the composer's /, @ or # menu is open, Shift+Tab belongs to that menu (NAM-01-12). Without a chat that has
    // a mode (the web's chat that needs no workspace) it goes back to the control before, as everywhere
    enabled: () => !!effectiveSessionId && shiftTabCyclesPermissionMode() && !document.querySelector('[data-inline-menu]'),
  })

  // Whether the next sidebar/list show-hide animates: pointer toggles glide (FLIP), keyboard toggles
  // (⌘B, ⌘., menu accelerators) are instant — spec §6.1. Set in the same batch as the toggle.
  const [animateShellLayout, setAnimateShellLayout] = React.useState(true)

  const handleToggleSidebar = useCallback(() => {
    if (isSidebarAndNavigatorHidden) {
      setIsSidebarAndNavigatorHidden(false)
      return
    }
    setIsSidebarVisible(v => !v)
  }, [isSidebarAndNavigatorHidden, setIsSidebarVisible])

  const handleToggleSidebarFromPointer = useCallback(() => {
    setAnimateShellLayout(true)
    handleToggleSidebar()
  }, [handleToggleSidebar])

  const handleToggleFocusModeFromPointer = useCallback(() => {
    setAnimateShellLayout(true)
    setIsSidebarAndNavigatorHidden(v => !v)
  }, [])

  // Sidebar toggle (CMD+B)
  useAction('view.toggleSidebar', () => {
    setAnimateShellLayout(false)
    handleToggleSidebar()
  })

  // Focus mode toggle (CMD+.) - hides both sidebars
  useAction('view.toggleFocusMode', () => {
    setAnimateShellLayout(false)
    setIsSidebarAndNavigatorHidden(v => !v)
  })

  // mcp.json files (#69): open the user or workspace file in the editor, created when missing
  const openMcpConfig = React.useCallback((scope: 'user' | 'workspace' | 'project') => {
    if (!activeWorkspaceId) return
    // The project file belongs to the focused session's folder (MCP-03)
    window.electronAPI.openMcpConfigFile(activeWorkspaceId, scope, scope === 'project' ? effectiveSessionId ?? undefined : undefined)
      .then((path) => openFileInWorkbench(path))
      .catch((error) => toast.error(t('mcpInstall.openFailed'), { description: error instanceof Error ? error.message : String(error) }))
  }, [activeWorkspaceId, effectiveSessionId, t])
  useAction('mcp.openUserConfig', () => openMcpConfig('user'))
  useAction('mcp.openWorkspaceConfig', () => openMcpConfig('workspace'))
  useAction('mcp.openProjectConfig', () => openMcpConfig('project'))
  useAction('mcp.openMarketplace', () => navigate(routes.view.settings('mcp-marketplace')))
  useAction('mcp.openServers', () => navigate(routes.view.settings('mcp')))
  useAction('skills.openMarketplace', () => navigate(routes.view.settings('skills-marketplace')))

  // Threads commands (THR-01): open the project on screen, or the focused session's project, on
  // its Chat, Threads or Overview tab; with neither, the Projects list. Hidden while Threads is off.
  const threadsEnabled = useThreadsEnabled()
  const setProjectTabRequest = useSetAtom(projectPageTabRequestAtom)
  const openProjectTab = React.useCallback((tab: ProjectPageTab) => {
    const projectPageSlug = isProjectsNavigation(navState) && navState.details?.type === 'project' ? navState.details.projectSlug : null
    const sessionProjectId = effectiveSessionId ? store.get(sessionMetaMapAtom).get(effectiveSessionId)?.projectId : null
    const slug = projectForThreadsCommand({ projectPageSlug, sessionProjectId, projects })
    if (!slug) {
      navigate(routes.view.projects())
      return
    }
    setProjectTabRequest({ projectSlug: slug, tab })
    navigate(routes.view.projects(slug))
  }, [navState, effectiveSessionId, projects, setProjectTabRequest, store])
  useAction('threads.openChat', () => openProjectTab('chat'), { enabled: () => threadsEnabled }, [threadsEnabled])
  useAction('threads.openThreads', () => openProjectTab('threads'), { enabled: () => threadsEnabled }, [threadsEnabled])
  useAction('threads.openOverview', () => openProjectTab('overview'), { enabled: () => threadsEnabled }, [threadsEnabled])
  // THR-11: Move This Chat to a Thread, for the chat on screen.
  const setMoveChatRequest = useSetAtom(moveChatToThreadRequestAtom)
  useAction('threads.moveChatToThread', () => {
    if (effectiveSessionId) setMoveChatRequest({ sessionId: effectiveSessionId })
    else toast.info(t('threads.move.noChat'))
  }, { enabled: () => threadsEnabled }, [threadsEnabled, effectiveSessionId, setMoveChatRequest, t])

  // THR-24: the Coding Agent's Threads commands. Open shows the projects; New Project opens the
  // New project form; Pause / Resume act on the project on screen (else the focused chat's);
  // Open Wide shows the project in the full window (the sidebars hidden) and Back to Sidebar
  // brings them back; Continue acts on the chat in focus (Move This Chat to a Thread is THR-11's, above).
  const threadsProjectOnScreen = React.useCallback(() => {
    const projectPageSlug = isProjectsNavigation(navState) && navState.details?.type === 'project' ? navState.details.projectSlug : null
    const sessionProjectId = effectiveSessionId ? store.get(sessionMetaMapAtom).get(effectiveSessionId)?.projectId : null
    return projectForThreadsCommand({ projectPageSlug, sessionProjectId, projects })
  }, [navState, effectiveSessionId, projects, store])
  const [chatToProject, setChatToProject] = React.useState<ChatToProjectRequest | null>(null)
  const openThreadsProject = React.useCallback((slug: string, message?: string) => {
    setProjectTabRequest({ projectSlug: slug, tab: 'chat' })
    navigate(routes.view.projects(slug))
    if (message) toast.success(message)
  }, [setProjectTabRequest])
  const threadsChatInFocus = React.useCallback(() => {
    if (!effectiveSessionId) {
      toast.error(t('threads.commands.noChat'))
      return null
    }
    const meta = store.get(sessionMetaMapAtom).get(effectiveSessionId)
    return { sessionId: effectiveSessionId, title: meta?.name?.trim() || t('threads.continueChat.untitled') }
  }, [effectiveSessionId, store, t])
  const pauseFromCommand = React.useCallback((paused: boolean) => {
    const slug = threadsProjectOnScreen()
    if (!slug || !activeWorkspaceId) {
      toast.error(t('threads.commands.noProject'))
      return
    }
    void setProjectPaused(activeWorkspaceId, slug, paused, t).then(ok => {
      if (ok) toast.success(t(paused ? 'threads.pause.paused' : 'threads.pause.resumed', { name: projects.find(p => p.config.slug === slug)?.config.name ?? slug }))
    })
  }, [threadsProjectOnScreen, activeWorkspaceId, projects, t])
  useAction('threads.open', () => navigate(routes.view.projects()), { enabled: () => threadsEnabled }, [threadsEnabled])
  useAction('threads.newProject', () => setCreateProjectDialogOpen(true), { enabled: () => threadsEnabled && !!activeWorkspaceId }, [threadsEnabled, activeWorkspaceId])
  useAction('threads.pause', () => pauseFromCommand(true), { enabled: () => threadsEnabled }, [threadsEnabled, pauseFromCommand])
  useAction('threads.resume', () => pauseFromCommand(false), { enabled: () => threadsEnabled }, [threadsEnabled, pauseFromCommand])
  useAction('threads.openWide', () => {
    const slug = threadsProjectOnScreen()
    if (slug) navigate(routes.view.projects(slug))
    else navigate(routes.view.projects())
    setAnimateShellLayout(false)
    setIsSidebarAndNavigatorHidden(true)
  }, { enabled: () => threadsEnabled }, [threadsEnabled, threadsProjectOnScreen])
  useAction('threads.backToSidebar', () => {
    setAnimateShellLayout(false)
    setIsSidebarAndNavigatorHidden(false)
    setIsSidebarVisible(true)
  }, { enabled: () => threadsEnabled }, [threadsEnabled])
  useAction('threads.continueChatAsProject', () => {
    const chat = threadsChatInFocus()
    if (!chat) return
    setChatToProject({ kind: 'continue', ...chat, projects: projects.filter(p => !p.config.archivedAt).map(p => ({ id: p.config.id, name: p.config.name })) })
  }, { enabled: () => threadsEnabled }, [threadsEnabled, threadsChatInFocus, projects])
  // THR-24: **Continue as project…** from a chat's menu.
  const [continueRequest, setContinueRequest] = useAtom(continueChatAsProjectRequestAtom)
  React.useEffect(() => {
    if (!continueRequest) return
    setContinueRequest(null)
    const meta = store.get(sessionMetaMapAtom).get(continueRequest.sessionId)
    const title = continueRequest.title?.trim() || meta?.name?.trim() || t('threads.continueChat.untitled')
    setChatToProject({ kind: 'continue', sessionId: continueRequest.sessionId, title, projects: projects.filter(p => !p.config.archivedAt).map(p => ({ id: p.config.id, name: p.config.name })) })
  }, [continueRequest, setContinueRequest, store, projects, t])

  // Terminal toggle (Ctrl+`) - the focused session's terminal panel
  useAction('view.toggleTerminal', () => {
    if (effectiveSessionId) toggleTerminalDock({ sessionId: effectiveSessionId })
  }, { enabled: () => !!effectiveSessionId && !isAutoCompact && terminalAvailable && (!terminalSwitchedOff || terminalDockSessions.has(effectiveSessionId)) })

  // The status bar along the bottom of the window (desktop)
  const showStatusBar = statusBarVisible && !isAutoCompact
  useAction('view.toggleStatusBar', () => setStatusBarVisible(visible => !visible), {
    enabled: () => !isAutoCompact,
  })

  // Panel focus navigation (CMD+SHIFT+[ / ])
  const focusNextPanel = useSetAtom(focusNextPanelAtom)
  const focusPrevPanel = useSetAtom(focusPrevPanelAtom)
  useAction('panel.focusNext', focusNextPanel, { enabled: () => panelCount > 1 })
  useAction('panel.focusPrev', focusPrevPanel, { enabled: () => panelCount > 1 })

  // Move the focused panel within the stack (also in each panel's menu)
  const movePanel = useSetAtom(movePanelAtom)
  const focusedPanelIdForMove = useAtomValue(focusedPanelIdAtom)
  useAction('panel.moveLeft', () => {
    if (focusedPanelIdForMove) movePanel({ id: focusedPanelIdForMove, direction: -1 })
  }, { enabled: () => panelCount > 1 }, [focusedPanelIdForMove, movePanel])
  useAction('panel.moveRight', () => {
    if (focusedPanelIdForMove) movePanel({ id: focusedPanelIdForMove, direction: 1 })
  }, { enabled: () => panelCount > 1 }, [focusedPanelIdForMove, movePanel])

  // Sidebar / editor side (View menu, Settings → Appearance)
  useAction('view.toggleSidebarPosition', () => toggleSidebarPosition())
  useAction('view.toggleEditorPosition', () => toggleEditorPosition())

  // New chat
  useAction('app.newChat', () => handleNewChat())
  useAction('app.newChatInPanel', () => handleNewChat(true))

  // Settings
  useAction('app.settings', onOpenSettings)

  // Keyboard shortcuts
  useAction('app.keyboardShortcuts', onOpenKeyboardShortcuts)

  // Output panel (MCP and hook logs)
  useAction('app.output', () => navigate(routes.view.settings('output')))

  // New window
  useAction('app.newWindow', () => window.electronAPI.menuNewWindow())

  // Quit (note: also handled by native menu on macOS)
  useAction('app.quit', () => window.electronAPI.menuQuit())

  // History navigation
  useAction('nav.goBack', goBack)
  useAction('nav.goForward', goForward)

  // History navigation (arrow key alternatives)
  useAction('nav.goBackAlt', goBack)
  useAction('nav.goForwardAlt', goForward)

  // ART-30 #263: Ctrl+] opens the artifact made or changed last, beside the chat on screen (else
  // in the viewer); the search palette's Alt+Enter opens one there too
  const allArtifacts = useAtomValue(artifactsAtom)
  const openArtifactBeside = useOpenArtifactBeside(isAutoCompact)
  useAction('artifacts.openLatest', () => {
    const latest = latestArtifact(allArtifacts)
    if (!latest) return
    // From Settings too: the pop-up closes so the artifact shows
    setSettingsModalPage(null)
    openArtifactBeside({ id: latest.id })
  })

  // Search match navigation (CMD+G next, CMD+SHIFT+G prev)
  useAction('chat.nextSearchMatch', () => chatDisplayRef.current?.goToNextMatch(), {
    enabled: () => searchActive && (chatMatchInfo.count ?? 0) > 0
  })
  useAction('chat.prevSearchMatch', () => chatDisplayRef.current?.goToPrevMatch(), {
    enabled: () => searchActive && (chatMatchInfo.count ?? 0) > 0
  })

  // Source Control pane of the open session (same key as the title bar's branch button)
  useAction('view.toggleSourceControl', () => {
    if (effectiveSessionId) toggleSourceControlDock({ sessionId: effectiveSessionId })
  }, {
    enabled: () => !isAutoCompact && showTitleBarActions && !!effectiveSessionId
  })

  // Multi-root sessions (E2-10): add a folder to the focused session, or see its folders
  useAction('chat.addFolderToSession', () => {
    if (effectiveSessionId) openSessionFolders({ sessionId: effectiveSessionId, pickFolder: true })
  }, { enabled: () => !!effectiveSessionId })
  useAction('chat.sessionFolders', () => {
    if (effectiveSessionId) openSessionFolders({ sessionId: effectiveSessionId })
  }, { enabled: () => !!effectiveSessionId })

  // ESC to stop processing - requires double-press within 1 second
  // First press shows warning overlay, second press interrupts
  // In multi-panel, targets the focused panel's session
  useAction('chat.stopProcessing', () => {
    if (effectiveSessionId) {
      const meta = sessionMetaMap.get(effectiveSessionId)
      if (meta?.isProcessing) {
        // handleEscapePress returns true on second press (within timeout)
        const shouldInterrupt = handleEscapePress()
        if (shouldInterrupt) {
          window.electronAPI.cancelProcessing(effectiveSessionId, false).catch(err => {
            console.error('[AppShell] Failed to cancel processing:', err)
          })
        }
      }
    }
  }, {
    // Only active when no overlay is open and session is processing
    // Overlays (dialogs, menus, popovers, etc.) should handle their own Escape
    enabled: () => {
      if (hasOpenOverlay()) return false
      if (!effectiveSessionId) return false
      const meta = sessionMetaMap.get(effectiveSessionId)
      return meta?.isProcessing ?? false
    }
  }, [effectiveSessionId, handleEscapePress])

  // Theme toggle (CMD+SHIFT+A)
  useAction('app.toggleTheme', () => setMode(resolvedMode === 'dark' ? 'light' : 'dark'))

  // Global paste listener for file attachments
  // Fires when Cmd+V is pressed anywhere in the app (not just textarea)
  React.useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (peekAppHost()?.workspaceMenu?.visibility?.isActive() === false) return
      // Skip if a dialog or menu is open
      if (document.querySelector('[role="dialog"], [role="menu"]')) {
        return
      }

      // Skip if there are no files in the clipboard
      const files = e.clipboardData?.files
      if (!files || files.length === 0) return

      // Skip if the active element is an input/textarea/contenteditable (let it handle paste directly)
      const activeElement = document.activeElement as HTMLElement | null
      if (
        activeElement?.tagName === 'TEXTAREA' ||
        activeElement?.tagName === 'INPUT' ||
        activeElement?.isContentEditable
      ) {
        return
      }

      // Prevent default paste behavior
      e.preventDefault()

      // Dispatch custom event for FreeFormInput to handle (target focused session only)
      const filesArray = Array.from(files)
      const targetSessionId = focusedSessionId ?? session.selected
      if (!targetSessionId) return
      window.dispatchEvent(new CustomEvent('craft:paste-files', {
        detail: { files: filesArray, sessionId: targetSessionId }
      }))
    }

    document.addEventListener('paste', handleGlobalPaste)
    return () => document.removeEventListener('paste', handleGlobalPaste)
  }, [focusedSessionId, session.selected])

  // Resize effect for sidebar, session list, browser host lane, and metadata right sidebar.
  React.useEffect(() => {
    if (!isResizing) return

    // Widths grow away from the sidebar's edge: from the shell's left, or (sidebar on the right) its right
    const shellRight = shellRef.current?.getBoundingClientRect().right ?? window.innerWidth
    const fromEdge = (clientX: number) => sidebarOnRight ? shellRight - clientX : clientX

    const handleMouseMove = (e: MouseEvent) => {
      if (isResizing === 'sidebar') {
        // On the left the grab sits past the gap (the sidebar's scrollbar is in it): the width is
        // measured to the grab's middle, so taking hold of it does not move the edge
        const grabInset = sidebarOnRight ? 0 : PANEL_GAP + PANEL_SASH_HALF_HIT_WIDTH
        const newWidth = Math.min(Math.max(fromEdge(e.clientX) - grabInset, minSidebarWidth), maxSidebarWidth)
        setSidebarWidth(newWidth)
        if (resizeHandleRef.current) {
          const rect = resizeHandleRef.current.getBoundingClientRect()
          setSidebarHandleY(e.clientY - rect.top)
        }
      } else if (isResizing === 'session-list') {
        const offset = displayedSidebarWidth
        const newWidth = Math.min(Math.max(fromEdge(e.clientX) - offset, 240), 480)
        setSessionListWidth(newWidth)
        if (sessionListHandleRef.current) {
          const rect = sessionListHandleRef.current.getBoundingClientRect()
          setSessionListHandleY(e.clientY - rect.top)
        }
      }
    }

    const handleMouseUp = () => {
      if (isResizing === 'sidebar') {
        storage.set(storage.KEYS.sidebarWidth, sidebarWidth)
        setSidebarHandleY(null)
      } else if (isResizing === 'session-list') {
        storage.set(storage.KEYS.sessionListWidth, sessionListWidth)
        setSessionListHandleY(null)
      }
      setIsResizing(null)
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [
    isResizing,
    sidebarWidth,
    displayedSidebarWidth,
    sessionListWidth,
    isSidebarVisible,
    sidebarOnRight,
    minSidebarWidth,
    maxSidebarWidth,
  ])

  // Spring transition config - shared between sidebar and header
  // Critical damping (no bounce): damping = 2 * sqrt(stiffness * mass)
  const springTransition = {
    type: "spring" as const,
    stiffness: 600,
    damping: 49,
  }

  // Use session metadata from Jotai atom (lightweight, no messages)
  // This prevents closures from retaining full message arrays
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const setSessionMetaMap = useSetAtom(sessionMetaMapAtom)

  const waitingFor = useWaitingFor(contextValue)
  const hasPendingPrompt = React.useCallback((sessionId: string) => waitingFor(sessionId) !== null, [waitingFor])

  // Workspace-level unread indicators (needed for workspace selectors across all workspaces)
  const [workspaceUnreadMap, setWorkspaceUnreadMap] = useState<Record<string, boolean>>({})

  // Reload skills when active session's workingDirectory changes (for project-level skills)
  // Skills are loaded from: global (~/.nexgile-opencode/skills/ and ~/.agents/skills/), workspace, and the folder ({workingDirectory}/.nexgile/skills/ and .agents/skills/)
  const selectedChat = session.selected ? sessionMetaMap.get(session.selected) : undefined
  // Without a chat the Toolkit and the settings show the folder of the chat or workstream that was open last, and after
  // a reload, or at an address opened directly, the one that new chats start in; the Specs navigator below has its own rule for that
  const openWorkstreamSlug = isProjectsNavigation(navState) && navState.details?.type === 'project' ? navState.details.projectSlug : null
  const openWorkstreamFolder = openWorkstreamSlug ? projects.find(p => p.config.slug === openWorkstreamSlug)?.config.workingDirectory : undefined
  const lastFolder = useLastFolder(activeWorkspaceId, selectedChat?.workspaceId === activeWorkspaceId ? selectedChat?.workingDirectory : openWorkstreamFolder)
  const activeSessionWorkingDirectory = resolveToolkitFolder({ chat: selectedChat, lastFolder, startFolder })
  // The settings' pages (MCP servers, the marketplaces) ask the server about the folder of this chat
  const setActiveSessionId = useSetAtom(activeSessionIdAtom)
  useEffect(() => { setActiveSessionId(session.selected) }, [session.selected, setActiveSessionId])
  const readSkills = React.useCallback(async (workspaceId: string, isCurrent: () => boolean) => {
    const loaded = await window.electronAPI.getSkills(workspaceId, activeSessionWorkingDirectory)
    if (isCurrent()) setSkills(loaded || [])
  }, [activeSessionWorkingDirectory])
  const skillsFailed = React.useCallback((err: unknown) => { console.error('[Chat] Failed to load skills:', err) }, [])
  const refreshSkills = useKeptRead(activeWorkspaceId, readSkills, skillsFailed)
  // The pushed list has no project skills: with a session folder, read them again with it
  // (a marketplace install into the project, SKL-03, must show up). Trusting the folder, or no longer trusting it,
  // turns its skills on or off, so the open chat's @ menu has to hear of that too
  React.useEffect(() => {
    if (!activeWorkspaceId || !activeSessionWorkingDirectory) return
    const offSkills = window.electronAPI.onSkillsChanged((workspaceId) => {
      if (workspaceId !== activeWorkspaceId) return
      void refreshSkills()
    })
    const offTrust = window.electronAPI.onTrustChanged?.(() => { void refreshSkills() })
    return () => { offSkills(); offTrust?.() }
  }, [activeWorkspaceId, activeSessionWorkingDirectory, refreshSkills])

  // Hook trust (MSH-15): review or revoke the focused chat's project hooks from the command palette
  const [hookReviewOpen, setHookReviewOpen] = useState(false)
  useAction('hooks.reviewWorkspaceHooks', () => setHookReviewOpen(true), { enabled: () => !!activeWorkspaceId })
  useAction('hooks.revokeApproval', () => {
    if (!activeWorkspaceId) return
    window.electronAPI.revokeHookApprovals(activeWorkspaceId, activeSessionWorkingDirectory)
      .then(() => toast.success(t('hooks.review.revokedToast')))
      .catch((error) => toast.error(t('hooks.review.failed'), { description: error instanceof Error ? error.message : String(error) }))
  }, { enabled: () => !!activeWorkspaceId })

  // Specs of the focused chat's project, for the composer's # menu (specsAtom)
  useSpecs(activeWorkspaceId, selectedChat?.workingDirectory)
  // The Specs navigator keeps a folder of its own: the one picked in the panel, else the focused
  // chat's, else the last chat folder seen (QA: a chat without a folder emptied the panel)
  // (it remembers that folder for the workspace, so a chat of the workspace just left does not count)
  const specsFolder = useSpecsFolder(activeWorkspaceId, selectedChat?.workspaceId === activeWorkspaceId ? selectedChat?.workingDirectory : undefined)
  const specsWorkingDirectory = specsFolder.folder
  const specsState = useSpecsList(isSpecsNavigation(navState) ? activeWorkspaceId : null, specsWorkingDirectory)
  // A remembered folder that is gone (a finished thread's): follow the chat again, instead of showing the default
  // folder's specs under its name, and say so for one picked in the panel
  const specsFolderSource = specsFolder.source
  const goneSpecsFolder = (specsFolderSource === 'chosen' || specsFolderSource === 'lastChat') && specsState.missingFolder === specsFolder.folder ? specsFolder.folder : undefined
  const forgetSpecsFolder = specsFolder.forget
  useEffect(() => {
    if (!goneSpecsFolder) return
    if (specsFolderSource === 'chosen') toast.error(t('specs.folder.gone', { folder: folderName(goneSpecsFolder) }))
    forgetSpecsFolder()
  }, [goneSpecsFolder, specsFolderSource, forgetSpecsFolder, t])
  const specActions = useSpecActions(activeWorkspaceId, specsWorkingDirectory)
  const specsRecentFolders = React.useMemo(() => {
    if (!isSpecsNavigation(navState) || !activeWorkspaceId) return []
    const fromSessions = [...sessionMetaMap.values()]
      .filter(meta => meta.workspaceId === activeWorkspaceId && meta.workingDirectory)
      .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
      .map(meta => meta.workingDirectory!)
    return normalizeRecentWorkingDirs([...getRecentWorkingDirs(activeWorkspaceId), ...fromSessions], 8)
  }, [navState, activeWorkspaceId, sessionMetaMap])
  const handleBrowseSpecsFolder = React.useCallback(async () => {
    const picked = await window.electronAPI.openFolderDialog()
    if (picked) specsFolder.choose(picked)
  }, [specsFolder])
  const [newSpecOpen, setNewSpecOpen] = useState(false)

  // Filter session metadata by active workspace
  // Also exclude hidden sessions (mini-agent sessions) from all counts and lists
  const workspaceSessionMetas = useMemo(() => {
    const metas = Array.from(sessionMetaMap.values())
    if (!activeWorkspaceId) return metas.filter(isListedChat)
    return metas.filter(s => isListedChat(s) && s.workspaceId === activeWorkspaceId)
  }, [sessionMetaMap, activeWorkspaceId])

  // Active sessions exclude archived - use this for all counts and filters except archived view
  const activeSessionMetas = useMemo(() => {
    return workspaceSessionMetas.filter(s => !s.isArchived)
  }, [workspaceSessionMetas])

  // Search opens a thread's chat in its workstream's thread pane, any other session as a chat
  const sessionProjectIdOf = useCallback((sessionId: string) => sessionMetaMap.get(sessionId)?.projectId, [sessionMetaMap])
  const openSessionFromSearch = useOpenSessionInWorkstream({ workspaceId: activeWorkspaceId, projects, threadsEnabled, projectIdOf: sessionProjectIdOf })

  const refreshWorkspaceUnreadMap = useCallback(async () => {
    try {
      const summary = await window.electronAPI.getUnreadSummary()
      const next: Record<string, boolean> = {}

      for (const workspace of workspaces) {
        next[workspace.id] = !!summary.hasUnreadByWorkspace[workspace.id]
      }

      setWorkspaceUnreadMap(next)
    } catch (error) {
      console.error('[AppShell] Failed to refresh workspace unread indicators:', error)
    }
  }, [workspaces])

  // Initial + workspace-list refresh
  useEffect(() => {
    void refreshWorkspaceUnreadMap()
  }, [refreshWorkspaceUnreadMap])

  // Keep active workspace unread indicator in sync with live metadata updates
  useEffect(() => {
    if (!activeWorkspaceId) return
    const activeHasUnread = activeSessionMetas.some((session) => !!session.hasUnread)
    setWorkspaceUnreadMap((prev) => ({ ...prev, [activeWorkspaceId]: activeHasUnread }))
  }, [activeWorkspaceId, activeSessionMetas])

  // Keep cross-workspace indicators in sync with global unread updates from main process
  useEffect(() => {
    const cleanup = window.electronAPI.onUnreadSummaryChanged((summary) => {
      const next: Record<string, boolean> = {}
      for (const workspace of workspaces) {
        next[workspace.id] = !!summary.hasUnreadByWorkspace[workspace.id]
      }
      setWorkspaceUnreadMap(next)
    })

    return cleanup
  }, [workspaces])

  // Count sessions by todo state (scoped to workspace)
  const isMetaDone = (s: SessionMeta) => s.sessionStatus === 'done' || s.sessionStatus === 'cancelled'
  const flaggedCount = activeSessionMetas.filter(s => s.isFlagged).length
  const archivedCount = workspaceSessionMetas.filter(s => s.isArchived).length

  // Compute session counts per label (cumulative: parent includes descendants).
  // Flatten the tree for iteration, use the tree for descendant lookups.
  // Uses activeSessionMetas to exclude archived sessions from counts.
  const labelCounts = useMemo(() => {
    const allLabels = flattenLabels(labelConfigs)
    const counts: Record<string, number> = {}
    for (const label of allLabels) {
      // Direct count: sessions explicitly tagged with this label (handles valued entries like "priority::3")
      const directCount = activeSessionMetas.filter(
        s => s.labels?.some(l => extractLabelId(l) === label.id)
      ).length
      counts[label.id] = directCount
    }
    // Add descendant counts to parents (cumulative)
    for (const label of allLabels) {
      const descendants = getDescendantIds(labelConfigs, label.id)
      if (descendants.length > 0) {
        const descendantCount = activeSessionMetas.filter(
          s => s.labels?.some(l => descendants.includes(extractLabelId(l)))
        ).length
        counts[label.id] = (counts[label.id] || 0) + descendantCount
      }
    }
    return counts
  }, [activeSessionMetas, labelConfigs])

  // Count sessions by individual todo state (dynamic based on effectiveSessionStatuses)
  // Uses activeSessionMetas to exclude archived sessions from counts.
  const sessionStatusCounts = useMemo(() => {
    const counts: Record<SessionStatusId, number> = {}
    // Initialize counts for all dynamic statuses
    for (const state of effectiveSessionStatuses) {
      counts[state.id] = 0
    }
    // Count sessions
    for (const s of activeSessionMetas) {
      const state = (s.sessionStatus || 'todo') as SessionStatusId
      // Increment count (initialize to 0 if status not in effectiveSessionStatuses yet)
      counts[state] = (counts[state] || 0) + 1
    }
    return counts
  }, [activeSessionMetas, effectiveSessionStatuses])

  // Count sources by type for the Sources dropdown subcategories
  const sourceTypeCounts = useMemo(() => {
    const counts = { api: 0, mcp: 0, local: 0 }
    for (const source of sources) {
      const t = source.config.type
      if (t === 'api' || t === 'mcp' || t === 'local') {
        counts[t]++
      }
    }
    return counts
  }, [sources])

  // Count automations by type for the Automations dropdown subcategories
  const automationTypeCounts = useMemo(() => {
    const counts = { scheduled: 0, event: 0, agentic: 0 }
    for (const automation of automations) {
      if (automation.event === 'SchedulerTick') counts.scheduled++
      else if ((APP_EVENTS as string[]).includes(automation.event)) counts.event++
      else if ((AGENT_EVENTS as string[]).includes(automation.event)) counts.agentic++
    }
    return counts
  }, [automations])

  // Filter session metadata based on sidebar mode and chat filter
  const filteredSessionMetas = useMemo(() => {
    // When in sources mode, return empty (no sessions to show)
    if (!sessionFilter) {
      return []
    }

    let result: SessionMeta[]

    switch (sessionFilter.kind) {
      case 'allSessions':
        // "All Sessions" - shows active (non-archived) sessions
        result = activeSessionMetas
        break
      case 'flagged':
        result = activeSessionMetas.filter(s => s.isFlagged)
        break
      case 'archived':
        // Archived view shows only archived sessions
        result = workspaceSessionMetas.filter(s => s.isArchived)
        break
      case 'state':
        // Filter by specific todo state (excludes archived)
        result = activeSessionMetas.filter(s => (s.sessionStatus || 'todo') === sessionFilter.stateId)
        break
      case 'label': {
        // Shared predicate (handles '__all__', descendant labels, and the optional
        // project scope) — the same implementation the session list filters with,
        // so the two stay aligned by construction.
        result = activeSessionMetas.filter(s => matchesLabelFilter(s, sessionFilter, labelConfigs))
        break
      }
      case 'view': {
        // Filter by view: __all__ shows any session matched by any view,
        // otherwise filter to the specific view (excludes archived)
        result = activeSessionMetas.filter(s => {
          const matched = evaluateViews(s)
          if (sessionFilter.viewId === '__all__') {
            return matched.length > 0
          }
          return matched.some(v => v.id === sessionFilter.viewId)
        })
        break
      }
      default:
        result = activeSessionMetas
    }

    // Apply secondary filters (status + labels, AND-ed together) in ALL views.
    // These layer on top of the primary sessionFilter to allow further narrowing.
    // Each filter supports include/exclude modes:
    //   - Includes: if any exist, only matching items pass
    //   - Excludes: matching items are removed (applied after includes)
    if (listFilter.size > 0) {
      const statusIncludes = new Set<SessionStatusId>()
      const statusExcludes = new Set<SessionStatusId>()
      for (const [id, mode] of listFilter) {
        if (mode === 'include') statusIncludes.add(id)
        else statusExcludes.add(id)
      }
      if (statusIncludes.size > 0) {
        result = result.filter(s => statusIncludes.has((s.sessionStatus || 'todo') as SessionStatusId))
      }
      if (statusExcludes.size > 0) {
        result = result.filter(s => !statusExcludes.has((s.sessionStatus || 'todo') as SessionStatusId))
      }
    }
    // Filter by labels — supports include/exclude with descendant expansion
    if (labelFilter.size > 0) {
      const labelIncludes = new Set<string>()
      const labelExcludes = new Set<string>()
      for (const [id, mode] of labelFilter) {
        // Expand to include descendant label IDs
        const ids = [id, ...getDescendantIds(labelConfigs, id)]
        for (const expandedId of ids) {
          if (mode === 'include') labelIncludes.add(expandedId)
          else labelExcludes.add(expandedId)
        }
      }
      if (labelIncludes.size > 0) {
        result = result.filter(s =>
          s.labels?.some(l => labelIncludes.has(extractLabelId(l)))
        )
      }
      if (labelExcludes.size > 0) {
        result = result.filter(s =>
          !s.labels?.some(l => labelExcludes.has(extractLabelId(l)))
        )
      }
    }
    // Filter by project — supports include/exclude on session.projectId
    if (projectFilter.size > 0) {
      const projectIncludes = new Set<string>()
      const projectExcludes = new Set<string>()
      for (const [id, mode] of projectFilter) {
        if (mode === 'include') projectIncludes.add(id)
        else projectExcludes.add(id)
      }
      if (projectIncludes.size > 0) {
        result = result.filter(s => {
          const pid = (s as { projectId?: string }).projectId
          return pid !== undefined && projectIncludes.has(pid)
        })
      }
      if (projectExcludes.size > 0) {
        result = result.filter(s => {
          const pid = (s as { projectId?: string }).projectId
          return pid === undefined || !projectExcludes.has(pid)
        })
      }
    }

    return result
  }, [workspaceSessionMetas, activeSessionMetas, sessionFilter, listFilter, labelFilter, projectFilter, labelConfigs])

  // Derive "pinned" (non-removable) filters from the current sessionFilter path.
  // These represent filters that are implicit in the current deeplink/route and
  // should be displayed as fixed chips in the filter bar that users cannot remove.
  const pinnedFilters = useMemo(() => {
    if (!sessionFilter) return { pinnedStatusId: null as string | null, pinnedLabelId: null as string | null, pinnedFlagged: false }
    switch (sessionFilter.kind) {
      case 'state':
        return { pinnedStatusId: sessionFilter.stateId, pinnedLabelId: null, pinnedFlagged: false }
      case 'label':
        // Don't pin the __all__ pseudo-label — that just means "any label"
        return { pinnedStatusId: null, pinnedLabelId: sessionFilter.labelId !== '__all__' ? sessionFilter.labelId : null, pinnedFlagged: false }
      case 'flagged':
        return { pinnedStatusId: null, pinnedLabelId: null, pinnedFlagged: true }
      default:
        return { pinnedStatusId: null, pinnedLabelId: null, pinnedFlagged: false }
    }
  }, [sessionFilter])

  // Ensure session messages are loaded when selected
  React.useEffect(() => {
    if (session.selected) {
      ensureMessagesLoaded(session.selected)
    }
  }, [session.selected, ensureMessagesLoaded])

  // Wrap delete handler to clear selection when deleting the currently selected session
  // This prevents stale state during re-renders that could cause crashes
  const handleDeleteSession = useCallback(async (sessionId: string, skipConfirmation?: boolean): Promise<boolean> => {
    // Clear selection first if this is the selected session
    if (session.selected === sessionId) {
      setSession({ selected: null })
    }
    return onDeleteSession(sessionId, skipConfirmation)
  }, [session.selected, setSession, onDeleteSession])

  // Extend context value with local overrides (wrapped onDeleteSession, sources, skills, labels, enabledModes, rightSidebarOpenButton, effectiveSessionStatuses)
  const appShellContextValue = React.useMemo<AppShellContextType>(() => ({
    ...contextValue,
    onDeleteSession: handleDeleteSession,
    enabledSources: sources,
    skills,
    chatStarters,
    activeSessionWorkingDirectory,
    specsWorkingDirectory,
    labels: displayLabelConfigs,
    onSessionLabelsChange: handleSessionLabelsChange,
    projectMenuOptions,
    onSetSessionProjects: handleSetSessionProjects,
    enabledModes,
    sessionStatuses: effectiveSessionStatuses,
    onSessionSourcesChange: handleSessionSourcesChange,
    onJumpToTaskSessions: handleJumpToTaskSessions,
    onAddProject: mayAddProject ? () => { if (activeWorkspaceId) setCreateProjectDialogOpen(true) } : undefined,
    rightSidebarButton: null,
    isCompactMode: isAutoCompact,
    // Search state for ChatDisplay highlighting
    sessionListSearchQuery: searchActive ? searchQuery : undefined,
    isSearchModeActive: searchActive,
    chatDisplayRef,
    onChatMatchInfoChange: handleChatMatchInfoChange,
    onTestAutomation: mayTestAutomations ? handleTestAutomation : undefined,
    onToggleAutomation: mayChangeAutomations ? handleToggleAutomation : undefined,
    onDuplicateAutomation: mayChangeAutomations ? handleDuplicateAutomation : undefined,
    onDeleteAutomation: mayChangeAutomations ? handleDeleteAutomation : undefined,
    automationTestResults,
    getAutomationHistory,
    onReplayAutomation: mayReplayAutomations ? handleReplayAutomation : undefined,
  }), [contextValue, handleDeleteSession, sources, skills, chatStarters, activeSessionWorkingDirectory, specsWorkingDirectory, displayLabelConfigs, handleSessionLabelsChange, projectMenuOptions, handleSetSessionProjects, enabledModes, effectiveSessionStatuses, handleSessionSourcesChange, handleJumpToTaskSessions, activeWorkspaceId, isAutoCompact, searchActive, searchQuery, handleChatMatchInfoChange, handleTestAutomation, handleToggleAutomation, handleDuplicateAutomation, handleDeleteAutomation, automationTestResults, getAutomationHistory, handleReplayAutomation, mayAddProject, mayTestAutomations, mayChangeAutomations, mayReplayAutomations])

  // Persist expanded folders to localStorage (workspace-scoped)
  React.useEffect(() => {
    if (!activeWorkspaceId) return
    storage.set(storage.KEYS.expandedFolders, [...expandedFolders], activeWorkspaceId)
  }, [expandedFolders, activeWorkspaceId])

  // Persist sidebar visibility to localStorage
  React.useEffect(() => {
    storage.set(storage.KEYS.sidebarVisible, keptSidebarVisible)
  }, [keptSidebarVisible])

  // Persist focus mode state to localStorage
  React.useEffect(() => {
    storage.set(storage.KEYS.focusModeEnabled, isSidebarAndNavigatorHidden)
  }, [isSidebarAndNavigatorHidden])

  // Listen for focus mode toggle from menu (View → Focus Mode)
  React.useEffect(() => {
    const cleanup = window.electronAPI.onMenuToggleFocusMode?.(() => {
      setAnimateShellLayout(false)
      setIsSidebarAndNavigatorHidden(v => !v)
    })
    return cleanup
  }, [])

  // Listen for the sidebar / editor side toggles from the native menu (View)
  React.useEffect(() => {
    const offSidebar = window.electronAPI.onMenuToggleSidebarPosition?.(() => toggleSidebarPosition())
    const offEditor = window.electronAPI.onMenuToggleEditorPosition?.(() => toggleEditorPosition())
    return () => {
      offSidebar?.()
      offEditor?.()
    }
  }, [toggleSidebarPosition, toggleEditorPosition])

  // Listen for sidebar toggle from menu (View → Toggle Sidebar)
  React.useEffect(() => {
    const cleanup = window.electronAPI.onMenuToggleSidebar?.(() => {
      setAnimateShellLayout(false)
      handleToggleSidebar()
    })
    return cleanup
  }, [handleToggleSidebar])

  // Persist per-view filter map to localStorage (workspace-scoped)
  React.useEffect(() => {
    if (!activeWorkspaceId) return
    storage.set(storage.KEYS.viewFilters, viewFiltersMap, activeWorkspaceId)
  }, [viewFiltersMap, activeWorkspaceId])

  // Persist sidebar section collapsed states (workspace-scoped)
  React.useEffect(() => {
    if (!activeWorkspaceId) return
    storage.set(storage.KEYS.collapsedSidebarItems, [...collapsedItems], activeWorkspaceId)
  }, [collapsedItems, activeWorkspaceId])

  const handleAllSessionsClick = useCallback(() => {
    navigate(routes.view.allSessions())
  }, [])

  const handleFlaggedClick = useCallback(() => {
    navigate(routes.view.flagged())
  }, [])

  const handleArchivedClick = useCallback(() => {
    navigate(routes.view.archived())
  }, [])

  // Handler for individual todo state views
  const handleSessionStatusClick = useCallback((stateId: SessionStatusId) => {
    navigate(routes.view.state(stateId))
  }, [])

  // Handler for label filter views (hierarchical — includes descendant labels)
  const handleLabelClick = useCallback((labelId: string) => {
    navigate(routes.view.label(labelId))
  }, [])

  const handleViewClick = useCallback((viewId: string) => {
    navigate(routes.view.view(viewId))
  }, [])

  // DnD handler: reorder statuses (flat list drag-and-drop)
  // Sets optimistic order immediately for instant UI feedback, then fires IPC.
  const handleStatusReorder = useCallback((orderedIds: string[]) => {
    if (!activeWorkspaceId) return
    setOptimisticStatusOrder(orderedIds)
    window.electronAPI.reorderStatuses(activeWorkspaceId, orderedIds)
  }, [activeWorkspaceId])

  // Handler for sources view (all sources)
  const handleSourcesClick = useCallback(() => {
    navigate(routes.view.sources())
  }, [])

  // Handlers for source type filter views (subcategories in Sources dropdown)
  const handleSourcesApiClick = useCallback(() => {
    navigate(routes.view.sourcesApi())
  }, [])

  const handleSourcesMcpClick = useCallback(() => {
    navigate(routes.view.sourcesMcp())
  }, [])

  const handleSourcesLocalClick = useCallback(() => {
    navigate(routes.view.sourcesLocal())
  }, [])

  // Handler for skills view
  const handleSkillsClick = useCallback(() => {
    navigate(routes.view.skills())
  }, [])

  // Handler for specs view
  const handleSpecsClick = useCallback(() => {
    navigate(routes.view.specs())
  }, [])
  // Handler for steering view
  const handleSteeringClick = useCallback(() => {
    navigate(routes.view.steering())
  }, [])

  // Handlers for automations view
  const handleAutomationsClick = useCallback(() => {
    navigate(routes.view.automations())
  }, [])

  // Handler for hooks view
  const handleHooksClick = useCallback(() => {
    navigate(routes.view.hooks())
  }, [])

  // Handler for projects view
  const handleProjectsClick = useCallback(() => {
    navigate(routes.view.projects())
  }, [])

  // Handler for the Artifacts gallery (ART-27 #260; it replaced the Pages home)
  const handleArtifactsClick = useCallback(() => {
    navigate(routes.view.artifacts())
  }, [])

  // Work items (HND-03): shown while the workspace has the Nexgile Cloud source (signed in or signed out since), on a
  // host that has the channels (the web app is the cloud itself)
  const canListWorkItems = isMethodAvailable('listWorkItems')
  const showWorkItems = canListWorkItems && sources.some(source => source.config.slug === NEXGILE_SPECS_SOURCE_SLUG)
  const handleWorkItemsClick = useCallback(() => {
    navigate(routes.view.workItems())
  }, [])

  const handleAutomationsScheduledClick = useCallback(() => {
    navigate(routes.view.automationsScheduled())
  }, [])

  const handleAutomationsEventClick = useCallback(() => {
    navigate(routes.view.automationsEvent())
  }, [])

  const handleAutomationsAgenticClick = useCallback(() => {
    navigate(routes.view.automationsAgentic())
  }, [])

  // Handler for settings view. With no arg → bare `settings` route (navigator-only
  // in compact mode, App fallback on desktop). With an arg → `settings/<subpage>`.
  const handleSettingsClick = useCallback((subpage?: SettingsSubpage) => {
    // Desktop: the Settings modal; compact: the full-page settings route
    if (!isAutoCompact) {
      setSettingsModalPage(subpage ?? 'app')
      return
    }
    navigate(routes.view.settings(subpage))
  }, [isAutoCompact])

  // A settings page that sends the person elsewhere (a file in the editor, a new chat) closes the modal
  useEffect(() => {
    const close = () => setSettingsModalPage(null)
    window.addEventListener('craft:close-settings', close)
    return () => window.removeEventListener('craft:close-settings', close)
  }, [])

  // Desktop: anything that routes to Settings (app menu, shortcuts, links between settings pages,
  // a restored URL) opens the modal instead, and the view underneath goes back to where it was.
  // One redirect per visit: navState can change identity before the back navigation lands.
  const settingsRedirectPendingRef = useRef(false)
  useEffect(() => {
    if (isAutoCompact || !isSettingsNavigation(navState)) {
      settingsRedirectPendingRef.current = false
      return
    }
    setSettingsModalPage(navState.subpage ?? 'app')
    const redirect = settingsRedirect({ isCompact: isAutoCompact, isOnSettings: true, isRestored, redirected: settingsRedirectPendingRef.current, canGoBack })
    if (!redirect) return
    settingsRedirectPendingRef.current = true
    if (redirect === 'back') goBack()
    else navigate(routes.view.allSessions(), { replace: true })
  }, [isAutoCompact, navState, isRestored, canGoBack, goBack])

  // Handler for What's New overlay
  const handleWhatsNewClick = useCallback(async () => {
    const content = await window.electronAPI.getReleaseNotes()
    setReleaseNotesContent(content)
    setShowWhatsNew(true)
    setHasUnseenReleaseNotes(false)
    // Update last seen version
    const latestVersion = await window.electronAPI.getLatestReleaseVersion()
    if (latestVersion) {
      storage.set(storage.KEYS.whatsNewLastSeenVersion, latestVersion)
    }
  }, [])

  // The in-task update notice ("Updated to …") opens What's New through a window event
  useEffect(() => {
    const open = () => { void handleWhatsNewClick() }
    window.addEventListener(OPEN_WHATS_NEW_EVENT, open)
    return () => window.removeEventListener(OPEN_WHATS_NEW_EVENT, open)
  }, [handleWhatsNewClick])

  // ============================================================================
  // EDIT POPOVER STATE
  // ============================================================================
  // State to control which EditPopover is open (triggered from context menus).
  // We use controlled popovers instead of deep links so the user can type
  // their request in the popover UI before opening a new chat window.
  // add-source variants: add-source (generic), add-source-api, add-source-mcp, add-source-local
  const [editPopoverOpen, setEditPopoverOpen] = useState<'statuses' | 'labels' | 'views' | 'add-source' | 'add-source-api' | 'add-source-mcp' | 'add-source-local' | 'add-skill' | 'add-label' | 'add-automation' | 'add-project' | null>(null)

  // Stores the Y position of the last right-clicked sidebar item so the EditPopover
  // appears near it rather than at a fixed location. Updated synchronously before
  // the setTimeout that opens the popover, ensuring the ref is set before render.
  const editPopoverAnchorY = useRef<number>(120)
  // Tracks which label was right-clicked when opening label EditPopovers,
  // so the agent knows the target for commands like "make this red" or "add below this"
  const editLabelTargetId = useRef<string | undefined>(undefined)

  // Stores the trigger element (button) so we can keep it highlighted while the
  // EditPopover is open (after Radix removes data-state="open" on context menu close).
  const editPopoverTriggerRef = useRef<Element | null>(null)

  // Captures the bounding rect of the currently-open context menu trigger (the button).
  // Radix sets data-state="open" on the button (via ContextMenuTrigger asChild)
  // while the menu is visible, so we can locate it in the DOM at click time.
  const captureContextMenuPosition = useCallback(() => {
    const trigger = document.querySelector('.group\\/section > [data-state="open"]')
    if (trigger) {
      const rect = trigger.getBoundingClientRect()
      editPopoverAnchorY.current = rect.top
      editPopoverTriggerRef.current = trigger
    }
  }, [])

  // Sync data-edit-active attribute on the trigger element with EditPopover open state.
  // This keeps the sidebar item visually highlighted while the popover is shown,
  // since Radix's data-state="open" disappears when the context menu closes.
  useEffect(() => {
    const el = editPopoverTriggerRef.current
    if (!el) return
    if (editPopoverOpen) {
      el.setAttribute('data-edit-active', 'true')
    } else {
      el.removeAttribute('data-edit-active')
      editPopoverTriggerRef.current = null
    }
  }, [editPopoverOpen])

  // Handler for "Configure Statuses" context menu action
  // Opens the EditPopover for status configuration
  // Uses setTimeout to delay opening until after context menu closes,
  // preventing the popover from immediately closing due to focus shift
  const openConfigureStatuses = useCallback(() => {
    captureContextMenuPosition()
    setTimeout(() => setEditPopoverOpen('statuses'), 50)
  }, [captureContextMenuPosition])

  // Handler for "Configure Labels" context menu action
  // Opens the EditPopover for label configuration, storing which label was right-clicked
  const openConfigureLabels = useCallback((labelId?: string) => {
    editLabelTargetId.current = labelId
    captureContextMenuPosition()
    setTimeout(() => setEditPopoverOpen('labels'), 50)
  }, [captureContextMenuPosition])

  // Handler for "Edit Views" context menu action
  // Opens the EditPopover for view configuration
  const openConfigureViews = useCallback(() => {
    captureContextMenuPosition()
    setTimeout(() => setEditPopoverOpen('views'), 50)
  }, [captureContextMenuPosition])

  // Handler for "Delete View" context menu action
  // Removes the view from config by filtering it out and saving
  const handleDeleteView = useCallback(async (viewId: string) => {
    if (!activeWorkspace?.id) return
    try {
      const updated = viewConfigs.filter(v => v.id !== viewId)
      await window.electronAPI.saveViews(activeWorkspace.id, updated)
    } catch (err) {
      console.error('[AppShell] Failed to delete view:', err)
    }
  }, [activeWorkspace?.id, viewConfigs])

  // Handler for "Add New Label" context menu action
  // Opens the EditPopover with 'add-label' context, storing which label was right-clicked
  // so the agent knows to add the new label relative to it
  const handleAddLabel = useCallback((parentId?: string) => {
    editLabelTargetId.current = parentId
    captureContextMenuPosition()
    setTimeout(() => setEditPopoverOpen('add-label'), 50)
  }, [captureContextMenuPosition])

  // Handler for "Delete Label" context menu action
  // Deletes the label and all its descendants, stripping from sessions
  const handleDeleteLabel = useCallback(async (labelId: string) => {
    if (!activeWorkspace?.id || !await confirmDelete('label', getLabelDisplayName(labelConfigs, labelId))) return
    try {
      await window.electronAPI.deleteLabel(activeWorkspace.id, labelId)
    } catch (err) {
      console.error('[AppShell] Failed to delete label:', err)
    }
  }, [activeWorkspace?.id, labelConfigs])

  // Handler for "Add Source" context menu action
  // Opens the EditPopover for adding a new source
  // Optional sourceType param allows filter-aware context (from subcategory menus or filtered views)
  const openAddSource = useCallback((sourceType?: 'api' | 'mcp' | 'local') => {
    captureContextMenuPosition()
    const key = sourceType ? `add-source-${sourceType}` as const : 'add-source' as const
    setTimeout(() => setEditPopoverOpen(key), 50)
  }, [captureContextMenuPosition])

  // Handler for "Add Skill" context menu action
  // Opens the EditPopover for adding a new skill
  const openAddSkill = useCallback(() => {
    captureContextMenuPosition()
    setTimeout(() => setEditPopoverOpen('add-skill'), 50)
  }, [captureContextMenuPosition])

  // Handler for "Add Automation" context menu action
  // Opens the EditPopover for adding a new automation
  const openAddAutomation = useCallback(() => {
    captureContextMenuPosition()
    setTimeout(() => setEditPopoverOpen('add-automation'), 50)
  }, [captureContextMenuPosition])

  // Handler for "Add Project" context menu action — creates a project directly
  // Open the "Create Project" dialog so the user can provide a name up front.
  // The previous flow auto-created with the default name and produced ugly
  // permanent slugs (new-project, new-project-1, …).
  const openAddProject = useCallback(() => {
    if (!activeWorkspace?.id) return
    setCreateProjectDialogOpen(true)
  }, [activeWorkspace?.id])
  // The New project form creates the project itself (PRJ-01); open what it made.
  const handleProjectCreated = useCallback((project: { slug: string }) => {
    setCreateProjectDialogOpen(false)
    setResumeProjectDraft(false)
    // While Threads is on, a new project opens on its chat (THR-02), as in the Coding Agent.
    if (threadsEnabled) setProjectTabRequest({ projectSlug: project.slug, tab: 'chat' })
    navigate(routes.view.projects(project.slug))
  }, [navigate, threadsEnabled, setProjectTabRequest])
  // Projects page → a draft's Resume opens the form on that draft.
  const [newProjectRequest, setNewProjectRequest] = useAtom(newProjectRequestAtom)
  useEffect(() => {
    if (!newProjectRequest) return
    setNewProjectRequest(null)
    if (!activeWorkspace?.id) return
    setResumeProjectDraft(newProjectRequest.resume)
    setCreateProjectDialogOpen(true)
  }, [newProjectRequest, setNewProjectRequest, activeWorkspace?.id])

  /**
   * Resolve the "inherit sole active filter" rule for new sessions. Only
   * include-mode filters are candidates — an excluded status/label/project must
   * never be inherited (#970). See resolveInheritedFilterParams.
   */
  const newChatLabelFilter = useMemo(() => withoutTaskLabels(labelFilter, labelConfigs), [labelFilter, labelConfigs])
  const resolveInheritedNewSessionParams = useCallback(
    () => resolveInheritedFilterParams(listFilter, newChatLabelFilter, projectFilter),
    [listFilter, newChatLabelFilter, projectFilter]
  )

  /**
   * Puts the focus in a new chat's box: 50 ms after the chat was asked for, as before, then until the chat is made and
   * its box has the focus, at most 3 s after it is made. In a browser the chat is made over the network and its screen
   * can mount after those 50 ms (WEB-12). Only while the focus is where it was, where this put it, or nowhere: a
   * person who moved on keeps their place.
   */
  const focusNewChat = useCallback((navigated: void | Promise<void>) => {
    const before = document.activeElement
    let placed: Element | null = null
    const place = () => {
      focusZone('chat', { intent: 'programmatic' })
      placed = document.activeElement
    }
    const movedOn = () => {
      const now = document.activeElement
      return !(now === null || now === document.body || now === before || now === placed)
    }
    setTimeout(place, 50)
    void Promise.resolve(navigated).then(() => {
      const until = Date.now() + 3_000
      let tries = 0
      const check = () => {
        if (movedOn()) return
        // At most a few times: each focusZone re-renders what reads the focus state
        if (!zoneHasDOMFocus('chat') && tries++ < 5) place()
        if (Date.now() < until) setTimeout(check, 100)
      }
      setTimeout(check, 50)
    })
  }, [focusZone, zoneHasDOMFocus])

  // Create a new chat and select it
  const handleNewChat = useCallback((newPanel: boolean = false) => {
    if (!activeWorkspace && !peekAppHost()?.workspaceMenu) return

    // Exit search mode and switch to All Sessions
    setSearchActive(false)
    setSearchQuery('')

    // Inherit sole-active filter into the new session when unambiguous.
    if (!activeWorkspace) return void navigate(routes.action.newSession())
    const inherited = resolveInheritedNewSessionParams()
    if (newChatLabelFilter !== labelFilter) setLabelFilter(newChatLabelFilter)

    // Delegate to NavigationContext which handles session creation, then focus the chat input
    focusNewChat(navigate(
      routes.action.newSession(inherited ?? undefined),
      newPanel ? { newPanel: true, targetLaneId: 'main' } : undefined
    ))
  }, [activeWorkspace, focusNewChat, labelFilter, navigate, newChatLabelFilter, resolveInheritedNewSessionParams, setLabelFilter])

  // Create a brand new dedicated browser window and focus it.
  // Intentionally unbound: this action should always create a NEW window.
  const handleNewBrowserWindow = useCallback(async () => {
    try {
      const instanceId = await window.electronAPI.browserPane.create({
        show: true,
      })
      await window.electronAPI.browserPane.focus(instanceId)
    } catch (error) {
      console.error('[Chat] Failed to create browser window:', error)
      toast.error(t('toast.failedToCreateBrowser'), { description: error instanceof Error ? error.message : undefined })
    }
  }, [])

  // Delete Source - simplified since agents system is removed
  const handleDeleteSource = useCallback(async (sourceSlug: string) => {
    if (!activeWorkspace) return
    // An MCP server is named a server, never a "source" (MCP-12)
    const deleted = sources.find(source => source.config.slug === sourceSlug)?.config
    const isMcpServer = deleted?.type === 'mcp'
    if (!await confirmDelete(isMcpServer ? 'server' : 'source', deleted?.name ?? sourceSlug)) return
    try {
      await window.electronAPI.deleteSource(activeWorkspace.id, sourceSlug)
      toast.success(t(isMcpServer ? 'toast.deletedServer' : 'toast.deletedSource'))
      leaveDeleted('source', sourceSlug)
    } catch (error) {
      console.error('[Chat] Failed to delete source:', error)
      toast.error(t(isMcpServer ? 'toast.failedToDeleteServer' : 'toast.failedToDeleteSource'))
    }
  }, [activeWorkspace, sources, leaveDeleted])

  // Delete Skill
  const handleDeleteSkill = useCallback(async (skillSlug: string) => {
    if (!activeWorkspace || !await confirmDelete('skill', skills.find(skill => skill.slug === skillSlug)?.metadata.name ?? skillSlug)) return
    try {
      await window.electronAPI.deleteSkill(activeWorkspace.id, skillSlug)
      toast.success(t('toast.deletedSkill', { slug: skillSlug }))
      leaveDeleted('skill', skillSlug)
    } catch (error) {
      console.error('[Chat] Failed to delete skill:', error)
      toast.error(t('toast.failedToDeleteSkill'), { description: error instanceof Error ? error.message : undefined })
    }
  }, [activeWorkspace, skills, leaveDeleted])

  // Respond to menu bar "New Chat" trigger
  const menuTriggerRef = useRef(menuNewChatTrigger)
  useEffect(() => {
    // Skip initial render
    if (menuTriggerRef.current === menuNewChatTrigger) return
    menuTriggerRef.current = menuNewChatTrigger
    handleNewChat()
  }, [menuNewChatTrigger, handleNewChat])

  // Unified sidebar items: nav buttons only (agents system removed)
  type SidebarItem = {
    id: string
    type: 'nav'
    action?: () => void
  }

  // Keyboard order mirrors the sidebar: primary navigation, the history rows of expanded groups
  // (the same layout SidebarHistory renders), then Settings. Customize / More open their menu.
  const sidebarHistoryLayout = React.useMemo(
    () => buildHistory(activeSessionMetas, projects, historyBuildOptions(t, historyView, effectiveSessionStatuses, threadsEnabled)),
    [activeSessionMetas, projects, t, historyView, effectiveSessionStatuses, threadsEnabled],
  )
  const unifiedSidebarItems = React.useMemo((): SidebarItem[] => {
    const clickItem = (id: string) => () => sidebarItemRefs.current.get(id)?.click()
    const result: SidebarItem[] = [
      { id: 'nav:new', type: 'nav', action: () => handleNewChat() },
      { id: 'nav:search', type: 'nav', action: () => setSearchPaletteOpen(true) },
      { id: 'nav:projects', type: 'nav', action: handleProjectsClick },
      { id: 'nav:artifacts', type: 'nav', action: handleArtifactsClick },
      ...(allWork ? [{ id: 'nav:all-work', type: 'nav' as const, action: () => allWork.open() }] : []),
      ...(showWorkItems ? [{ id: 'nav:work-items', type: 'nav' as const, action: handleWorkItemsClick }] : []),
      ...(hasOverviews ? [{ id: 'nav:overviews', type: 'nav' as const, action: clickItem('nav:overviews') }] : []),
      { id: 'nav:customize', type: 'nav', action: clickItem('nav:customize') },
      { id: 'nav:more', type: 'nav', action: clickItem('nav:more') },
    ]
    if (!isSidebarVisible) {
      result.push({ id: 'nav:settings', type: 'nav', action: () => handleSettingsClick() })
      return result
    }
    const { pinnedProjects, pinnedSessions, groups } = sidebarHistoryLayout
    const pushSession = (sessionId: string) =>
      result.push({ id: historySessionItemId(sessionId), type: 'nav', action: () => navigate(routes.view.allSessions(sessionId)) })
    if (isExpanded(HISTORY_PINNED_GROUP)) {
      for (const p of pinnedProjects) {
        result.push({ id: historyProjectItemId(p.config.slug), type: 'nav', action: () => navigate(routes.view.projects(p.config.slug)) })
      }
      for (const s of pinnedSessions) pushSession(s.id)
    }
    for (const group of groups) {
      if (!isExpanded(group.id)) continue
      for (const s of group.rows) pushSession(s.id)
    }
    result.push({ id: 'nav:settings', type: 'nav', action: () => handleSettingsClick() })
    return result
  }, [handleNewChat, handleProjectsClick, handleArtifactsClick, allWork, hasOverviews, showWorkItems, handleWorkItemsClick, sidebarHistoryLayout, isExpanded, handleSettingsClick, isSidebarVisible])

  // Toggle folder expanded state
  const handleToggleFolder = React.useCallback((path: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }, [])

  // Get props for any sidebar item (unified roving tabindex pattern)
  const getSidebarItemProps = React.useCallback((id: string) => ({
    tabIndex: focusedSidebarItemId === id ? 0 : -1,
    'data-focused': focusedSidebarItemId === id,
    ref: (el: HTMLElement | null) => {
      if (el) {
        sidebarItemRefs.current.set(id, el)
      } else {
        sidebarItemRefs.current.delete(id)
      }
    },
  }), [focusedSidebarItemId])

  // Unified sidebar keyboard navigation
  const handleSidebarKeyDown = React.useCallback((e: React.KeyboardEvent) => {
    if (!sidebarFocused || unifiedSidebarItems.length === 0) return

    const currentIndex = unifiedSidebarItems.findIndex(item => item.id === focusedSidebarItemId)
    const currentItem = currentIndex >= 0 ? unifiedSidebarItems[currentIndex] : null

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault()
        const nextIndex = currentIndex < unifiedSidebarItems.length - 1 ? currentIndex + 1 : 0
        const nextItem = unifiedSidebarItems[nextIndex]
        setFocusedSidebarItemId(nextItem.id)
        sidebarItemRefs.current.get(nextItem.id)?.focus()
        break
      }
      case 'ArrowUp': {
        e.preventDefault()
        const prevIndex = currentIndex > 0 ? currentIndex - 1 : unifiedSidebarItems.length - 1
        const prevItem = unifiedSidebarItems[prevIndex]
        setFocusedSidebarItemId(prevItem.id)
        sidebarItemRefs.current.get(prevItem.id)?.focus()
        break
      }
      case 'ArrowLeft': {
        e.preventDefault()
        // At boundary - do nothing (Left doesn't change zones from sidebar)
        break
      }
      case 'ArrowRight': {
        e.preventDefault()
        // Move to next zone (navigator) - keyboard navigation
        focusZone('navigator', { intent: 'keyboard' })
        break
      }
      case 'Enter':
      case ' ': {
        e.preventDefault()
        if (currentItem?.type === 'nav' && currentItem.action) {
          currentItem.action()
        }
        break
      }
      case 'Home': {
        e.preventDefault()
        if (unifiedSidebarItems.length > 0) {
          const firstItem = unifiedSidebarItems[0]
          setFocusedSidebarItemId(firstItem.id)
          sidebarItemRefs.current.get(firstItem.id)?.focus()
        }
        break
      }
      case 'End': {
        e.preventDefault()
        if (unifiedSidebarItems.length > 0) {
          const lastItem = unifiedSidebarItems[unifiedSidebarItems.length - 1]
          setFocusedSidebarItemId(lastItem.id)
          sidebarItemRefs.current.get(lastItem.id)?.focus()
        }
        break
      }
    }
  }, [sidebarFocused, unifiedSidebarItems, focusedSidebarItemId, focusZone])

  // Focus sidebar item when a person goes to the sidebar zone. Its entries change with every change of the data (a setting, a
  // thread that reports): that moves the focus only within the sidebar, and takes it from no dialog, menu or composer.
  React.useEffect(() => {
    if (sidebarFocused && unifiedSidebarItems.length > 0) {
      // Set focused item if not already set
      const isThere = unifiedSidebarItems.some(item => item.id === focusedSidebarItemId)
      const itemId = isThere ? focusedSidebarItemId! : unifiedSidebarItems[0].id
      if (itemId !== focusedSidebarItemId) {
        setFocusedSidebarItemId(itemId)
      }
      const { activeElement } = document
      const wentWithItsEntry = !isThere && focusedSidebarItemId !== null && activeElement === document.body
      if (!sidebarTakesFocus && !wentWithItsEntry && !sidebarRef.current?.contains(activeElement)) return
      // Actually focus the DOM element
      requestAnimationFrame(() => {
        sidebarItemRefs.current.get(itemId)?.focus()
      })
    }
  }, [sidebarFocused, sidebarTakesFocus, sidebarRef, focusedSidebarItemId, unifiedSidebarItems])

  // Get title based on navigation state
  const listTitle = React.useMemo(() => {
    // Sources navigator
    // NAM-04: the MCP kind of source is "MCP Servers"; API and local sources stay "Sources"
    if (isSourcesNavigation(navState)) {
      return navState.filter?.kind === 'type' && navState.filter.sourceType === 'mcp'
        ? t("sidebar.mcps")
        : t("sidebar.sources")
    }

    // Skills navigator
    if (isSkillsNavigation(navState)) {
      return t("sidebar.allSkills")
    }

    // Specs navigator
    if (isSpecsNavigation(navState)) {
      return t("specs.title")
    }
    // Steering navigator
    if (isSteeringNavigation(navState)) {
      return t("sidebar.steering")
    }

    // Projects navigator
    if (isProjectsNavigation(navState)) {
      return t("sidebar.allProjects")
    }

    // Hooks navigator
    if (isHooksNavigation(navState)) {
      return t("sidebar.hooks")
    }

    // Pages navigator
    if (isPagesNavigation(navState)) {
      return t("sidebar.allPages")
    }

    // Artifacts navigator
    if (isArtifactsNavigation(navState)) {
      return t("sidebar.artifacts")
    }

    // Automations navigator
    if (isAutomationsNavigation(navState)) {
      if (!automationFilter) return t("sidebar.allAutomations")
      switch (automationFilter.automationType) {
        case 'scheduled': return t("sidebar.scheduled")
        case 'event': return t("sidebar.eventBased")
        case 'agentic': return t("sidebar.agentic")
        default: return t("sidebar.allAutomations")
      }
    }

    // Settings navigator
    if (isSettingsNavigation(navState)) return t("sidebar.settings")

    // Sessions navigator - use sessionFilter
    if (!sessionFilter) return t("sidebar.allSessions")

    switch (sessionFilter.kind) {
      case 'flagged':
        return t("sidebar.flagged")
      case 'archived':
        return t("sidebar.archived")
      case 'state': {
        const state = effectiveSessionStatuses.find(s => s.id === sessionFilter.stateId)
        return state ? t(`status.${state.id}`, state.label) : t("sidebar.allSessions")
      }
      case 'label':
        return sessionFilter.labelId === '__all__' ? t("sidebar.labels") : getLabelDisplayName(labelConfigs, sessionFilter.labelId)
      case 'view':
        return sessionFilter.viewId === '__all__' ? t("sidebar.views") : viewConfigs.find(v => v.id === sessionFilter.viewId)?.name || t("sidebar.views")
      default:
        return t("sidebar.allSessions")
    }
  }, [navState, t, sessionFilter, automationFilter, labelConfigs, viewConfigs, effectiveSessionStatuses])

  // === Sidebar (desktop): primary navigation rows, session history, footer ===
  const searchHotkey = useActionLabel('app.search').hotkey
  const nextWorkHotkey = useActionLabel('work.next').hotkey
  // "New" is highlighted while a fresh (message-less) session is the one showing
  const selectedSessionMeta = effectiveSessionId ? sessionMetaMap.get(effectiveSessionId) : undefined
  const isNewSessionShowing = isSessionsNavigation(navState) && !!selectedSessionMeta && (selectedSessionMeta.messageCount ?? 0) === 0

  const customizeActions = {
    onSources: handleSourcesClick,
    onSkills: handleSkillsClick,
    onSpecs: handleSpecsClick,
    onAutomations: handleAutomationsClick,
    onHooks: handleHooksClick,
    onSteering: handleSteeringClick,
  }
  const moreActions = {
    hasUnseenReleaseNotes,
    onPinned: handleFlaggedClick,
    onArchived: handleArchivedClick,
    onBoard: () => navigate(routes.view.board()),
    onWorkflows: workflowsEnabled ? () => navigate(routes.view.workflows()) : undefined,
    onWhatsNew: canShowReleaseNotes ? handleWhatsNewClick : undefined,
    onSendFeedback: canSendFeedback ? () => setFeedbackDialogOpen(true) : undefined,
    onOutput: canOpenOutput ? () => navigate(routes.view.settings('output')) : undefined,
  }

  const sidebarNavRows: SidebarNavRow[] = [
    {
      id: 'nav:search',
      title: t("sidebar.search"),
      icon: <Search />,
      hotkey: searchHotkey,
      onClick: () => setSearchPaletteOpen(true),
    },
    ...(allWork ? [{
      id: 'nav:all-work',
      title: t("allWork.title"),
      icon: <Inbox />,
      count: allWork.waiting,
      countLabel: t("allWork.waiting", { count: allWork.waiting }),
      hotkey: nextWorkHotkey,
      active: isAllWorkView,
      dataTutorial: "all-work-nav",
      onClick: () => allWork.open(),
    }] : []),
    {
      id: 'nav:projects',
      title: t("sidebar.projects"),
      icon: <FolderKanban />,
      active: isProjectsNavigation(navState) && !navState.details,
      onClick: handleProjectsClick,
    },
    {
      id: 'nav:artifacts',
      title: t("sidebar.artifacts"),
      icon: <Layers />,
      active: isArtifactsNavigation(navState) && !navState.details,
      onClick: handleArtifactsClick,
    },
    ...(showWorkItems ? [{
      id: 'nav:work-items',
      title: t("specs.workItems.list.title"),
      icon: <ListTodo />,
      active: isWorkItemsView,
      onClick: handleWorkItemsClick,
    }] : []),
    ...(hasOverviews ? [{
      id: 'nav:overviews',
      title: t("sidebar.overviews"),
      icon: <Telescope />,
      dataTutorial: "overviews-nav",
      menu: <PlaceItems places={overviews} />,
    }] : []),
    {
      id: 'nav:customize',
      title: t("sidebar.customize"),
      icon: <Briefcase />,
      active: isCustomizeView,
      dataTutorial: "sources-nav",
      menu: (
        <SidebarCustomizeMenu {...customizeActions} />
      ),
    },
    {
      id: 'nav:more',
      title: t("sidebar.more"),
      icon: <MoreHorizontal />,
      active: (isSessionsNavigation(navState) && !!sessionFilter && sessionFilter.kind !== 'allSessions') || isWorkflowsView,
      menu: (
        <SidebarMoreMenu
          hasWorkspace={!noWorkspace}
          sessionStatuses={effectiveSessionStatuses}
          labelTree={labelTree}
          onStatus={handleSessionStatusClick}
          onLabel={handleLabelClick}
          onKeyboardShortcuts={onOpenKeyboardShortcuts}
          {...moreActions}
        />
      ),
    },
  ]

  // EVR-2: a phone has no sidebar, so its rows stand in the menu of the bar at the top. Without a keyboard there is nothing to say about its shortcuts.
  // It shows one thing at a time: a list opens as the list, not as its first entry.
  const openList = (route: Route) => () => navigate(route, { skipAutoSelect: true })
  const { views: moreViews, app: moreApp } = morePlaces(t, { ...moreActions, onPinned: openList(routes.view.flagged()), onArchived: openList(routes.view.archived()) })
  const phonePlaces: MenuPlace[] = [
    { id: 'chats', title: t("sidebar.allSessions"), icon: <MessagesSquare />, open: openList(routes.view.allSessions()) },
    ...sidebarNavRows.filter(row => !row.menu).map(({ id, title, icon, onClick }) => ({ id: id.replace('nav:', ''), title, icon, open: () => onClick?.() })),
    ...(hasOverviews ? [{ id: 'overviews', title: t("sidebar.overviews"), icon: <Telescope />, places: overviews }] : []),
    { id: 'customize', title: t("sidebar.customize"), icon: <Briefcase />, places: customizePlaces(t, { ...customizeActions, onSources: openList(routes.view.sources()), onSkills: openList(routes.view.skills()) }) },
    { id: 'more', title: t("sidebar.more"), icon: <MoreHorizontal />, places: [...moreViews, ...moreApp] },
  ]

  const setHistoryView = useCallback((view: HistoryViewOptions) => {
    setHistoryViewState(view)
    storage.set(storage.KEYS.historyView, view, activeWorkspaceId ?? undefined)
  }, [activeWorkspaceId])
  useEffect(() => {
    setHistoryViewState(storage.get(storage.KEYS.historyView, DEFAULT_HISTORY_VIEW, activeWorkspaceId ?? undefined))
  }, [activeWorkspaceId])

  const handleSetProjectPinned = useCallback(async (projectSlug: string, pinned: boolean) => {
    if (!activeWorkspaceId) return
    try {
      await window.electronAPI.updateProject(activeWorkspaceId, projectSlug, { pinnedAt: pinned ? hostNow() : null })
    } catch (err) {
      console.error('[AppShell] Failed to update project pin:', err)
      toast.error(t('toast.failedToUpdateProject'), { description: err instanceof Error ? err.message : undefined })
    }
  }, [activeWorkspaceId, t])

  const { archive: archiveProject, requestDelete: requestDeleteProject, deleteDialog: projectDeleteDialog } = useProjectActions(activeWorkspaceId, {
    // Deleted from the sidebar while its page is open: back to the Projects page
    onDeleted: (project, goFromHere) => {
      if (isProjectsNavigation(navState) && navState.details?.projectSlug === project.config.slug) goFromHere(routes.view.projects())
    },
  })
  const handleArchiveProject = useCallback((projectSlug: string) => {
    const project = projects.find(p => p.config.slug === projectSlug)
    if (project) void archiveProject(project)
  }, [projects, archiveProject])
  const handleDeleteProject = useCallback((projectSlug: string) => {
    const project = projects.find(p => p.config.slug === projectSlug)
    if (project) requestDeleteProject(project)
  }, [projects, requestDeleteProject])
  // Rename and Settings from a pinned project's menu: the project opens with them (its Settings tab while Threads is off)
  const setProjectRenameRequest = useSetAtom(projectRenameRequestAtom)
  const setProjectSettingsOpen = useSetAtom(projectSettingsOpenAtom)
  const handleRenameProject = useCallback((projectSlug: string) => {
    navigate(routes.view.projects(projectSlug))
    if (threadsEnabled) setProjectRenameRequest(projectSlug)
    else setProjectTabRequest({ projectSlug, tab: 'settings' })
  }, [threadsEnabled, setProjectRenameRequest, setProjectTabRequest])
  const handleOpenProjectSettings = useCallback((projectSlug: string) => {
    navigate(routes.view.projects(projectSlug))
    if (threadsEnabled) setProjectSettingsOpen({ projectSlug, section: 'general' })
    else setProjectTabRequest({ projectSlug, tab: 'settings' })
  }, [threadsEnabled, setProjectSettingsOpen, setProjectTabRequest])

  // Archiving takes a session out of the sidebar at once: say where it went, with a way back, as the session list does
  const { handleArchiveWithToast, handleUnarchiveWithToast } = useSessionActions({
    onArchive: onArchiveSession,
    onUnarchive: onUnarchiveSession,
    onDelete: handleDeleteSession,
  })
  const historyActions = useMemo<HistorySessionActions>(() => ({
    sessionStatuses: effectiveSessionStatuses,
    labels: displayLabelConfigs,
    projects: projectMenuOptions,
    onRename: (sessionId, currentTitle) => setHistoryRename({ sessionId, name: currentTitle }),
    onFlag: onFlagSession,
    onUnflag: onUnflagSession,
    onArchive: handleArchiveWithToast,
    onUnarchive: handleUnarchiveWithToast,
    onMarkRead: onMarkSessionRead,
    onMarkUnread: onMarkSessionUnread,
    onSessionStatusChange,
    onOpenInNewWindow: (sessionId) => {
      if (activeWorkspaceId) window.electronAPI.openSessionInNewWindow(activeWorkspaceId, sessionId)
    },
    onDelete: (sessionId) => { void handleDeleteSession(sessionId) },
    onLabelsChange: handleSessionLabelsChange,
    onSetProjectId: handleSessionProjectChange,
  }), [effectiveSessionStatuses, displayLabelConfigs, projectMenuOptions, onFlagSession, onUnflagSession, handleArchiveWithToast, handleUnarchiveWithToast, onMarkSessionRead, onMarkSessionUnread, onSessionStatusChange, activeWorkspaceId, handleDeleteSession, handleSessionLabelsChange, handleSessionProjectChange])

  const ChatHistory = !activeWorkspaceId && peekAppHost()?.workspaceMenu?.ChatHistory
  const sidebarHistory = ChatHistory ? <ChatHistory /> : (
    <SidebarHistory
      sessions={activeSessionMetas}
      projects={projects}
      selectedSessionId={isSessionsNavigation(navState) ? effectiveSessionId ?? null : null}
      selectedProjectSlug={isProjectsNavigation(navState) ? navState.details?.projectSlug ?? null : null}
      hasPendingPrompt={hasPendingPrompt}
      isExpanded={isExpanded}
      toggleExpanded={toggleExpanded}
      onSelectSession={(sessionId) => navigate(routes.view.allSessions(sessionId))}
      onSelectProject={(projectSlug) => navigate(routes.view.projects(projectSlug))}
      onSetProjectPinned={handleSetProjectPinned}
      onArchiveProject={mayArchiveProjects ? handleArchiveProject : undefined}
      onRenameProject={handleRenameProject}
      onOpenProjectSettings={handleOpenProjectSettings}
      onDeleteProject={mayDeleteProjects ? handleDeleteProject : undefined}
      actions={historyActions}
      view={historyView}
      onViewChange={setHistoryView}
      onNewSessionIn={(params) => focusNewChat(navigate(routes.action.newSession(params)))}
      onNewProject={mayAddProject ? () => { if (activeWorkspaceId) setCreateProjectDialogOpen(true) } : undefined}
      onMarkAllRead={onMarkAllSessionsRead}
      onViewAll={() => {
        setAllSessionsListOpen(true)
        navigate(routes.view.allSessions(effectiveSessionId ?? undefined))
      }}
      getItemProps={getSidebarItemProps}
    />
  )

  return (
    <AppShellProvider value={appShellContextValue}>
        {/* === TOP BAR === (compact only — on desktop the sidebar's first row and the panel
            headers run to the window top and act as the title bar) */}
        {isAutoCompact ? (
        <TopBar
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          onSelectWorkspace={onSelectWorkspace}
          workspaceUnreadMap={workspaceUnreadMap}
          onWorkspaceCreated={() => onRefreshWorkspaces?.()}
          onWorkspaceRemoved={() => onRefreshWorkspaces?.()}
          activeSessionId={effectiveSessionId}
          onNewChat={() => handleNewChat()}
          onNewWindow={() => window.electronAPI.menuNewWindow()}
          onOpenSettings={onOpenSettings}
          onOpenSettingsSubpage={handleSettingsClick}
          onOpenKeyboardShortcuts={onOpenKeyboardShortcuts}
          onOpenStoredUserPreferences={onOpenStoredUserPreferences}
          onBack={goBack}
          onForward={goForward}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onToggleSidebar={handleToggleSidebarFromPointer}
          onToggleFocusMode={handleToggleFocusModeFromPointer}
          onAddSessionPanel={() => handleNewChat(true)}
          onAddBrowserPanel={() => { void handleNewBrowserWindow() }}
          isCompact={isAutoCompact}
          places={phonePlaces}
        />
        ) : null}

      {/* === OUTER LAYOUT: Unified Panel Stack (sidebar · list · panels · editor, in either order) === */}
      <div
        ref={shellRef}
        data-shell-desktop={isAutoCompact ? undefined : ""}
        data-sidebar-position={sidebarPosition}
        className="flex items-stretch relative"
        style={{
          height: showStatusBar ? `calc(100% - ${STATUS_BAR_HEIGHT}px)` : '100%',
          paddingRight: 0,
          paddingBottom: 0,
          paddingLeft: 0,
          gap: PANEL_GAP,
          ...(isAutoCompact ? {} : {
            // The panel scroller runs a few px past the window's right edge (its scrollbar gutter).
            // Clip that instead of letting it overflow into #root, which focus-into-view can then
            // scroll (a row focused in a sidebar on the right nudged the whole window left).
            overflowX: 'clip',
            // Trailing inset of the rightmost header: the window actions and caption buttons, plus
            // the floating sidebar toggle when the hidden sidebar belongs on the right
            '--titlebar-right-inset': `${titleBarTrailingInset}px`,
            // Leading inset of the leftmost header: the floating sidebar toggle (sidebar hidden on the
            // left), otherwise just the macOS traffic lights
            '--titlebar-left-inset': `${sidebarOnRight ? TITLE_BAR_STOPLIGHT_HEADER_INSET : TITLE_BAR_FLOATING_TOGGLE_INSET}px`,
          }),
        } as React.CSSProperties}
      >
        <PanelStackContainer
          sidebarSlot={
            <SidebarPane
              paneRef={sidebarRef}
              side={sidebarPosition}
              titleBar={
                <TitleBarNav
                  collapsed={!isSidebarVisible}
                  side={sidebarPosition}
                  appMenu={{
                    onNewChat: () => handleNewChat(),
                    onNewWindow: () => window.electronAPI.menuNewWindow(),
                    onOpenSettings,
                    onOpenSettingsSubpage: handleSettingsClick,
                    onOpenKeyboardShortcuts,
                    onOpenStoredUserPreferences,
                    onToggleSidebar: handleToggleSidebarFromPointer,
                    onToggleFocusMode: handleToggleFocusModeFromPointer,
                  }}
                  onToggleSidebar={handleToggleSidebarFromPointer}
                  onBack={goBack}
                  onForward={goForward}
                  canGoBack={canGoBack}
                  canGoForward={canGoForward}
                />
              }
              width={displayedSidebarWidth}
              collapsed={!isSidebarVisible}
              focused={sidebarFocused}
              onKeyDown={handleSidebarKeyDown}
              getItemProps={getSidebarItemProps}
              onNewSession={(openInNewWindow) => handleNewChat(openInNewWindow)}
              newSessionLabel={t("sidebar.new")}
              newSessionHotkey={newChatHotkey}
              newSessionActive={isNewSessionShowing}
              navRows={sidebarNavRows}
              history={sidebarHistory}
              workspaceSwitcher={
                <WorkspaceSwitcher
                  variant="sidebar"
                  isCollapsed={!isSidebarVisible}
                  workspaces={workspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  onSelect={onSelectWorkspace}
                  onWorkspaceCreated={() => onRefreshWorkspaces?.()}
                  onWorkspaceRemoved={() => onRefreshWorkspaces?.()}
                  workspaceUnreadMap={workspaceUnreadMap}
                />
              }
              onOpenSettings={() => handleSettingsClick()}
              settingsActive={settingsModalPage !== null || isSettingsNavigation(navState)}
              onSendFeedback={canSendFeedback ? () => setFeedbackDialogOpen(true) : undefined}
            />
          }
          sidebarWidth={effectiveSidebarAndNavigatorHidden ? 0 : displayedSidebarWidth}
          navigatorSlot={
            <div
              style={{ width: isAutoCompact ? '100%' : sessionListWidth }}
              className="h-full flex flex-col min-w-0 relative z-panel"
            >
            <PanelHeader
              title={listTitle}
              compensateForStoplight={shellLayout.leftmost === 'navigator' && leadingTitleBarInset}
              badge={automationFilter?.automationType === 'scheduled' ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="text-muted-foreground/50 cursor-default flex items-center titlebar-no-drag">
                      <Info className="h-3 w-3" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[220px]">
                    {t('appShell.schedulingRequiresYourMachineToBe')}
                  </TooltipContent>
                </Tooltip>
              ) : undefined}
              actions={
                <>
                  {/* "View all" list in the history view: closes back to the sidebar history */}
                  {!isAutoCompact && allSessionsListOpen && sessionFilter?.kind === 'allSessions' && (
                    <HeaderIconButton
                      icon={<X className="h-4 w-4" />}
                      tooltip={t("common.close")}
                      onClick={() => setAllSessionsListOpen(false)}
                    />
                  )}
                  {/* List ⇄ Board view switch (sessions mode, desktop widths only).
                      In board view the navigator is collapsed, so the board hosts its own copy. */}
                  {!isAutoCompact && isSessionsNavigation(navState) && (
                    <BoardListToggle
                      value="list"
                      onChange={view => {
                        if (view === 'board') navigate(routes.view.board())
                      }}
                    />
                  )}
                  {/* Filter dropdown - available in ALL chat views.
                      Shows user-added filters (removable) and pinned filters (non-removable, derived from route).
                      Pinned filters: state views pin a status, label views pin a label, flagged pins the flag. */}
                  {isSessionsNavigation(navState) && (
                    isAutoCompact ? (
                      <CompactSessionListFilter
                        listFilter={listFilter}
                        setListFilter={setListFilter}
                        labelFilter={labelFilter}
                        setLabelFilter={setLabelFilter}
                        pinnedFilters={pinnedFilters}
                        effectiveSessionStatuses={effectiveSessionStatuses}
                        displayLabelConfigs={displayLabelConfigs}
                        labelConfigs={labelConfigs}
                        chatGroupingMode={chatGroupingMode}
                        setChatGroupingMode={setChatGroupingMode}
                        isStateSubView={isStateSubView}
                        onOpenSearch={() => setSearchActive(true)}
                      />
                    ) : (
                    <SessionFilterMenu
                      key={activeWorkspaceId ?? undefined}
                      listFilter={listFilter}
                      setListFilter={setListFilter}
                      labelFilter={labelFilter}
                      setLabelFilter={setLabelFilter}
                      projectFilter={projectFilter}
                      setProjectFilter={setProjectFilter}
                      pinnedFilters={pinnedFilters}
                      effectiveSessionStatuses={effectiveSessionStatuses}
                      labelConfigs={labelConfigs}
                      displayLabelConfigs={displayLabelConfigs}
                      projectMenuOptions={projectMenuOptions}
                      isStateSubView={isStateSubView}
                      chatGroupingMode={chatGroupingMode}
                      setChatGroupingMode={setChatGroupingMode}
                      onOpenSearch={() => setSearchActive(true)}
                    />
                    )
                  )}
                  {/* MCP marketplace (MCP-01): on the All and MCP sources lists */}
                  {isSourcesNavigation(navState) && activeWorkspace && (!sourceFilter || (sourceFilter.kind === 'type' && sourceFilter.sourceType === 'mcp')) && (
                    <HeaderIconButton
                      icon={<Store className="h-4 w-4" />}
                      tooltip={t("mcpMarketplace.browseButton")}
                      aria-label={t("mcpMarketplace.browseButton")}
                      onClick={() => navigate(routes.view.settings('mcp-marketplace'))}
                    />
                  )}
                  {/* Add Source button (only for sources mode) - uses filter-aware edit config */}
                  {isSourcesNavigation(navState) && activeWorkspace && mayAddSource && (
                    <EditPopover
                      trigger={
                        <HeaderIconButton
                          icon={<Plus className="h-4 w-4" />}
                          tooltip={t("sidebarMenu.addSource")}
                          data-tutorial="add-source-button"
                        />
                      }
                      {...getEditConfig(
                        sourceFilter?.kind === 'type' ? `add-source-${sourceFilter.sourceType}` as EditContextKey : 'add-source',
                        activeWorkspace.rootPath
                      )}
                    />
                  )}
                  {/* Skills Marketplace (SKL-01) */}
                  {isSkillsNavigation(navState) && activeWorkspace && (
                    <HeaderIconButton
                      icon={<Store className="h-4 w-4" />}
                      tooltip={t("skillsMarketplace.browseButton")}
                      aria-label={t("skillsMarketplace.browseButton")}
                      onClick={() => navigate(routes.view.settings('skills-marketplace'))}
                    />
                  )}
                  {/* Add Skill button (only for skills mode) */}
                  {isSkillsNavigation(navState) && activeWorkspace && (
                    <EditPopover
                      trigger={
                        <HeaderIconButton
                          icon={<Plus className="h-4 w-4" />}
                          tooltip={t("sidebarMenu.addSkill")}
                          data-tutorial="add-skill-button"
                        />
                      }
                      {...getEditConfig('add-skill', activeWorkspace.rootPath)}
                    />
                  )}
                  {/* New Spec button (only for specs mode) */}
                  {isSpecsNavigation(navState) && activeWorkspace && mayCreateSpecs && (
                    <HeaderIconButton
                      icon={<Plus className="h-4 w-4" />}
                      tooltip={t("specs.newSpec")}
                      onClick={() => setNewSpecOpen(true)}
                    />
                  )}
                  {/* New steering file (only for steering mode) */}
                  {isSteeringNavigation(navState) && activeWorkspaceId && (
                    <>
                      <GenerateSteeringDocsButton workspaceId={activeWorkspaceId} workingDirectory={activeSessionWorkingDirectory} />
                      <NewSteeringFileButton workspaceId={activeWorkspaceId} workingDirectory={activeSessionWorkingDirectory} />
                    </>
                  )}
                  {/* Add Automation button (only for automations mode) */}
                  {isAutomationsNavigation(navState) && activeWorkspace && (
                    <EditPopover
                      trigger={
                        <HeaderIconButton
                          icon={<Plus className="h-4 w-4" />}
                          tooltip={t("sidebarMenu.addAutomation")}
                        />
                      }
                      {...getEditConfig('add-automation', activeWorkspace.rootPath)}
                    />
                  )}
                  {/* New Hook button (only for hooks mode) */}
                  {isHooksNavigation(navState) && activeWorkspaceId && (
                    <NewHookButton workspaceId={activeWorkspaceId} workingDirectory={activeSessionWorkingDirectory} />
                  )}
                  {/* Add Project button (only for projects mode) */}
                  {isProjectsNavigation(navState) && activeWorkspace && mayAddProject && (
                    <HeaderIconButton
                      icon={<Plus className="h-4 w-4" />}
                      tooltip={t("sidebarMenu.addProject")}
                      onClick={openAddProject}
                    />
                  )}
                  {/* Sources, Skills, Specs, Automations, Hooks, Steering: close back to the chats
                      (the last chat open, which All sessions selects again) */}
                  {!isAutoCompact && isCustomizeView && (
                    <HeaderIconButton
                      icon={<X className="h-4 w-4" />}
                      tooltip={t("common.close")}
                      data-testid="customize-close"
                      onClick={() => navigate(routes.view.allSessions())}
                    />
                  )}
                </>
              }
            />
            {/* Content: SessionList, SourcesListPanel, or SettingsNavigator based on navigation state */}
            {noWorkspace && isAutoCompact && !isSettingsNavigation(navState) && !(isSessionsNavigation(navState) && peekAppHost()?.workspaceMenu?.Composer) && (
              /* On a phone this column is the whole page: it says why there is nothing in it */
              <DetailEmptyState message={noWorkspace} />
            )}
            {isSourcesNavigation(navState) && !noWorkspace && (
              /* Sources List - filtered by type if sourceFilter is active */
              <SourcesListPanel
                sources={sources}
                sourceFilter={sourceFilter}
                workspaceRootPath={activeWorkspace?.rootPath}
                onDeleteSource={handleDeleteSource}
                onSourceClick={handleSourceSelect}
                selectedSourceSlug={isSourcesNavigation(navState) && navState.details ? navState.details.sourceSlug : null}
                localMcpEnabled={localMcpEnabled}
              />
            )}
            {isSkillsNavigation(navState) && activeWorkspaceId && (
              /* Skills List */
              <SkillsListPanel
                skills={skills}
                workspaceId={activeWorkspaceId}
                workspaceRootPath={activeWorkspace?.rootPath}
                onSkillClick={handleSkillSelect}
                onDeleteSkill={handleDeleteSkill}
                selectedSkillSlug={isSkillsNavigation(navState) && navState.details?.type === 'skill' ? navState.details.skillSlug : null}
              />
            )}
            {isSpecsNavigation(navState) && activeWorkspaceId && (
              /* Specs List */
              <SpecsListPanel
                specs={specsState.specs}
                projectRoot={specsState.projectRoot}
                specsDir={specsState.specsDir}
                isWorkspaceFolder={specsState.isWorkspaceFolder}
                folderSource={specsFolder.source}
                recentFolders={specsRecentFolders}
                onChooseFolder={specsFolder.choose}
                onBrowseFolder={() => void handleBrowseSpecsFolder()}
                selectedSpecName={navState.details?.type === 'spec' ? navState.details.specName : null}
                onSpecClick={(spec) => navigate(routes.view.specs(spec.name))}
                onNewSpec={mayCreateSpecs ? () => setNewSpecOpen(true) : undefined}
                onDeleteSpec={(spec) => {
                  const goFromHere = navigateFromHere()
                  void specActions.deleteSpec(spec.name).then((deleted) => {
                    if (deleted && navState.details?.type === 'spec' && navState.details.specName === spec.name) {
                      goFromHere(routes.view.specs())
                    }
                  })
                }}
                onOpenInEditor={(spec) => void specActions.openInEditor(spec.name)}
                onShowInFolder={(spec) => void specActions.showInFolder(spec.name)}
                canRevealLocally
              />
            )}
            {isSteeringNavigation(navState) && activeWorkspaceId && (
              /* Steering files (workspace + global) */
              <SteeringListPanel
                workspaceId={activeWorkspaceId}
                workingDirectory={activeSessionWorkingDirectory}
                selected={navState.details ? { scope: navState.details.scope, name: navState.details.name } : null}
              />
            )}
            {isProjectsNavigation(navState) && activeWorkspaceId && (
              /* Projects List */
              <ProjectsListPanel
                projects={projects}
                workspaceId={activeWorkspaceId}
                onProjectClick={(slug) => navigate(routes.view.projects(slug))}
                onAddProject={mayAddProject ? openAddProject : undefined}
                onJumpToSessions={handleJumpToProjectSessions}
                selectedProjectSlug={isProjectsNavigation(navState) ? navState.details?.projectSlug ?? null : null}
              />
            )}
            {isHooksNavigation(navState) && activeWorkspaceId && (
              /* Hooks List */
              <HooksListPanel
                workspaceId={activeWorkspaceId}
                workingDirectory={activeSessionWorkingDirectory}
                selected={navState.details ? { scope: navState.details.scope, hookId: navState.details.hookId } : null}
                onHookClick={(scope, hookId) => navigate(routes.view.hooks(scope, hookId))}
              />
            )}
            {isAutomationsNavigation(navState) && !noWorkspace && (
              /* Automations List - filtered by type if automationFilter is active */
              <AutomationsListPanel
                automations={automations}
                automationFilter={automationFilter ? { kind: AUTOMATION_TYPE_TO_FILTER_KIND[automationFilter.automationType] ?? 'all' } : undefined}
                onAutomationClick={handleAutomationSelect}
                onTestAutomation={mayTestAutomations ? handleTestAutomation : undefined}
                onToggleAutomation={mayChangeAutomations ? handleToggleAutomation : undefined}
                onDuplicateAutomation={mayChangeAutomations ? handleDuplicateAutomation : undefined}
                onDeleteAutomation={mayChangeAutomations ? handleDeleteAutomation : undefined}
                selectedAutomationId={isAutomationsNavigation(navState) && navState.details ? navState.details.automationId : null}
                workspaceRootPath={activeWorkspace?.rootPath}
              />
            )}
            {isSettingsNavigation(navState) && (
              /* Settings Navigator */
              <SettingsNavigator
                selectedSubpage={navState.subpage}
                onSelectSubpage={(subpage) => handleSettingsClick(subpage)}
              />
            )}
            {isSessionsNavigation(navState) && !(noWorkspace && isAutoCompact && !peekAppHost()?.workspaceMenu?.Composer) && (
              /* Sessions List */
              <>
                {/* SessionList: Scrollable list of session cards */}
                {/* Key on sidebarMode forces full remount when switching views, skipping animations */}
                <SessionList
                  key={sessionFilter?.kind}
                  items={searchActive ? workspaceSessionMetas : filteredSessionMetas}
                  onDelete={handleDeleteSession}
                  onFlag={onFlagSession}
                  onUnflag={onUnflagSession}
                  onArchive={onArchiveSession}
                  onUnarchive={onUnarchiveSession}
                  onMarkUnread={onMarkSessionUnread}
                  onSessionStatusChange={onSessionStatusChange}
                  onRename={onRenameSession}
                  onFocusChatInput={(targetSessionId) => {
                    focusChatInputForSession(targetSessionId ?? focusedSessionId ?? session.selected)
                  }}
                  onSessionSelect={(selectedMeta) => {
                    navigateToSession(selectedMeta.id)
                  }}
                  onOpenInNewWindow={(selectedMeta) => {
                    if (activeWorkspaceId) {
                      window.electronAPI.openSessionInNewWindow(activeWorkspaceId, selectedMeta.id)
                    }
                  }}
                  onNavigateToView={(view) => {
                    if (view === 'allSessions') {
                      navigate(routes.view.allSessions())
                    } else if (view === 'flagged') {
                      navigate(routes.view.flagged())
                    }
                  }}
                  sessionOptions={sessionOptions}
                  searchActive={searchActive}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  onSearchClose={() => {
                    setSearchActive(false)
                    setSearchQuery('')
                  }}
                  sessionStatuses={effectiveSessionStatuses}
                  evaluateViews={evaluateViews}
                  labels={displayLabelConfigs}
                  onLabelsChange={handleSessionLabelsChange}
                  projects={projectMenuOptions}
                  onSetProjectId={handleSessionProjectChange}
                  groupingMode={chatGroupingMode}
                  workspaceId={activeWorkspaceId ?? undefined}
                  statusFilter={listFilter}
                  labelFilterMap={labelFilter}
                  focusedSessionId={panelCount === 0 ? null : panelCount > 1 ? focusedSessionId : undefined}
                  onNavigateToSession={panelCount > 1 ? navigateToSessionInPanel : undefined}
                  hasPendingPrompt={hasPendingPrompt}
                  activeChatMatchInfo={chatMatchInfo}
                />
              </>
            )}
            {/* Mobile/compact-only FAB for starting a new chat — only on the
                session list itself, not when a chat is open (it would overlap
                the chat input). */}
            {isAutoCompact && isSessionsNavigation(navState) && !navState.details && (
              <FabNewChat onClick={() => handleNewChat()} />
            )}
            </div>
          }
          navigatorWidth={isAutoCompact ? sessionListWidth : (effectiveSidebarAndNavigatorHidden || isNavigatorCollapsed ? 0 : sessionListWidth)}
          isSidebarAndNavigatorHidden={effectiveSidebarAndNavigatorHidden}
          layout={shellLayout}
          leadingInset={leadingTitleBarInset}
          editorWidth={editorPaneWidth}
          // Code editor beside the chat (hidden in compact layouts, which have room for one panel)
          editorSlot={!isAutoCompact ? (
            <WorkbenchPane
              maxWidth={editorMaxWidth}
              minWidth={editorMinWidth}
              position={editorPosition}
              order={shellLayout.order.editor}
              isAtLeftEdge={shellLayout.leftmost === 'editor' && leadingTitleBarInset}
              isAtRightEdge={shellLayout.rightmost === 'editor'}
              // On the edge opposite the sidebar it stays put while the chat panels scroll (overflow)
              sticky={sidebarPosition !== editorPosition}
            />
          ) : undefined}
          isCompact={isAutoCompact}
          isResizing={!!isResizing}
          animateLayout={animateShellLayout}
        />

        {/* Seam handles (absolute, hidden in focused mode) — instant, never animated. Measured from
            the edge the sidebar sits on. */}
        {!effectiveSidebarAndNavigatorHidden && isSidebarVisible && (
          <ShellResizeHandle
            handleRef={resizeHandleRef}
            from={sidebarPosition}
            // A sidebar on the left has its scrollbar in the gap, against the divider: the grab area
            // starts at the divider and reaches into the panel past it, so the scrollbar stays draggable
            offset={isSidebarVisible ? (sidebarOnRight ? sidebarWidth + (PANEL_GAP / 2) - PANEL_SASH_HALF_HIT_WIDTH : sidebarWidth + PANEL_GAP) : -PANEL_GAP}
            fromSeam={isSidebarVisible && !sidebarOnRight}
            hoverY={sidebarHandleY}
            onHoverYChange={setSidebarHandleY}
            keepHoverOnLeave={!!isResizing}
            onDragStart={() => setIsResizing('sidebar')}
          />
        )}
        {/* The list and the content share one card, so the list seam is the card's inner hairline
            (hidden in board view and pages, where the list is collapsed) */}
        {!effectiveSidebarAndNavigatorHidden && !isNavigatorCollapsed && (
          <ShellResizeHandle
            handleRef={sessionListHandleRef}
            from={sidebarPosition}
            offset={displayedSidebarWidth + PANEL_GAP + sessionListWidth - PANEL_SASH_HALF_HIT_WIDTH}
            hoverY={sessionListHandleY}
            onHoverYChange={setSessionListHandleY}
            keepHoverOnLeave={isResizing === 'session-list'}
            onDragStart={() => setIsResizing('session-list')}
          />
        )}

      </div>

      {/* Status bar: branch, problems, agent, file and sandbox state (issue #24) */}
      {showStatusBar && (
        <StatusBar
          sessionId={showTitleBarActions ? effectiveSessionId ?? null : null}
          onToggleSourceControl={() => { if (effectiveSessionId) toggleSourceControlDock({ sessionId: effectiveSessionId }) }}
        />
      )}

      {/* Desktop title-bar controls floating over the panel headers. They come after the shell:
          Electron applies drag / no-drag regions in document order, so a later header drag region
          would swallow their clicks. */}
      {!isAutoCompact && (
        <>
          {/* Browser belongs to sessions: shown while a session is open; the host's control on every page */}
          {showTitleBarControls && (
            <TitleBarActions
              sessionControls={showTitleBarActions}
              hostEnd={titleBarHostEnd}
              browserOpen={!!effectiveSessionId && browserDockSessions.has(effectiveSessionId)}
              onToggleBrowser={() => { if (effectiveSessionId) toggleBrowserDock({ sessionId: effectiveSessionId }) }}
              browserAvailable={browserAvailable}
              terminalAvailable={terminalAvailable}
              browserSwitchedOff={browserSwitchedOff}
              terminalSwitchedOff={terminalSwitchedOff}
              editorOpen={workbenchOpen}
              onToggleEditor={() => toggleWorkbench()}
              sourceControlOpen={!!effectiveSessionId && sourceControlDockSessions.has(effectiveSessionId)}
              onToggleSourceControl={() => { if (effectiveSessionId) toggleSourceControlDock({ sessionId: effectiveSessionId }) }}
              terminalOpen={!!effectiveSessionId && terminalDockSessions.has(effectiveSessionId)}
              onToggleTerminal={() => { if (effectiveSessionId) toggleTerminalDock({ sessionId: effectiveSessionId }) }}
              onInsetChange={setTitleBarRightInset}
            />
          )}
          {floatingSidebarToggle && (
            <TitleBarFloatingToggle
              onToggleSidebar={handleToggleSidebarFromPointer}
              side={sidebarPosition}
              rightOffset={showTitleBarControls ? titleBarRightInset : 0}
            />
          )}
        </>
      )}

      {/* ============================================================================
       * CONTEXT MENU TRIGGERED EDIT POPOVERS
       * ============================================================================
       * These EditPopovers are opened programmatically from sidebar context menus.
       * They use controlled state (editPopoverOpen) and invisible anchors for positioning.
       * The anchor Y position is captured from the right-clicked item (editPopoverAnchorY ref)
       * so the popover appears near the triggering item rather than at a fixed location.
       * modal={true} prevents auto-close when focus shifts after context menu closes.
       */}
      {activeWorkspace && (
        <>
          {/* Configure Statuses EditPopover - anchored near sidebar */}
          <EditPopover
            open={editPopoverOpen === 'statuses'}
            onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? 'statuses' : null)}
            modal={true}
            trigger={
              <div
                className="fixed w-0 h-0 pointer-events-none"
                style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                aria-hidden="true"
              />
            }
            side="bottom"
            align="start"
            secondaryAction={{
              label: t('appShell.editFile'),
              filePath: `${activeWorkspace.rootPath}/statuses/config.json`,
            }}
            {...getEditConfig('edit-statuses', activeWorkspace.rootPath)}
          />
          {/* Configure Labels EditPopover - anchored near sidebar */}
          <EditPopover
            open={editPopoverOpen === 'labels'}
            onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? 'labels' : null)}
            modal={true}
            trigger={
              <div
                className="fixed w-0 h-0 pointer-events-none"
                style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                aria-hidden="true"
              />
            }
            side="bottom"
            align="start"
            secondaryAction={{
              label: t('appShell.editFile'),
              filePath: `${activeWorkspace.rootPath}/labels/config.json`,
            }}
            {...(() => {
              // Spread base config, override context to include which label was right-clicked
              const config = getEditConfig('edit-labels', activeWorkspace.rootPath)
              const targetLabel = editLabelTargetId.current
                ? findLabelById(labelConfigs, editLabelTargetId.current)
                : undefined
              if (!targetLabel) return config
              return {
                ...config,
                context: {
                  ...config.context,
                  context: (config.context.context || '') +
                    ` The user right-clicked on the label "${targetLabel.name}" (id: "${targetLabel.id}"). ` +
                    'If they refer to "this label" or "this", they mean this specific label.',
                },
              }
            })()}
          />
          {/* Edit Views EditPopover - anchored near sidebar */}
          <EditPopover
            open={editPopoverOpen === 'views'}
            onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? 'views' : null)}
            modal={true}
            trigger={
              <div
                className="fixed w-0 h-0 pointer-events-none"
                style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                aria-hidden="true"
              />
            }
            side="bottom"
            align="start"
            secondaryAction={{
              label: t('appShell.editFile'),
              filePath: `${activeWorkspace.rootPath}/views.json`,
            }}
            {...getEditConfig('edit-views', activeWorkspace.rootPath)}
          />
          {/* Add Source EditPopovers - one for each variant (generic + filter-specific)
           * editPopoverOpen can be: 'add-source', 'add-source-api', 'add-source-mcp', 'add-source-local'
           * Each variant uses its corresponding EditContextKey for filter-aware agent context */}
          {(['add-source', 'add-source-api', 'add-source-mcp', 'add-source-local'] as const).map((variant) => (
            <EditPopover
              key={variant}
              open={editPopoverOpen === variant}
              onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? variant : null)}
              modal={true}
              trigger={
                <div
                  className="fixed w-0 h-0 pointer-events-none"
                  style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                  aria-hidden="true"
                />
              }
              side="bottom"
              align="start"
              {...getEditConfig(variant, activeWorkspace.rootPath)}
            />
          ))}
          {/* Add Skill EditPopover */}
          <EditPopover
            open={editPopoverOpen === 'add-skill'}
            onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? 'add-skill' : null)}
            modal={true}
            trigger={
              <div
                className="fixed w-0 h-0 pointer-events-none"
                style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                aria-hidden="true"
              />
            }
            side="bottom"
            align="start"
            {...getEditConfig('add-skill', activeWorkspace.rootPath)}
          />
          {/* Add Automation EditPopover - triggered from "Add Automation" context menu in automations */}
          <EditPopover
            open={editPopoverOpen === 'add-automation'}
            onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? 'add-automation' : null)}
            modal={true}
            trigger={
              <div
                className="fixed w-0 h-0 pointer-events-none"
                style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                aria-hidden="true"
              />
            }
            side="bottom"
            align="start"
            {...getEditConfig('add-automation', activeWorkspace.rootPath)}
          />
          {/* Add Label EditPopover - triggered from "Add New Label" context menu on labels */}
          <EditPopover
            open={editPopoverOpen === 'add-label'}
            onOpenChange={(isOpen) => setEditPopoverOpen(isOpen ? 'add-label' : null)}
            modal={true}
            trigger={
              <div
                className="fixed w-0 h-0 pointer-events-none"
                style={{ ...sidebarPopoverAnchorX, top: editPopoverAnchorY.current }}
                aria-hidden="true"
              />
            }
            side="bottom"
            align="start"
            secondaryAction={{
              label: t('appShell.editFile'),
              filePath: `${activeWorkspace.rootPath}/labels/config.json`,
            }}
            {...(() => {
              // Spread base config, override context to include which label was right-clicked
              const config = getEditConfig('add-label', activeWorkspace.rootPath)
              const targetLabel = editLabelTargetId.current
                ? findLabelById(labelConfigs, editLabelTargetId.current)
                : undefined
              if (!targetLabel) return config
              return {
                ...config,
                context: {
                  ...config.context,
                  context: (config.context.context || '') +
                    ` The user right-clicked on the label "${targetLabel.name}" (id: "${targetLabel.id}"). ` +
                    'The new label should be added as a sibling after this label, or as a child if the user specifies.',
                },
              }
            })()}
          />
        </>
      )}

      {/* What's New overlay */}
      <DocumentFormattedMarkdownOverlay
        isOpen={showWhatsNew}
        onClose={() => setShowWhatsNew(false)}
        content={releaseNotesContent}
        onOpenUrl={(url) => window.electronAPI.openUrl(url)}
      />

      {/* Delete automation confirmation dialog */}
      <Dialog open={!!automationPendingDelete} onOpenChange={(open) => { if (!open) setAutomationPendingDelete(null) }}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t(pendingDeleteAutomation?.projectId ? "dialog.deleteSchedule.title" : "dialog.deleteAutomation.title")}</DialogTitle>
            <DialogDescription>
              <TypedTextTrans
                i18nKey={pendingDeleteAutomation?.projectId ? "dialog.deleteSchedule.description" : "dialog.deleteAutomation.description"}
                values={{ name: pendingDeleteAutomation?.name ?? '' }}
                components={{ strong: <strong /> }}
              />
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAutomationPendingDelete(null)}>{t("common.cancel")}</Button>
            <Button variant="danger-solid" onClick={confirmDeleteAutomation}>{t("common.delete")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New spec dialog (Specs panel "+") */}
      {activeWorkspaceId && (
        <NewSpecDialog
          open={newSpecOpen}
          onOpenChange={setNewSpecOpen}
          workspaceId={activeWorkspaceId}
          workingDirectory={specsWorkingDirectory}
        />
      )}

      {/* THR-11: Move This Chat to a Thread (driven by moveChatToThreadRequestAtom) */}
      <MoveToThreadDialog workspaceId={activeWorkspaceId} />

      {/* Send to Workspace dialog (driven by sendToWorkspaceAtom) */}
      <SendToWorkspaceDialog
        open={sendToWorkspaceIds.length > 0}
        onOpenChange={(open) => { if (!open) setSendToWorkspaceIds([]) }}
        sessionIds={sendToWorkspaceIds}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onTransferComplete={handleTransferComplete}
      />

      {/* Search palette — sidebar "Search", ⌘K / Ctrl+K */}
      <SearchPalette
        open={searchPaletteOpen}
        onOpenChange={setSearchPaletteOpen}
        sessions={workspaceSessionMetas}
        projects={projects}
        pages={pages}
        artifacts={allArtifacts}
        automations={automations}
        hasPendingPrompt={hasPendingPrompt}
        onOpenSession={(sessionId) => { void openSessionFromSearch(sessionId) }}
        onOpenProject={(projectSlug) => navigate(routes.view.projects(projectSlug))}
        onOpenPage={(pageSlug) => navigate(routes.view.pages(pageSlug))}
        onOpenArtifact={(artifactId, beside) => (beside ? openArtifactBeside({ id: artifactId }) : navigate(routes.view.artifacts(artifactId)))}
        onOpenAutomation={(automationId) => navigate(routes.view.automations({ automationId, type: 'scheduled' }))}
        onNewSession={(draft) => focusNewChat(navigate(routes.action.newSession(draft ? { input: draft } : undefined)))}
        onSearchInsideSessions={searchInsideSessions}
        sessionActions={historyActions}
      />

      {/* Command palette, Quick Open and Go to line — ⌘⇧P, ⌘P, Ctrl+G */}
      <CommandPalette />
      {activeWorkspaceId && (
        <HookReviewDialog open={hookReviewOpen} onOpenChange={setHookReviewOpen} workspaceId={activeWorkspaceId} workingDirectory={activeSessionWorkingDirectory} />
      )}

      {/* nexgilecode://mcp/install confirmation (#69), loaded when a link arrives */}
      <McpInstallHost workspaceId={activeWorkspaceId} />
      {/* A chat of the cloud goes on at this computer (CLI-6): asked in a menu, at a card or by a link */}
      <ToComputerHost />
      {/* A chat of the cloud wants something on this computer (CLI-7) */}
      <LocalFoldersHost />
      <ProjectMcpReviewHost workspaceId={activeWorkspaceId} />
      <SkillMcpReviewHost workspaceId={activeWorkspaceId} />

      {/* ART-41: Send a copy, and shared artifact files opened from the menu or the system */}
      <SendCopyDialogHost />
      <SharedArtifactOpeningHost workspaceId={activeWorkspaceId} />

      {/* Session Folders (multi-root sessions): loads on demand */}
      <SessionFoldersDialogHost />

      {/* Settings (desktop) — over the current view */}
      <SettingsModal
        page={isAutoCompact ? null : settingsModalPage}
        onPageChange={setSettingsModalPage}
        onClose={() => setSettingsModalPage(null)}
      />

      {/* Rename a session from the sidebar history */}
      <RenameDialog
        open={!!historyRename}
        onOpenChange={(open) => { if (!open) setHistoryRename(null) }}
        title={t("session.renameSession")}
        value={historyRename?.name ?? ""}
        onValueChange={(name) => setHistoryRename(prev => prev ? { ...prev, name } : prev)}
        onSubmit={() => {
          if (historyRename && historyRename.name.trim()) onRenameSession(historyRename.sessionId, historyRename.name.trim())
          setHistoryRename(null)
        }}
        placeholder={t("session.enterSessionName")}
      />

      {/* Create Project dialog — prompts for a name so slugs stay meaningful */}
      <FeedbackDialog
        open={feedbackDialogOpen}
        onClose={() => setFeedbackDialogOpen(false)}
        sessionId={effectiveSessionId ?? undefined}
        workspaceId={activeWorkspaceId ?? undefined}
      />
      {/* A project deleted from its pinned row's menu: what goes with it and what stays */}
      {projectDeleteDialog}
      {/* THR-24: Continue This Chat as a Project, and Move This Chat to a Thread with several projects */}
      {activeWorkspaceId && (
        <ChatToProjectDialog
          workspaceId={activeWorkspaceId}
          request={chatToProject}
          onClose={() => setChatToProject(null)}
          onDone={(slug, message) => { setChatToProject(null); openThreadsProject(slug, message) }}
        />
      )}
      <CreateProjectDialog
        open={createProjectDialogOpen}
        workspaceId={activeWorkspaceId ?? null}
        resumeDraft={resumeProjectDraft}
        onClose={() => { setCreateProjectDialogOpen(false); setResumeProjectDraft(false) }}
        onCreated={handleProjectCreated}
      />

      {/* Asks to update rtk when Token Optimization is on but the installed rtk corrupts output */}
      <RtkUpdatePrompt workspaceId={activeWorkspaceId} />
      <CrashReportingConsentPrompt />
    </AppShellProvider>
  )
}
