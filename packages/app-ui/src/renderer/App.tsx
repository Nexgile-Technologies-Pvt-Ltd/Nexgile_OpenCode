import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNoStrayFiles } from '@/lib/stray-files'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useTranslation } from 'react-i18next'
import { useTheme } from '@/hooks/useTheme'
import { useArtifactRights } from '@/hooks/useArtifactRights'
import { useSettingsOfOthers } from '@/hooks/useSettingsOfOthers'
import { useSetAtom, useStore, useAtomValue, useAtom } from 'jotai'
import type { PermissionMode } from '@nexgile/shared/agent/modes'
import type { Session, Workspace, SessionEvent, Message, FileAttachment, StoredAttachment, CredentialRequest, CredentialResponse, SetupNeeds, SessionStatus, NewChatActionParams, ContentBadge, LlmConnectionWithStatus, PermissionModeState, SendMessageOptions } from '../shared/types'
import type { SessionDraft, DraftAttachmentRef } from '@nexgile/shared/config'
import type { SessionOptions, SessionOptionUpdates } from './hooks/useSessionOptions'
import { defaultSessionOptions, mergeSessionOptions, withReportedPermissionMode } from './hooks/useSessionOptions'
import { generateMessageId, toSend, toStore } from '../shared/types'
import { useEventProcessor } from './event-processor'
import { timestampAtEnd } from './event-processor/helpers'
import type { AgentEvent, Effect } from './event-processor'
import { AppShell } from '@/components/app-shell/AppShell'
import { AppShellProvider, type AppShellContextType } from '@/context/AppShellContext'
import { ReauthScreen } from '@/components/onboarding/ReauthScreen'
import { ResetConfirmationDialog } from '@/components/ResetConfirmationDialog'
import { SplashScreen } from '@/components/SplashScreen'
import { TooltipProvider } from '@nexgile/ui'
import { isAllUnsent, sendsOverReload, sendsToSettle, undelivered, type FailedSend } from '@/lib/failed-sends'
import { fileErrorText, isConnectionLoss, isNeverSent } from '@/lib/file-error'
import { gotNoAnswer, keepReadUntilAnswered, type KeptReadOptions } from '@/lib/kept-read'
import { FocusProvider } from '@/context/FocusContext'
import { ModalProvider } from '@/context/ModalContext'
import { ExtensionPrompts } from '@/components/extensions/ExtensionPrompts'
import { DismissibleLayerProvider } from '@/context/DismissibleLayerContext'
import { useBrokenFiles } from '@/hooks/useBrokenFiles'
import { useInputSettings } from '@/hooks/useInputSettings'
import { useKeptRead } from '@/hooks/useKeptRead'
import { useWaitingFor } from '@/hooks/useWaitingFor'
import { useWindowCloseHandler } from '@/hooks/useWindowCloseHandler'
import { FolderDialogHost } from '@/components/ui/folder-dialog'
import { useOnboarding } from '@/hooks/useOnboarding'
import { useNotifications } from '@/hooks/useNotifications'
import { useSession } from '@/hooks/useSession'
import { useUpdateChecker } from '@/hooks/useUpdateChecker'
import { NavigationProvider } from '@/contexts/NavigationContext'
import { navigate, navigateFromHere, routes } from './lib/navigate'

// The onboarding wizard is only needed before setup, so it loads on demand.
/** The code that draws in 3D comes with the first model that is opened. */
const ModelPreviewOverlay = lazyPart(() => import('@/components/files/model/ModelPreviewOverlay').then(m => ({ default: m.ModelPreviewOverlay })))
const OnboardingWizard = lazyPart(() => import('@/components/onboarding/OnboardingWizard').then(m => ({ default: m.OnboardingWizard })))
import { draftsOverReload } from './lib/drafts-over-reload'
import { attachmentFromContentRef, DRAFTS_LOADED_EVENT, toDraftRef } from './lib/drafts'
import { awaitsDictation, chatsMadeHere, discardsWhenLeft, holdsDraft } from './lib/empty-chat'
import { createSettledSave, onPageLeaving, saveBeforeLeaving, type SettledSave } from './lib/settled-save'
import { holdPageFor, keepBeforeLeaving } from '../shared/page-leave'
import { stripMarkdown } from '../shared/plain-text'
import { classifyTurnEnd, needsInputBody, turnEndPreview } from '../shared/session-notification'
import { appendRestoredInput, coerceInputText, holdsOnlyRestored, restoresIntoThisBox } from './lib/input-text'
import { deletedMeanwhile, getSessionsToRefreshAfterStaleReconnect } from './lib/reconnect-recovery'
import { usePendingInputs } from './hooks/usePendingInputs'
import { formatSessionLoadFailure, shouldTreatSessionLoadFailureAsTransportFallback } from './lib/session-load'
import { createKeyedBatcher } from './lib/project-move'
import { changeAtOnce, type ShownSessionCommand } from './lib/change-at-once'
import { extractWorkspaceSlugFromPath } from '@nexgile/shared/utils/workspace-slug'
import { DEFAULT_THINKING_LEVEL } from '@nexgile/shared/agent/thinking-levels'
import { initRendererPerf } from './lib/perf'
import {
  initializeSessionsAtom,
  addSessionAtom,
  removeSessionAtom,
  updateSessionAtom,
  replaceLoadedSessionAtom,
  refreshSessionsMetadataAtom,
  sessionAtomFamily,
  sessionMetaMapAtom,
  sessionIdsAtom,
  loadedSessionsAtom,
  forceSessionMessagesReloadAtom,
  letGoOfMessagesAtom,
  backgroundTasksAtomFamily,
  extractSessionMeta,
  windowWorkspaceIdAtom,
  type SessionMeta,
  type BackgroundTask,
} from '@/atoms/sessions'
import { sourcesAtom } from '@/atoms/sources'
import { artifactPanelBySessionAtom, lookingAtArtifact } from '@/atoms/artifact-panel'
import { replyDraftsAtom, takeOutgoingReply, withReplyDraft } from '@/atoms/reply-drafts'
import { skillsAtom } from '@/atoms/skills'
import {
  showBackgroundFinishedChipAtom,
  pushBackgroundFinishedAtom,
} from '@/atoms/background-finished'
import { focusedSessionIdAtom, visibleSessionIdsAtom } from '@/atoms/panel-stack'
import { browserDockTabsAtom, EMPTY_DOCK_TABS, toggleBrowserDockAtom } from '@/atoms/browser-dock'
import { MarkdownReviewOverlay } from '@/components/markdown-review/MarkdownReviewOverlay'
import { DatabaseAnswers } from '@/components/databases/DatabaseAnswers'
import { OPEN_SPEC_PREVIEW } from '@/components/specs/SpecPreviewPanel'
import { isMarkdownReviewPath } from '@/lib/markdown-review'
import { withoutRequest } from '@/lib/pending-requests'
import { changedQueues, draftWithQueued, queuedMessagesAtom, takeAllQueuedText, takeQueuedMessage, type QueuedMessage } from '@/atoms/queued-messages'
import { getSessionTitle, isListedChat } from '@/utils/session'
import { extractBadges } from '@/lib/mentions'
import { SPEC_AGENT_ID } from '@nexgile/shared/agents'
import { specTypeBySessionAtom } from '@/atoms/specs'
import { upsertBtwExchangeAtom } from '@/atoms/editor-commands'
import { promptSuggestionsAtom, withPromptSuggestion, withoutPromptSuggestion } from '@/atoms/prompt-suggestions'
import { GOAL_CHANGED_EVENT } from '@/components/editor-commands/GoalChip'
import { addPendingElicitationAtom, pendingElicitationsAtom, removePendingElicitationAtom } from '@/atoms/mcp-elicitation'
import { addPendingUserQuestionAtom, pendingUserQuestionsAtom, removePendingUserQuestionAtom } from '@/atoms/user-questions'
import { getDefaultStore } from 'jotai'
import {
  ShikiThemeProvider,
  PlatformProvider,
  MarkdownFileScope,
  MarkdownLinkScope,
  ImagePreviewOverlay,
  PDFPreviewOverlay,
  CodePreviewOverlay,
  DocumentFormattedMarkdownOverlay,
  JSONPreviewOverlay,
  type ImageContextAction,
  type ImageContextSource,
  type FileLinkClick,
} from '@nexgile/ui'
import { hostNow } from '@nexgile/ui/host-clock'
import { DeliverablePreviewOverlay } from '@/components/deliverables/DeliverablePreviewOverlay'
import { useLinkInterceptor, type FilePreviewState } from '@/hooks/useLinkInterceptor'
import { useTransportConnectionState } from '@/hooks/useTransportConnectionState'
import { useActiveCloudWorkspace } from '@/hooks/useActiveCloudWorkspace'
import { useStaleSessionRecovery } from '@/hooks/useStaleSessionRecovery'
import { TransportConnectionBanner, isConnectionGone, shouldShowTransportConnectionBanner } from '@/components/app-shell/TransportConnectionBanner'
import { FileLinkActionMenu } from '@/components/app-shell/FileLinkActionMenu'
import {
  markBackgroundTaskSignal,
  markLiveBackgroundTasksOrphaned,
} from '@/components/app-shell/background-task-chip-state'
import { attachmentsNotSentText } from '@/lib/attachments-not-sent'
import { askSetupNeeds, rememberAiSetupSkipped, stateAtStart } from '@/lib/ai-setup-skip'
import { filesAreHere, showFileLabel } from '@/lib/file-place'
import { placed } from '@/lib/local-storage'
import { getFileManagerName } from '@/lib/platform'
import { rendererLog } from '@/lib/logger'
import { sayWorkUnderWay } from '@/lib/work-under-way'
import { ActionRegistryProvider } from '@/actions'
import { toast } from 'sonner'
import { FEATURE_DISABLED_KEY, isFeatureDisabled, isForbiddenRole } from '@/lib/feature-disabled'
import { sendRequestAnswer } from '@/lib/request-answer'
import { peekAppHost, useHostCapabilities, useSharedWorkspace } from '@/host'
import { setBrowserPanelOpener } from '../shared/browser-panel-opener'
import { opensInBrowserPanel } from './lib/link-destination'
import { expandChatContext } from '@/lib/chat-context'
import '@/lib/context-providers'
import '@/lib/workbench-bridge'
import '@/lib/terminal-context'
import '@/lib/problems-context'

type AppState = 'loading' | 'onboarding' | 'reauth' | 'ready'

/** The workspace of this window, or the only one a cloud workspace's page has. */
async function readWorkspaceId(): Promise<string | null> {
  return await window.electronAPI.getWindowWorkspace() ?? (await window.electronAPI.getWorkspaces())[0]?.id ?? null
}

/** Type for the Jotai store returned by useStore() */
type JotaiStore = ReturnType<typeof getDefaultStore>

type SessionListRefreshOptions = {
  removeMissing?: boolean
  reason?: string
  selectedSessionId?: string | null
}

const SESSION_REFRESH_LOG_ID_LIMIT = 25

/** How long project_id_changed events are collected before the session list updates once. */
const PROJECT_EVENT_BATCH_MS = 50

function summarizeIds(ids: Iterable<string>, limit = SESSION_REFRESH_LOG_ID_LIMIT) {
  const all = Array.from(ids)
  return {
    count: all.length,
    ids: all.slice(0, limit),
    truncated: all.length > limit,
  }
}

function workspaceDistribution(sessions: Iterable<{ workspaceId?: string }>): Record<string, number> {
  const distribution: Record<string, number> = {}
  for (const session of sessions) {
    const key = session.workspaceId || '(missing)'
    distribution[key] = (distribution[key] ?? 0) + 1
  }
  return distribution
}

/**
 * Helper to handle background task events from the agent.
 * Updates the backgroundTasksAtomFamily based on event type.
 * Extracted to avoid code duplication between streaming and non-streaming paths.
 */
function handleBackgroundTaskEvent(
  store: JotaiStore,
  sessionId: string,
  event: { type: string },
  agentEvent: unknown
): void {
  // Type guard for accessing properties
  const evt = agentEvent as Record<string, unknown>
  const backgroundTasksAtom = backgroundTasksAtomFamily(sessionId)

  if (event.type === 'task_backgrounded' && 'taskId' in evt && 'toolUseId' in evt) {
    const currentTasks = store.get(backgroundTasksAtom)
    const exists = currentTasks.some(t => t.toolUseId === evt.toolUseId)
    if (!exists) {
      const isWorkflow = evt.kind === 'workflow'
      const startTime = Date.now()
      store.set(backgroundTasksAtom, [
        ...currentTasks,
        {
          id: evt.taskId as string,
          type: isWorkflow ? ('workflow' as const) : ('agent' as const),
          toolUseId: evt.toolUseId as string,
          startTime,
          elapsedSeconds: 0,
          lastSignalAt: startTime,
          intent: evt.intent as string | undefined,
          status: 'running' as const,
          ...(isWorkflow ? { workflowId: evt.workflowId as string | undefined, agentsCompleted: 0 } : {}),
        },
      ])
    }
  } else if (event.type === 'workflow_agent_completed' && 'workflowId' in evt) {
    // One sub-agent of a running Workflow finished — bump the owning chip's count
    // and treat it as evidence that a stale workflow is still alive.
    const currentTasks = store.get(backgroundTasksAtom)
    const now = Date.now()
    store.set(backgroundTasksAtom, currentTasks.map(t =>
      t.type === 'workflow' && t.workflowId === evt.workflowId
        ? { ...markBackgroundTaskSignal(t, now), agentsCompleted: (t.agentsCompleted ?? 0) + 1 }
        : t
    ))
  } else if (event.type === 'shell_backgrounded' && 'shellId' in evt && 'toolUseId' in evt) {
    const currentTasks = store.get(backgroundTasksAtom)
    const exists = currentTasks.some(t => t.toolUseId === evt.toolUseId)
    if (!exists) {
      const startTime = Date.now()
      store.set(backgroundTasksAtom, [
        ...currentTasks,
        {
          id: evt.shellId as string,
          type: 'shell' as const,
          toolUseId: evt.toolUseId as string,
          startTime,
          elapsedSeconds: 0,
          lastSignalAt: startTime,
          intent: evt.intent as string | undefined,
          status: 'running' as const,
        },
      ])
    }
  } else if (event.type === 'task_progress' && 'toolUseId' in evt && 'elapsedSeconds' in evt) {
    const currentTasks = store.get(backgroundTasksAtom)
    const now = Date.now()
    store.set(backgroundTasksAtom, currentTasks.map(t =>
      t.toolUseId === evt.toolUseId
        ? { ...markBackgroundTaskSignal(t, now), elapsedSeconds: evt.elapsedSeconds as number }
        : t
    ))
  } else if (event.type === 'task_activity' && 'taskId' in evt) {
    // What a running task is doing: the chip card shows its live line and step count. No write when
    // no chip matches (the array identity stays, so nothing re-renders).
    const currentTasks = store.get(backgroundTasksAtom)
    const now = Date.now()
    let changed = false
    const nextTasks = currentTasks.map(t => {
      if (t.id !== evt.taskId && !(typeof evt.toolUseId === 'string' && t.toolUseId === evt.toolUseId)) return t
      changed = true
      return {
        ...markBackgroundTaskSignal(t, now),
        activity: {
          ...t.activity,
          ...(typeof evt.summary === 'string' ? { summary: evt.summary } : {}),
          ...(typeof evt.lastToolName === 'string' ? { lastToolName: evt.lastToolName } : {}),
          ...(typeof evt.toolUses === 'number' ? { toolUses: evt.toolUses } : {}),
        },
      }
    })
    if (changed) store.set(backgroundTasksAtom, nextTasks)
  } else if (event.type === 'task_completed' && 'taskId' in evt) {
    // Transition the chip to a terminal status (keep it visible with a terminal
    // icon + click-through to output). The ActiveTasksBar auto-expiry ticker
    // prunes it after a short linger — we no longer remove it instantly, so the
    // user sees that the task finished rather than the chip just vanishing.
    const status = (evt.status as BackgroundTask['status']) ?? 'completed'
    const currentTasks = store.get(backgroundTasksAtom)
    store.set(backgroundTasksAtom, currentTasks.map(t =>
      t.id === evt.taskId
        ? {
            ...t,
            status,
            stopping: false,
            completedAt: Date.now(),
            outputFile: (evt.outputFile as string | undefined) ?? t.outputFile,
            summary: (evt.summary as string | undefined) ?? t.summary,
          }
        : t
    ))
  } else if (event.type === 'shell_killed' && 'shellId' in evt) {
    // Mark shell stopped (lingers briefly, then auto-expires) instead of vanishing.
    const currentTasks = store.get(backgroundTasksAtom)
    store.set(backgroundTasksAtom, currentTasks.map(t =>
      t.id === evt.shellId
        ? { ...t, status: 'stopped' as const, stopping: false, completedAt: Date.now() }
        : t
    ))
  } else if (event.type === 'tool_result' && 'toolUseId' in evt) {
    // Remove task when it completes - but NOT if this is the initial backgrounding result
    // Background tasks return immediately with agentId/shell_id/backgroundTaskId,
    // we should only remove when the task actually completes
    const result = typeof evt.result === 'string' ? evt.result : JSON.stringify(evt.result)
    // Older and current CLI wordings of "this task now runs in the background".
    const isBackgroundingResult = result && (
      /agentId:\s*[a-zA-Z0-9_-]+/.test(result) ||
      /shell_id:\s*[a-zA-Z0-9_-]+/.test(result) ||
      /"backgroundTaskId":\s*"[a-zA-Z0-9_-]+"/.test(result) ||
      /running in background with ID:\s*[a-zA-Z0-9_-]+/i.test(result) ||
      /backgrounded by user with ID:\s*[a-zA-Z0-9_-]+/i.test(result) ||
      /moved to the background \(ID:\s*[a-zA-Z0-9_-]+\)/i.test(result) ||
      /"resultType":\s*"task"/.test(result) ||
      /Monitor started \(task\s+[a-zA-Z0-9_-]+/.test(result)
    )
    if (!isBackgroundingResult) {
      const currentTasks = store.get(backgroundTasksAtom)
      store.set(backgroundTasksAtom, currentTasks.filter(t => t.toolUseId !== evt.toolUseId))
    }
  } else if (event.type === 'complete' || event.type === 'interrupted' || event.type === 'error') {
    // Orphan backstop: without keep-alive, turn teardown is authoritative evidence
    // that both running and uncertain/stale background tasks died with the SDK
    // subprocess. With keep-alive they may genuinely survive, so preserve them for
    // a later progress or task_completed signal.
    if (evt.backgroundTasksAlive === true) {
      return
    }
    const currentTasks = store.get(backgroundTasksAtom)
    const nextTasks = markLiveBackgroundTasksOrphaned(currentTasks, Date.now())
    if (nextTasks !== currentTasks) {
      store.set(backgroundTasksAtom, nextTasks)
    }
  }
}

function SessionLoadErrorScreen({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  const { t } = useTranslation()

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-lg rounded-xl border border-border/50 bg-background shadow-minimal p-6 text-center">
        <h2 className="text-lg font-semibold text-foreground">{t("errors.failedToLoadSessions")}</h2>
        <p className="mt-2 text-sm text-foreground/65">
          {t("errors.failedToLoadSessionsDesc")}
        </p>
        <p className="mt-3 rounded-lg bg-foreground/5 px-3 py-2 text-left text-xs text-foreground/70 break-words">
          {message}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex h-8 items-center justify-center rounded-[8px] bg-foreground text-background px-3 text-sm font-medium hover:opacity-90 transition-opacity"
        >
          {t("errors.retryLoadingSessions")}
        </button>
      </div>
    </div>
  )
}

export default function App() {
  const { t } = useTranslation()

  // Initialize renderer perf tracking early (debug mode = running from source)
  // Uses useEffect with empty deps to run once on mount before any session switches
  useEffect(() => {
    // A failed call (a web workspace page between two connections) leaves perf tracking off
    window.electronAPI.isDebugMode().then((isDebug) => {
      initRendererPerf(isDebug)
    }, () => initRendererPerf(false))
  }, [])

  // App state: loading -> check auth -> onboarding or ready
  const [appState, setAppState] = useState<AppState>('loading')
  const [setupNeeds, setSetupNeeds] = useState<SetupNeeds | null>(null)

  // Per-session Jotai atom setters for isolated updates
  // NOTE: No sessionsAtom - we don't store a Session[] array anywhere to prevent memory leaks
  // Instead we use:
  // - sessionMetaMapAtom for lightweight listing
  // - sessionAtomFamily(id) for individual session data
  const initializeSessions = useSetAtom(initializeSessionsAtom)
  const addSession = useSetAtom(addSessionAtom)
  const removeSession = useSetAtom(removeSessionAtom)
  const updateSessionDirect = useSetAtom(updateSessionAtom)
  const replaceLoadedSession = useSetAtom(replaceLoadedSessionAtom)
  const store = useStore()

  // Helper to update a session by ID with partial fields
  // Uses per-session atom directly instead of updating an array
  const updateSessionById = useCallback((
    sessionId: string,
    updates: Partial<Session> | ((session: Session) => Partial<Session>)
  ) => {
    updateSessionDirect(sessionId, (prev) => {
      if (!prev) return prev
      const partialUpdates = typeof updates === 'function' ? updates(prev) : updates
      return { ...prev, ...partialUpdates }
    })
  }, [updateSessionDirect])

  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  // Window's workspace ID — shared atom so Root/ThemeProvider stays in sync on switch
  const [windowWorkspaceId, setWindowWorkspaceId] = useAtom(windowWorkspaceIdAtom)

  // Derive workspace slug for SDK skill qualification
  const windowWorkspaceSlug = useMemo(() => {
    if (!windowWorkspaceId) return null
    const workspace = workspaces.find(w => w.id === windowWorkspaceId)
    return workspace?.slug ?? windowWorkspaceId
  }, [windowWorkspaceId, workspaces])

  // Get initial sessionId and focused mode from URL params (for "Open in New Window" feature)
  const { initialSessionId, isFocusedMode } = useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    return {
      initialSessionId: params.get('sessionId'),
      isFocusedMode: params.get('focused') === 'true',
    }
  }, [])

  // LLM connections with authentication status (for provider selection)
  const [llmConnections, setLlmConnections] = useState<LlmConnectionWithStatus[]>([])
  // Workspace default LLM connection (for new sessions)
  const [workspaceDefaultLlmConnection, setWorkspaceDefaultLlmConnection] = useState<string | undefined>()
  // Global default LLM connection slug (from app config)
  const [defaultLlmConnectionSlug, setDefaultLlmConnectionSlug] = useState<string | undefined>()

  // Derive connection default model override from the default LLM connection
  const defaultConnection = useMemo(() => {
    return llmConnections.find(c => c.slug === defaultLlmConnectionSlug) ?? null
  }, [llmConnections, defaultLlmConnectionSlug])

  const [menuNewChatTrigger, setMenuNewChatTrigger] = useState(0)
  // Permission requests per session (queue to handle multiple concurrent requests)
  useBrokenFiles(appState === 'ready' ? windowWorkspaceId : null)
  const { pendingPermissions, setPendingPermissions, removePermission } = usePendingInputs(appState === 'ready', windowWorkspaceId)
  // Set below, once the send handler exists: sends a message queued with Ctrl+Enter
  const sendQueuedMessageRef = useRef<((sessionId: string, message: QueuedMessage) => Promise<void> | void) | null>(null)
  // Set by the session events effect: puts text back into a chat's message box (a send the cloud refused, WEB-05)
  const restoreInputRef = useRef<((sessionId: string, text: string) => void) | null>(null)
  // Set below, once the attachments of a draft can be kept: puts a message back that did not reach the server
  const putFilesIntoRef = useRef<((sessionId: string, files: FileAttachment[]) => void) | null>(null)
  const takeBackSendsRef = useRef<((sessionId: string, sends: FailedSend[]) => void) | null>(null)
  // Sends that were under way when the connection dropped, by chat: the next copy from the server tells which arrived
  const failedSendsRef = useRef<Map<string, FailedSend[]>>(new Map())
  /** Set below (`refreshSessionFromServer`): takes the chat as the server has it */
  const refreshRef = useRef<(sessionId: string) => Promise<unknown>>(async () => undefined)
  const [unsettled] = useState(() => sendsToSettle({ isOpen: sessionId => failedSendsRef.current.has(sessionId), ask: sessionId => refreshRef.current(sessionId) }))
  useEffect(() => () => unsettled.stop(), [unsettled])
  // Credential requests per session (queue to handle multiple concurrent requests)
  const [pendingCredentials, setPendingCredentials] = useState<Map<string, CredentialRequest[]>>(new Map())
  const waitingFor = useWaitingFor({ pendingPermissions, pendingCredentials })
  useEffect(
    () => sayWorkUnderWay(() => [...store.get(sessionMetaMapAtom).values()].some(({ id, isProcessing }) => isProcessing === true && waitingFor(id) === null)),
    [store, waitingFor],
  )
  // Draft composer state per session (text + attachment refs), preserved across mode
  // switches, conversation changes, and app restarts. Using a ref avoids re-renders
  // during typing; attachments are stored as lightweight refs (path + name) and
  // hydrated via readFileAttachment() on session switch.
  const sessionDraftsRef = useRef<Map<string, SessionDraft>>(new Map())
  /** What the server could not be told before the page goes, by chat; and `schedulePersistDraft`, for what the page before left */
  const [overReload] = useState(() => draftsOverReload(() => peekAppHost()?.memberId))
  const untoldDraftsRef = useRef<Map<string, SessionDraft>>(new Map())
  /** Messages between the box and the answer of the server, with their chat. */
  const sendsUnderWayRef = useRef<Map<FailedSend, string>>(new Map())
  const [sendsKept] = useState(() => sendsOverReload(() => peekAppHost()?.memberId))
  const schedulePersistDraftRef = useRef<((sessionId: string) => void) | null>(null)
  /** Whether the kept drafts have arrived: until then nobody knows that a chat holds none */
  const draftsArrivedRef = useRef(false)
  // Unified session options for all session-scoped settings
  const [sessionOptions, setSessionOptions] = useState<Map<string, SessionOptions>>(new Map())

  // Theme state (app-level only)
  // Reset confirmation dialog
  const [showResetDialog, setShowResetDialog] = useState(false)
  // "Reset" deletes every credential and the configuration of this computer: the web host hides
  // it (WEB-02), since signing out and deleting workspaces are the cloud's own (WEB-03, WEB-04)
  const canReset = useHostCapabilities().isMethodAvailable('logout')
  // A cloud workspace's first open may go on without an AI connection (WEB-06 step 7): the composer then says one is
  // needed. The desktop needs one to work, so its onboarding has no way past it.
  const providerHost = useHostCapabilities().providerHost
  const hostKind = useHostCapabilities().kind

  // Auto-update state
  const updateChecker = useUpdateChecker()

  // Splash screen state - tracks when app is fully ready (all data loaded)
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  const [sessionLoadError, setSessionLoadError] = useState<string | null>(null)
  const [splashExiting, setSplashExiting] = useState(false)
  const [splashHidden, setSplashHidden] = useState(false)

  // Notifications enabled state (from app settings)
  const [notificationsEnabled, setNotificationsEnabled] = useState(true)

  // Sources and skills for badge extraction
  const sources = useAtomValue(sourcesAtom)
  const skills = useAtomValue(skillsAtom)

  // Compute if app is fully ready (all data loaded)
  const isFullyReady = appState === 'ready' && sessionsLoaded

  // Trigger splash exit animation when fully ready
  useEffect(() => {
    if (isFullyReady && !splashExiting) {
      setSplashExiting(true)
    }
  }, [isFullyReady, splashExiting])

  // Handler for when splash exit animation completes
  const handleSplashExitComplete = useCallback(() => {
    setSplashHidden(true)
  }, [])

  // Theme state (ThemeProvider injects CSS variables, incl. ~/.nexgile-opencode/theme.json overrides).
  // shikiTheme is passed to ShikiThemeProvider to ensure correct syntax highlighting
  // theme for dark-only themes in light system mode
  const { shikiTheme, isDark } = useTheme()

  // Ref for sessionOptions to access current value in event handlers without re-registering
  const sessionOptionsRef = useRef(sessionOptions)
  // Keep ref in sync with state
  useEffect(() => {
    sessionOptionsRef.current = sessionOptions
  }, [sessionOptions])

  // Permission levels this window asked for that the server has not answered yet (COW-05).
  // Shift+Tab pressed quickly sends several changes; the echo of an earlier one must not undo
  // a later one, or the next press cycles on from the wrong level.
  const pendingPermissionModesRef = useRef(new Map<string, { mode: PermissionMode; seq: number }>())
  const permissionModeSeqRef = useRef(0)

  const applyPermissionModeState = useCallback((sessionId: string, state: PermissionModeState, source: 'event' | 'reconcile') => {
    // A reconcile too: one read before a newer change reached the server must not undo it
    const pending = pendingPermissionModesRef.current.get(sessionId)?.mode
    setSessionOptions(prev => {
      const current = prev.get(sessionId) ?? defaultSessionOptions
      const updated = withReportedPermissionMode(current, state, pending, (message, data) => {
        window.electronAPI.debugLog(message, { sessionId, source, ...data })
      })
      if (updated === current) return prev
      const next = new Map(prev)
      next.set(sessionId, updated)
      return next
    })
  }, [])

  const reconcilePermissionModeState = useCallback(async (sessionId: string) => {
    try {
      const state = await window.electronAPI.getSessionPermissionModeState(sessionId)
      if (!state) return
      applyPermissionModeState(sessionId, state, 'reconcile')
    } catch (error) {
      window.electronAPI.debugLog('[ModeSync] Failed to reconcile permission mode', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }, [applyPermissionModeState])

  /** The modes of a list of chats: they come with the list; only a server that does not send them is asked for each. */
  const reconcilePermissionModeStates = useCallback(async (sessions: readonly Session[]) => {
    await Promise.allSettled(sessions.map(async (session) => {
      if (session.permissionModeState) applyPermissionModeState(session.id, session.permissionModeState, 'reconcile')
      else await reconcilePermissionModeState(session.id)
    }))
  }, [applyPermissionModeState, reconcilePermissionModeState])

  // Event processor hook - handles all agent events through pure functions
  const { processAgentEvent, clearStreamingState } = useEventProcessor()

  const syncSessionOptionsFromSession = useCallback((session: Session) => {
    setSessionOptions(prev => {
      const next = new Map(prev)
      const current = next.get(session.id)
      const merged = {
        ...defaultSessionOptions,
        ...current,
        permissionMode: session.permissionMode ?? defaultSessionOptions.permissionMode,
        thinkingLevel: session.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
        codingMode: session.codingMode === true,
      }

      const hasNonDefaultMode = merged.permissionMode !== defaultSessionOptions.permissionMode
      const hasNonDefaultThinking = merged.thinkingLevel !== DEFAULT_THINKING_LEVEL

      if (!hasNonDefaultMode && !hasNonDefaultThinking && !merged.codingMode && merged.permissionModeVersion == null) {
        next.delete(session.id)
      } else {
        next.set(session.id, merged)
      }

      return next
    })
  }, [])

  const refreshSessionFromServer = useCallback(async (sessionId: string): Promise<'refreshed' | 'preserved_stale_messages' | 'failed'> => {
    try {
      const fresh = await window.electronAPI.getSessionMessages(sessionId)
      if (!fresh) return 'failed'

      const prevSession = store.get(sessionAtomFamily(sessionId))
      const failedSends = failedSendsRef.current.get(sessionId)
      const preservedStaleMessages = !!prevSession && prevSession.messages.length > 0 && (!fresh.messages || fresh.messages.length === 0) && !isAllUnsent(prevSession.messages, failedSends ?? [])
      const nextSession = preservedStaleMessages
        ? { ...fresh, messages: prevSession.messages }
        : fresh

      clearStreamingState(sessionId)
      replaceLoadedSession(nextSession)
      syncSessionOptionsFromSession(nextSession)
      void reconcilePermissionModeState(sessionId)
      if (failedSends && !preservedStaleMessages) {
        failedSendsRef.current.delete(sessionId)
        const lost = undelivered(failedSends, prevSession?.messages ?? [], fresh.messages)
        if (lost.length > 0) takeBackSendsRef.current?.(sessionId, lost)
      }
      return preservedStaleMessages ? 'preserved_stale_messages' : 'refreshed'
    } catch (err) {
      console.error(`[App] Failed to refresh session ${sessionId}:`, err)
      return 'failed'
    }
  }, [clearStreamingState, replaceLoadedSession, syncSessionOptionsFromSession, reconcilePermissionModeState, store])
  refreshRef.current = refreshSessionFromServer

  /** What went wrong, or null. */
  const loadSessionsFromServer = useCallback(async (): Promise<unknown> => {
    setSessionLoadError(null)

    try {
      const loadedSessions = await window.electronAPI.getSessions()

      // Initialize per-session atoms and metadata map
      // NOTE: No sessionsAtom used - sessions are only in per-session atoms
      initializeSessions(loadedSessions)

      // Initialize unified sessionOptions from session data
      const optionsMap = new Map<string, SessionOptions>()
      for (const s of loadedSessions) {
        const hasNonDefaultMode = s.permissionMode && s.permissionMode !== 'ask'
        const hasNonDefaultThinking = s.thinkingLevel && s.thinkingLevel !== DEFAULT_THINKING_LEVEL
        if (hasNonDefaultMode || hasNonDefaultThinking || s.codingMode) {
          optionsMap.set(s.id, {
            permissionMode: s.permissionMode ?? 'ask',
            thinkingLevel: s.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
            codingMode: s.codingMode === true,
          })
        }
      }
      setSessionOptions(optionsMap)

      await reconcilePermissionModeStates(loadedSessions)

      setSessionsLoaded(true)

      if (initialSessionId && windowWorkspaceId) {
        const session = loadedSessions.find(s => s.id === initialSessionId)
        if (session) {
          navigate(routes.view.allSessions(session.id))
        }
      }
    } catch (err) {
      console.error('[App] Failed to load sessions:', err)
      const transportState = await window.electronAPI.getTransportConnectionState().catch(() => null)

      if (shouldTreatSessionLoadFailureAsTransportFallback(transportState)) {
        console.error('[App] Treating session load failure as transport fallback:', transportState)
        setSessionsLoaded(true)
        setSessionLoadError(null)
        return err
      }

      setSessionLoadError(formatSessionLoadFailure(err))
      setSessionsLoaded(true)
      return err
    }
    return null
  }, [initializeSessions, initialSessionId, reconcilePermissionModeStates, windowWorkspaceId])

  const refreshSessionListMetadataFromServer = useCallback(async (options: SessionListRefreshOptions = {}): Promise<Map<string, SessionMeta> | null> => {
    const {
      removeMissing = true,
      reason = 'manual-or-authoritative',
      selectedSessionId = null,
    } = options
    const beforeMetaMap = store.get(sessionMetaMapAtom)
    const beforeIds = new Set(beforeMetaMap.keys())
    const transportState = await window.electronAPI.getTransportConnectionState().catch(() => null)

    try {
      const sessions = await window.electronAPI.getSessions()
      const returnedIds = new Set(sessions.map(s => s.id))
      const missingIds = Array.from(beforeIds).filter(id => !returnedIds.has(id))
      const addedIds = sessions.map(s => s.id).filter(id => !beforeIds.has(id))
      const logPayload = {
        reason,
        removeMissing,
        windowWorkspaceId,
        selectedSessionId,
        beforeCount: beforeIds.size,
        returnedCount: sessions.length,
        beforeIds: summarizeIds(beforeIds),
        returnedIds: summarizeIds(returnedIds),
        missingIds: summarizeIds(missingIds),
        addedIds: summarizeIds(addedIds),
        beforeWorkspaceIds: workspaceDistribution(beforeMetaMap.values()),
        returnedWorkspaceIds: workspaceDistribution(sessions),
        transportState,
      }

      rendererLog.info('[App] Session list metadata refresh result', logPayload)
      if (!removeMissing && missingIds.length > 0) {
        rendererLog.warn('[App] Non-destructive refresh preserved sessions omitted by getSessions(): deleted meanwhile, a partial backend response or a workspace-context mismatch', logPayload)
        void deletedMeanwhile(missingIds, sessions.length, id => window.electronAPI.getSessionMetadata(id)).then(ids => { for (const id of ids) removeSession(id) })
      }

      const loadedSessionIds = store.get(loadedSessionsAtom)

      // Single transactional atom write — all cross-atom mutations happen
      // inside one Jotai write function so React subscribers see one
      // consistent update instead of intermediate states.
      const nextMetaMap = store.set(refreshSessionsMetadataAtom, { sessions, loadedSessionIds, removeMissing })

      // Sync app-level state (React hooks / non-atom concerns) after the atom transaction
      for (const session of sessions) {
        syncSessionOptionsFromSession(session)
      }
      await reconcilePermissionModeStates(sessions)

      return nextMetaMap
    } catch (err) {
      rendererLog.error('[App] Failed to refresh session list metadata after reconnect:', {
        reason,
        removeMissing,
        windowWorkspaceId,
        selectedSessionId,
        beforeCount: beforeIds.size,
        beforeIds: summarizeIds(beforeIds),
        beforeWorkspaceIds: workspaceDistribution(beforeMetaMap.values()),
        transportState,
        error: err,
      })
      return null
    }
  }, [store, syncSessionOptionsFromSession, reconcilePermissionModeStates, removeSession, windowWorkspaceId])

  // Stale session watchdog — catches stuck sessions that the reconnect protocol misses
  const { trackSessionActivity } = useStaleSessionRecovery({
    store,
    refreshSessionFromServer,
  })

  const DRAFT_SAVE_DEBOUNCE_MS = 500

  const resolveDefaultConnectionSlug = useCallback((connections: LlmConnectionWithStatus[]) => {
    return connections.find(c => c.isDefault)?.slug ?? connections[0]?.slug
  }, [])

  // The AI connections, and which one the workspace starts with: read when the workspace changes, and tried again while
  // the server does not answer. A connection that broke here left a chat without any model until the next reload.
  const readLlmConnections = useCallback(async (workspaceId: string | null, isCurrent: () => boolean) => {
    const connections = await window.electronAPI.listLlmConnectionsWithStatus()
    if (!isCurrent()) return
    setLlmConnections(connections)
    setDefaultLlmConnectionSlug(resolveDefaultConnectionSlug(connections))
    if (!workspaceId) return
    const settings = await window.electronAPI.getWorkspaceSettings(workspaceId)
    if (isCurrent()) setWorkspaceDefaultLlmConnection(settings?.defaultLlmConnection)
  }, [resolveDefaultConnectionSlug])
  const llmConnectionsRefused = useCallback((error: unknown, willRetry: boolean) => {
    if (!willRetry) console.error('[App] Failed to read the AI connections:', error)
  }, [])
  const refreshOfWorkspace = useKeptRead(windowWorkspaceId, readLlmConnections, llmConnectionsRefused)
  // Called after connection updates too, also in the setup, before there is a workspace
  const refreshLlmConnections = useCallback(
    () => windowWorkspaceId ? refreshOfWorkspace() : readLlmConnections(null, () => true).catch(error => llmConnectionsRefused(error, false)),
    [llmConnectionsRefused, readLlmConnections, refreshOfWorkspace, windowWorkspaceId],
  )

  // Handle onboarding completion
  const handleOnboardingComplete = useCallback(async () => {
    try {
      // Reload workspaces after onboarding
      const ws = await window.electronAPI.getWorkspaces()
      if (ws.length > 0) {
        // Switch to workspace in-place (no window close/reopen)
        await window.electronAPI.switchWorkspace(ws[0].id)
        setWindowWorkspaceId(ws[0].id)
        setWorkspaces(ws)
      } else {
        setWorkspaces(ws)
      }
    } catch (error) {
      console.error('[App] Failed to load workspaces after onboarding:', error)
      // Still transition to ready — the app can recover via reconnect
    }
    setAppState('ready')
  }, [])

  // "Skip for now" in a cloud workspace: a reload or a link into the workspace does not ask again
  const handleOnboardingSkip = useCallback(async () => {
    const workspaceId = await readWorkspaceId().catch(() => null)
    if (workspaceId) rememberAiSetupSkipped(workspaceId)
    await handleOnboardingComplete()
  }, [handleOnboardingComplete])

  // Onboarding hook — onConfigSaved fires immediately when billing is saved,
  // ensuring connection state updates before the wizard closes.
  const onboarding = useOnboarding({
    onComplete: handleOnboardingComplete,
    onConfigSaved: refreshLlmConnections,
    initialSetupNeeds: setupNeeds || undefined,
  })

  // Reauth login handler - placeholder (reauth is not currently used)
  const handleReauthLogin = useCallback(async () => {
    // Re-check setup needs
    const needs = await window.electronAPI.getSetupNeeds()
    if (needs.isFullyConfigured) {
      setAppState('ready')
    } else {
      setSetupNeeds(needs)
      setAppState('onboarding')
    }
  }, [])

  // Reauth reset handler - open reset confirmation dialog
  const handleReauthReset = useCallback(() => {
    setShowResetDialog(true)
  }, [])

  // Check auth state and get window's workspace ID on mount
  useEffect(() => {
    const initialize = async () => {
      try {
        // Get this window's workspace ID (passed via URL query param from main process)
        const wsId = await window.electronAPI.getWindowWorkspace()
        setWindowWorkspaceId(wsId)
        // The signed-in web app can open before a cloud workspace is selected.
        // Provider setup belongs to a workspace, never to the organisation menu.
        if (!wsId && peekAppHost()?.workspaceMenu) {
          setAppState('ready')
          return
        }

        const needs = await askSetupNeeds(() => window.electronAPI.getSetupNeeds(), providerHost)
        // the workspace did not answer: it opens, and catches up once it is connected again
        if (!needs) return setAppState('ready')
        setSetupNeeds(needs)

        // New user or needs setup: the onboarding, once for a cloud workspace whose setup was skipped
        const workspaceId = needs.isFullyConfigured || providerHost !== 'cloud' ? wsId : await readWorkspaceId()
        setAppState(stateAtStart({ isFullyConfigured: needs.isFullyConfigured, providerHost, workspaceId }))
      } catch (error) {
        console.error('Failed to check auth state:', error)
        // If check fails, show onboarding to be safe
        setAppState('onboarding')
      }
    }

    initialize()
  }, [])

  // Session selection state
  const [sessionSelection, setSession] = useSession()

  // Notification system - shows native OS notifications and badge count
  const handleNavigateToSession = useCallback((sessionId: string) => {
    // Navigate to the session via central routing (uses allSessions filter)
    navigate(routes.view.allSessions(sessionId))
  }, [])

  const { isWindowFocused, showSessionNotification } = useNotifications({
    workspaceId: windowWorkspaceId,
    // NOTE: sessions removed - hook now uses sessionMetaMapAtom internally
    // to prevent closures from retaining full message arrays
    onNavigateToSession: handleNavigateToSession,
    enabled: notificationsEnabled,
  })

  // Load workspaces, sessions, model, notifications setting, and drafts when app is ready
  useEffect(() => {
    if (appState !== 'ready') return

    // The connection to a workspace in the cloud may break while the page opens: what got no answer is asked for again
    const stops: Array<() => void> = []
    const readAtStart = (what: string, read: KeptReadOptions['read']): Promise<void> => {
      const kept = keepReadUntilAnswered({
        read,
        onNothing: (error, willRetry) => { if (!willRetry) console.error(`[App] Failed to read the ${what}:`, error) },
        onReconnected: window.electronAPI.onReconnected?.bind(window.electronAPI),
      })
      stops.push(kept.stop)
      return kept.refresh()
    }

    void readAtStart('workspaces', async (isCurrent) => {
      const all = await window.electronAPI.getWorkspaces()
      if (isCurrent()) setWorkspaces(all)
    })
    window.electronAPI.getNotificationsEnabled().then(setNotificationsEnabled).catch(() => {})

    // Show actionable toast for missing system dependencies (Windows only)
    window.electronAPI.getSystemWarnings().then((warnings) => {
      if (warnings.vcredistMissing) {
        toast.warning(t('toast.vcRedistNotFound'), {
          description: t('toast.vcRedistNotFoundDesc'),
          duration: Infinity,
          action: {
            label: t('appNotices.install'),
            onClick: () => window.electronAPI.openUrl(warnings.downloadUrl ?? 'https://aka.ms/vs/17/release/vc_redist.x64.exe'),
          },
        })
      }
    }).catch(() => { /* non-fatal startup check */ })
    const sessionsListed = readAtStart('chats', async () => {
      const problem = await loadSessionsFromServer()
      if (problem) throw problem
    })
    // With a workspace they are read already (refreshOfWorkspace)
    if (!windowWorkspaceId) void refreshLlmConnections()
    // Load persisted input drafts into ref (no re-render needed).
    // Attachment files are not read here — hydration happens lazily when the session
    // is opened so app startup isn't delayed by reading potentially large files.
    void readAtStart('drafts', async (isCurrent) => {
      const drafts = await window.electronAPI.getAllDrafts()
      if (!isCurrent()) return
      draftsArrivedRef.current = true
      // What the page before could not tell the server is newer than what the server has, and what was typed while they were on their way is newer still
      const untold = overReload.take()
      if (Object.keys(drafts).length + Object.keys(untold).length > 0) {
        sessionDraftsRef.current = new Map([...Object.entries({ ...drafts, ...untold }), ...sessionDraftsRef.current])
        Object.keys(untold).forEach(sessionId => schedulePersistDraftRef.current?.(sessionId))
        window.dispatchEvent(new CustomEvent(DRAFTS_LOADED_EVENT))
      }
      // Messages that were on their way when the page before went: the chat as the server has it tells whether they arrived
      const onTheirWay = sendsKept.take()
      for (const [sessionId, sends] of onTheirWay) failedSendsRef.current.set(sessionId, [...sends, ...(failedSendsRef.current.get(sessionId) ?? [])])
      if (onTheirWay.length > 0) void sessionsListed.then(() => { for (const [sessionId] of onTheirWay) unsettled.settle(sessionId) })
    })
    return () => stops.forEach(stop => stop())
  }, [appState, loadSessionsFromServer, overReload, refreshLlmConnections, sendsKept, unsettled, windowWorkspaceId])

  // Subscribe to LLM connections change events (live updates when models are fetched)
  useEffect(() => {
    const cleanup = window.electronAPI.onLlmConnectionsChanged(() => {
      void refreshLlmConnections()
    })
    return () => { cleanup() }
  }, [refreshLlmConnections])
  // The connection that the workspace starts with is one of its settings
  useSettingsOfOthers(windowWorkspaceId, () => void refreshLlmConnections())

  // Listen for session events - uses centralized event processor for consistent state transitions
  //
  // SOURCE OF TRUTH LOGIC:
  // - During streaming (atom.isProcessing = true): Atom is source of truth
  //   All events read from and write to atom. This preserves streaming data.
  // - When not streaming: React state is source of truth
  //   Events read/write React state, which syncs to atoms via useEffect.
  // - Handoff events (complete, error, etc.): End streaming, sync atom → React state
  //
  // This is simpler and more robust than checking event types - we just ask
  // "is this session currently streaming?" and route accordingly.
  useEffect(() => {
    // Handoff events signal end of streaming - need to sync back to React state
    // Also includes todo_state_changed so status updates immediately reflect in sidebar
    // async_operation included so shimmer effect on session titles updates in real-time
    const handoffEventTypes = new Set(['complete', 'error', 'interrupted', 'typed_error', 'session_status_changed', 'session_metadata_changed', 'session_flagged', 'session_unflagged', 'name_changed', 'labels_changed', 'title_generated', 'async_operation'])

    // A project move sends one project_id_changed per chat it moved (a family or a whole selection):
    // apply a burst as one session-list update instead of a list re-render per chat. Any other event
    // applies the pending ones first, so the order of events is kept.
    const projectChanges = createKeyedBatcher<string | null>((batch) => {
      const metaMap = new Map(store.get(sessionMetaMapAtom))
      for (const [sessionId, projectId] of batch) {
        const current = store.get(sessionAtomFamily(sessionId))
        if (!current) continue
        const { session } = processAgentEvent({ type: 'project_id_changed', sessionId, projectId }, current, windowWorkspaceId ?? '')
        updateSessionDirect(sessionId, () => session)
        metaMap.set(sessionId, extractSessionMeta(session))
      }
      store.set(sessionMetaMapAtom, metaMap)
    }, PROJECT_EVENT_BATCH_MS)

    // Helper to handle side effects (same logic for both paths)
    // Put text back into a chat's message box (its draft, and the box itself when it is on
    // screen): after what is typed there, or in its place (`replace`: a restored checkpoint)
    const restoreToInput = (sessionId: string, text: string, replace = false) => {
      const existingDraft = sessionDraftsRef.current.get(sessionId)
      const restored = replace
        ? coerceInputText(text)
        : appendRestoredInput(existingDraft?.text, text)
      handleInputChange(sessionId, restored)
      // handleInputChange updates the ref but ChatPage has local state.
      // Dispatch a custom event so ChatPage re-reads the draft.
      window.dispatchEvent(new CustomEvent('craft:restore-input', {
        detail: { sessionId, text: restored },
      }))
    }
    restoreInputRef.current = (sessionId, text) => restoreToInput(sessionId, text)

    // The agent waits for the user: a notification, unless the chat is one of the app's own helpers
    const notifyNeedsInput = (event: SessionEvent) => {
      const session = store.get(sessionAtomFamily(event.sessionId))
      const body = needsInputBody(event, t)
      if (session && !session.hidden && body !== null) showSessionNotification(session, body, 'needsInput')
    }

    const handleEffects = (effects: Effect[], sessionId: string, eventType: string) => {
      for (const effect of effects) {
        switch (effect.type) {
          case 'permission_request': {
            // Native notification for approval-required pauses (same gating as completion notifications)
            notifyNeedsInput({ type: 'permission_request', sessionId, request: effect.request })
            break
          }
          case 'permission_answered': {
            // usePendingInputs handles closures from every window and the local RPC response.
            break
          }
          case 'permission_mode_changed': {
            if (typeof effect.modeVersion === 'number' && effect.changedAt && effect.changedBy) {
              applyPermissionModeState(effect.sessionId, {
                permissionMode: effect.permissionMode,
                previousPermissionMode: effect.previousPermissionMode,
                modeVersion: effect.modeVersion,
                changedAt: effect.changedAt,
                changedBy: effect.changedBy,
              }, 'event')
            } else {
              // Backward compatibility: apply mode optimistically then reconcile authoritative state.
              setSessionOptions(prevOpts => {
                const next = new Map(prevOpts)
                const current = next.get(effect.sessionId) ?? defaultSessionOptions
                next.set(effect.sessionId, { ...current, permissionMode: effect.permissionMode })
                return next
              })
              void reconcilePermissionModeState(effect.sessionId)
            }
            break
          }
          case 'coding_mode_changed': {
            // Another window or client changed it (this one already applied it optimistically)
            setSessionOptions(prevOpts => {
              const next = new Map(prevOpts)
              next.set(effect.sessionId, mergeSessionOptions(next.get(effect.sessionId), { codingMode: effect.codingMode }))
              return next
            })
            break
          }
          case 'thinking_level_changed': {
            // The session's profile set its level (PRV-03); keep the thinking picker in step
            setSessionOptions(prevOpts => {
              const next = new Map(prevOpts)
              next.set(effect.sessionId, mergeSessionOptions(next.get(effect.sessionId), { thinkingLevel: effect.thinkingLevel }))
              return next
            })
            break
          }
          case 'credential_request': {
            setPendingCredentials(prevCreds => {
              const next = new Map(prevCreds)
              const existingQueue = next.get(sessionId) || []
              next.set(sessionId, [...existingQueue, effect.request])
              return next
            })

            // The agent is paused until the user enters a credential
            notifyNeedsInput({ type: 'credential_request', sessionId, request: effect.request })
            break
          }
          case 'restore_input': {
            // Queued messages removed from chat on abort (added after the draft), or a restored
            // checkpoint's prompt (in place of the draft). Somebody else's goes into their box, not into this one.
            if (!restoresIntoThisBox(effect.member, peekAppHost()?.memberId)) break
            restoreToInput(sessionId, effect.text, effect.replace)
            // ...replying as it did. A restored prompt takes the box's place, its reply (or none)
            // too; queued messages never take the place of a reply the box already has.
            if (effect.replace) {
              store.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, effect.replyTo ?? null))
            } else if (effect.replyTo && !store.get(replyDraftsAtom)[sessionId]) {
              store.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, effect.replyTo!))
            }
            break
          }
          case 'take_back_input': {
            // Undo rewind: the prompt is in the chat again, so it would be sent twice from the box
            if (!holdsOnlyRestored(sessionDraftsRef.current.get(sessionId)?.text, effect.text)) break
            restoreToInput(sessionId, '', true)
            store.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, null))
            break
          }
          case 'stopped_by_user': {
            // Stop: messages queued with Ctrl+Enter go back into the box instead of being sent
            const taken = takeAllQueuedText(store.get(queuedMessagesAtom), sessionId)
            if (taken.text || taken.attachments.length > 0) {
              store.set(queuedMessagesAtom, taken.state)
              if (taken.text) restoreToInput(sessionId, taken.text)
              // ...with the reply it was, unless the box already replies to another message
              if (taken.replyTo && !store.get(replyDraftsAtom)[sessionId]) {
                store.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, taken.replyTo!))
              }
              if (taken.attachments.length > 0) putFilesIntoRef.current?.(sessionId, taken.attachments)
            }
            break
          }
          case 'toast_error': {
            toast.error(effect.message)
            break
          }
          case 'refresh_session': {
            // THR-12: Undo rewind put the conversation back on the server.
            void refreshSessionFromServer(effect.sessionId)
            break
          }
        }
      }

      // The turn completed: the next message queued with Ctrl+Enter goes now, as in Claude Code
      if (eventType === 'complete') {
        const next = takeQueuedMessage(store.get(queuedMessagesAtom), sessionId)
        if (next.message) {
          const queued = next.message
          store.set(queuedMessagesAtom, next.state)
          setTimeout(() => { void sendQueuedMessageRef.current?.(sessionId, queued) }, 0)
        }
      }

      // Clear pending permissions and credentials on complete
      if (eventType === 'complete') {
        setPendingCredentials(prevCreds => {
          if (prevCreds.has(sessionId)) {
            const next = new Map(prevCreds)
            next.delete(sessionId)
            return next
          }
          return prevCreds
        })
      }
    }

    const cleanup = window.electronAPI.onSessionEvent((event: SessionEvent) => {
      if (!('sessionId' in event)) return

      const sessionId = event.sessionId
      const workspaceId = windowWorkspaceId ?? ''

      if (event.type === 'project_id_changed') {
        projectChanges.add(sessionId, event.projectId)
        return
      }
      projectChanges.flush()

      // Session lifecycle events are handled explicitly (not by the agent event processor).
      if (event.type === 'session_created') {
        window.electronAPI.getSessionMessages(sessionId)
          .then((createdSession: Session | null) => {
            if (createdSession) {
              const existingMeta = store.get(sessionMetaMapAtom).has(sessionId)
              if (existingMeta) {
                replaceLoadedSession(createdSession)
              } else {
                addSession(createdSession)
              }
              syncSessionOptionsFromSession(createdSession)
              return
            }
            return window.electronAPI.getSessions().then(initializeSessions)
          })
          .catch((error: unknown) => console.error('Failed to handle session_created event:', error))
        return
      }

      if (event.type === 'session_deleted') {
        removeSession(sessionId)
        return
      }

      // Suggest next message: the grey guess in the chat's empty message box (until a message is sent)
      if (event.type === 'prompt_suggestion') {
        store.set(promptSuggestionsAtom, state => withPromptSuggestion(state, sessionId, { text: event.suggestion, messageId: event.messageId }))
        return
      }
      if (event.type === 'user_message') {
        store.set(promptSuggestionsAtom, state => withoutPromptSuggestion(state, sessionId))
      }

      // A `/btw` side answer streamed further or finished (MSH-19): it only updates the side pane
      if (event.type === 'btw_update') {
        store.set(upsertBtwExchangeAtom, { sessionId, exchange: event.exchange })
        return
      }

      // An MCP server asks for input (MCP-07): a form in the session's composer until it is closed
      if (event.type === 'elicitation_request') {
        store.set(addPendingElicitationAtom, event.request)
        notifyNeedsInput(event)
        return
      }
      // The agent asks the user (ask_followup_question / ask_questions): a card in the composer until answered
      if (event.type === 'user_question_request') {
        store.set(addPendingUserQuestionAtom, event.request)
        notifyNeedsInput(event)
        return
      }
      if (event.type === 'user_question_closed') {
        const waiting = store.get(pendingUserQuestionsAtom)[sessionId]?.some(r => r.requestId === event.requestId)
        store.set(removePendingUserQuestionAtom, { sessionId, requestId: event.requestId })
        if (event.withdrawn && waiting) toast.info(t('userQuestion.withdrawn'))
        return
      }
      if (event.type === 'elicitation_closed') {
        const waiting = store.get(pendingElicitationsAtom)[sessionId]?.find(r => r.requestId === event.requestId)
        store.set(removePendingElicitationAtom, { sessionId, requestId: event.requestId })
        // The server withdrew it (or the turn stopped) while the form was open: nothing entered was sent
        if (event.withdrawn && waiting) toast.info(t('mcp.elicitation.withdrawn', { serverName: waiting.serverName }))
        return
      }

      const agentEvent = event as unknown as AgentEvent

      // Background-task activity only updates a chip: it is not turn traffic (no watchdog reset, no
      // session/message processing, which would re-render the session for every progress tick).
      if (event.type === 'task_activity') {
        handleBackgroundTaskEvent(store, sessionId, event, agentEvent)
        return
      }

      // Track activity for stale session watchdog
      trackSessionActivity(sessionId)

      // Dispatch a wakeup when compaction completes. FreeFormInput still checks
      // persisted readiness and claims dispatch atomically; this event alone is
      // not proof that Accept & Compact may execute the plan.
      if (event.type === 'info' && event.statusType === 'compaction_complete') {
        window.dispatchEvent(new CustomEvent('craft:compaction-complete', {
          detail: { sessionId }
        }))
      }
      // A /goal line: the session's goal may have changed (the composer's goal chip reads it again)
      if (event.type === 'info' && event.goalEvent) {
        window.dispatchEvent(new CustomEvent(GOAL_CHANGED_EVENT, { detail: { sessionId } }))
      }

      // Check if session is currently streaming (atom is source of truth)
      const atomSession = store.get(sessionAtomFamily(sessionId))
      const isStreaming = atomSession?.isProcessing === true
      const isHandoff = handoffEventTypes.has(event.type)

      // During streaming OR for handoff events: use atom as source of truth
      // This ensures all events during streaming see the complete state
      if (isStreaming || isHandoff) {
        const currentSession = atomSession ?? null

        // Process the event
        const { session: updatedSession, effects } = processAgentEvent(
          agentEvent,
          currentSession,
          workspaceId
        )

        // Update atom directly (UI sees update immediately)
        updateSessionDirect(sessionId, () => updatedSession)

        // Handle side effects
        handleEffects(effects, sessionId, event.type)

        // Handle background task events
        handleBackgroundTaskEvent(store, sessionId, event, agentEvent)

        // For handoff events, update metadata map for list display
        // NOTE: No sessionsAtom to sync - atom and metadata are the source of truth
        if (isHandoff) {
          // Update metadata map
          const metaMap = store.get(sessionMetaMapAtom)
          const newMetaMap = new Map(metaMap)
          newMetaMap.set(sessionId, extractSessionMeta(updatedSession))
          store.set(sessionMetaMapAtom, newMetaMap)

          // Show notification on complete (when window is not focused)
          // Skip hidden sessions (mini-agent sessions) - they shouldn't trigger notifications
          if (event.type === 'complete' && !updatedSession.hidden) {
            // Success, failure (ended on an error) or needs input (ended on a plan / sign-in)
            const kind = classifyTurnEnd(updatedSession.messages)
            const preview = turnEndPreview(updatedSession.messages, kind, stripMarkdown)
            showSessionNotification(updatedSession, preview, kind)

            // In-app complement to the OS notification: when a *background*
            // session (one not shown in any open panel) finishes, queue a chip
            // above the chat. The OS notification above is suppressed while the
            // window is focused, so the chip is the only completion signal then.
            if (
              store.get(showBackgroundFinishedChipAtom) &&
              !store.get(visibleSessionIdsAtom).has(sessionId)
            ) {
              store.set(pushBackgroundFinishedAtom, {
                sessionId,
                title: getSessionTitle(updatedSession),
                finishedAt: Date.now(),
              })
            }
          }
        }

        return
      }

      // Not streaming: use per-session atoms directly (no sessionsAtom)
      const currentSession = store.get(sessionAtomFamily(sessionId))

      const { session: updatedSession, effects } = processAgentEvent(
        agentEvent,
        currentSession,
        workspaceId
      )

      // Handle side effects
      handleEffects(effects, sessionId, event.type)

      // Handle background task events
      handleBackgroundTaskEvent(store, sessionId, event, agentEvent)

      // Update per-session atom
      updateSessionDirect(sessionId, () => updatedSession)

      // Update metadata map
      const metaMap = store.get(sessionMetaMapAtom)
      const newMetaMap = new Map(metaMap)
      newMetaMap.set(sessionId, extractSessionMeta(updatedSession))
      store.set(sessionMetaMapAtom, newMetaMap)
    })

    return () => {
      cleanup()
      projectChanges.flush()
    }
  }, [
    processAgentEvent,
    trackSessionActivity,
    windowWorkspaceId,
    store,
    updateSessionDirect,
    replaceLoadedSession,
    showSessionNotification,
    t,
    initializeSessions,
    addSession,
    removeSession,
    syncSessionOptionsFromSession,
    applyPermissionModeState,
    reconcilePermissionModeState,
    refreshSessionFromServer,
  ])

  // Transport reconnect recovery — refresh session metadata plus active/processing
  // session content after stale reconnects.
  useEffect(() => {
    const cleanup = window.electronAPI.onReconnected(async (isStale: boolean) => {
      if (!isStale) {
        // Server replayed buffered events — we're caught up. Only a message that was under way may be nowhere: what arrived is in its chat by now
        console.info('[App] Reconnected with event replay — no refresh needed')
        for (const sessionId of failedSendsRef.current.keys()) unsettled.settle(sessionId, 2_000)
        return
      }

      console.warn('[App] Stale reconnect — refreshing session metadata and active/processing sessions')

      const refreshedMetaMap = await refreshSessionListMetadataFromServer({
        removeMissing: false,
        reason: 'stale-reconnect',
        selectedSessionId: sessionSelection.selected,
      })
      const metaMap = refreshedMetaMap ?? store.get(sessionMetaMapAtom)
      const refreshIds = getSessionsToRefreshAfterStaleReconnect(metaMap, sessionSelection.selected)

      console.info(`[App] Stale reconnect — refreshing ${refreshIds.length} session(s):`, refreshIds)

      // Refresh full message content only for the active session plus any
      // session still marked processing after the metadata refresh.
      for (const sessionId of refreshIds) {
        let refreshResult = await refreshSessionFromServer(sessionId)
        if (refreshResult !== 'refreshed') {
          // Server may need time to restart session subprocess after reconnect,
          // or it may still be lazily loading session messages.
          for (const delay of [2000, 4000]) {
            console.warn(`[App] Retrying session refresh for ${sessionId} after ${delay}ms (${refreshResult})`)
            await new Promise(r => setTimeout(r, delay))
            refreshResult = await refreshSessionFromServer(sessionId)
            if (refreshResult === 'refreshed') break
          }
        }
      }
      // Those that did not answer yet, and the chats that are not on the screen
      for (const sessionId of failedSendsRef.current.keys()) unsettled.settle(sessionId)

      // Final fallback: if the active session is still empty, force a reload
      // even when the session is already marked loaded.
      if (sessionSelection.selected) {
        const session = store.get(sessionAtomFamily(sessionSelection.selected))
        if (session && (!session.messages || session.messages.length === 0)) {
          console.warn('[App] Active session still has no messages after stale reconnect refresh — forcing message reload')
          await store.set(forceSessionMessagesReloadAtom, sessionSelection.selected)
        } else if (session) {
          console.info(`[App] Stale reconnect recovery complete — active session has ${session.messages?.length ?? 0} messages`)
        }
      }

    })

    return cleanup
  }, [store, sessionSelection.selected, refreshSessionFromServer, refreshSessionListMetadataFromServer, unsettled])

  // Listen for menu bar events
  useEffect(() => {
    const unsubNewChat = window.electronAPI.onMenuNewChat(() => {
      setMenuNewChatTrigger(n => n + 1)
    })
    const unsubSettings = window.electronAPI.onMenuOpenSettings(() => {
      handleOpenSettings()
    })
    const unsubShortcuts = window.electronAPI.onMenuKeyboardShortcuts(() => {
      navigate(routes.view.settings('shortcuts'))
    })
    const unsubOutput = window.electronAPI.onMenuOpenOutput(() => {
      navigate(routes.view.settings('output'))
    })
    return () => {
      unsubNewChat()
      unsubSettings()
      unsubShortcuts()
      unsubOutput()
    }
  }, [])

  // The chats this window made: an empty one goes away when it is left (`handleAutoDeleteEmptySession`)
  const [createdHere] = useState(() => chatsMadeHere())
  const sharedWorkspace = useSharedWorkspace()

  const handleCreateSession = useCallback(async (workspaceId: string, options?: import('../shared/types').CreateSessionOptions): Promise<Session> => {
    const session = await window.electronAPI.createSession(workspaceId, options)
    // Add to per-session atom and metadata map (no sessionsAtom)
    addSession(session)
    syncSessionOptionsFromSession(session)
    createdHere.add(session.id)

    return session
  }, [addSession, createdHere, syncSessionOptionsFromSession])

  // Deep link navigation is initialized later after handleInputChange is defined

  const handleDeleteSession = useCallback(async (sessionId: string, skipConfirmation = false): Promise<boolean> => {
    // Show confirmation dialog before deleting (unless skipped or session is empty)
    if (!skipConfirmation) {
      // Check if session has any messages using session metadata from Jotai store
      // We use store.get() instead of closing over sessions to prevent memory leaks
      // (closures would retain the full sessions array with all messages)
      const metaMap = store.get(sessionMetaMapAtom)
      const meta = metaMap.get(sessionId)
      // Session is empty if it has no lastFinalMessageId (no assistant responses) and no name (set on first user message)
      const isEmpty = !meta || (!meta.lastFinalMessageId && !meta.name)

      if (!isEmpty) {
        const confirmed = await window.electronAPI.showDeleteSessionConfirmation(meta?.name || 'Untitled')
        if (!confirmed) return false
      }
    }

    await window.electronAPI.deleteSession(sessionId)
    // Remove from per-session atom and metadata map (no sessionsAtom)
    removeSession(sessionId)
    return true
  }, [store, removeSession])

  // Auto-delete handler for empty sessions (fire-and-forget, no confirmation)
  const handleAutoDeleteEmptySession = useCallback((sessionId: string) => {
    if (!discardsWhenLeft(sessionId, { shared: sharedWorkspace, createdHere })) return
    // What was just taken out of the box counts too: the server looks at the kept drafts
    draftSavesRef.current.get(sessionId)?.flush()
    window.electronAPI.deleteSession(sessionId, { ifUnused: true })
      .then(answer => { if (!answer?.kept) removeSession(sessionId) })
      .catch(error => console.warn('[App] An empty chat was not deleted:', error))
  }, [createdHere, removeSession, sharedWorkspace])

  /** Shows a change to a chat at once and sends it; a refused one (a viewer's) is taken back. */
  const changeSession = useCallback((sessionId: string, change: Partial<Session>, command: ShownSessionCommand) => {
    void changeAtOnce(
      () => store.get(sessionAtomFamily(sessionId)),
      values => updateSessionById(sessionId, values),
      change,
      () => window.electronAPI.sessionCommand(sessionId, command),
    )
  }, [store, updateSessionById])

  const handleFlagSession = useCallback((sessionId: string) => {
    changeSession(sessionId, { isFlagged: true }, { type: 'flag' })
  }, [changeSession])

  const handleUnflagSession = useCallback((sessionId: string) => {
    changeSession(sessionId, { isFlagged: false }, { type: 'unflag' })
  }, [changeSession])

  const handleArchiveSession = useCallback((sessionId: string) => {
    changeSession(sessionId, { isArchived: true, archivedAt: hostNow() }, { type: 'archive' })
  }, [changeSession])

  const handleUnarchiveSession = useCallback((sessionId: string) => {
    changeSession(sessionId, { isArchived: false, archivedAt: undefined }, { type: 'unarchive' })
  }, [changeSession])

  /**
   * Set which session user is actively viewing (for unread state machine).
   * Called when user navigates to a session. Main process uses this to determine
   * whether to mark new assistant messages as unread.
   */
  const viewingRef = useRef<string | null>(null)
  const handleSetActiveViewingSession = useCallback((sessionId: string) => {
    // Optimistic UI update: clear hasUnread immediately
    updateSessionById(sessionId, { hasUnread: false })
    // Tell main process user is viewing this session (a cloud workspace refuses it from a viewer, who keeps no unread state)
    viewingRef.current = sessionId
    window.electronAPI.sessionCommand(sessionId, { type: 'setActiveViewing', workspaceId: windowWorkspaceId ?? '' }).catch(() => {})
  }, [updateSessionById, windowWorkspaceId])

  const handleEndActiveViewing = useCallback((sessionId: string) => {
    if (viewingRef.current !== sessionId) return
    viewingRef.current = null
    window.electronAPI.sessionCommand(sessionId, { type: 'setActiveViewing', workspaceId: windowWorkspaceId ?? '', viewing: false }).catch(() => {})
  }, [windowWorkspaceId])

  // The server forgets what this window shows when the connection breaks off
  useEffect(() => window.electronAPI.onReconnected(() => {
    if (viewingRef.current) handleSetActiveViewingSession(viewingRef.current)
  }), [handleSetActiveViewingSession])

  const handleMarkSessionRead = useCallback((sessionId: string) => {
    // Update hasUnread flag (primary source of truth for NEW badge)
    // Also update lastReadMessageId for backwards compatibility
    updateSessionById(sessionId, (s) => {
      const lastFinalId = s.messages.findLast(
        m => (m.role === 'assistant' || m.role === 'plan') && !m.isIntermediate
      )?.id
      return {
        hasUnread: false,
        ...(lastFinalId ? { lastReadMessageId: lastFinalId } : {}),
      }
    })
    window.electronAPI.sessionCommand(sessionId, { type: 'markRead' }).catch(() => {})
  }, [updateSessionById])

  const handleMarkSessionUnread = useCallback((sessionId: string) => {
    // Set hasUnread flag (primary source of truth for NEW badge)
    changeSession(sessionId, { hasUnread: true, lastReadMessageId: undefined }, { type: 'markUnread' })
  }, [changeSession])

  const handleMarkAllSessionsRead = useCallback(() => {
    if (!windowWorkspaceId) return
    // The server leaves out the same ones: an archived chat keeps its state, a working one gets a new answer anyway
    const unread = [...store.get(sessionMetaMapAtom).values()]
      .filter(meta => meta.workspaceId === windowWorkspaceId && meta.hasUnread && isListedChat(meta) && !meta.isArchived && !meta.isProcessing)
      .map(meta => meta.id)
    const show = (hasUnread: boolean) => unread.forEach(id => updateSessionById(id, { hasUnread }))
    show(false)
    window.electronAPI.markAllSessionsRead(windowWorkspaceId).catch(() => show(true))
  }, [store, updateSessionById, windowWorkspaceId])

  const handleSessionStatusChange = useCallback((sessionId: string, state: SessionStatus) => {
    changeSession(sessionId, { sessionStatus: state }, { type: 'setSessionStatus', state })
  }, [changeSession])

  const handleRenameSession = useCallback((sessionId: string, name: string) => {
    changeSession(sessionId, { name }, { type: 'rename', name })
  }, [changeSession])

  const sendMessageNow = useCallback(async (sessionId: string, rawMessage: string, attachments?: FileAttachment[], skillSlugs?: string[], rawExternalBadges?: ContentBadge[], sendOptions?: Pick<SendMessageOptions, 'intent' | 'replyTo'>) => {
    // A reply the box handed over (taken before any await, so no other send can carry it)
    const replyTo = sendOptions?.replyTo ?? takeOutgoingReply(sessionId)
    let optimisticId: string | null = null
    // What was handed to the connection; before that, nothing of the message can have left
    let handedOver: string | null = null
    let wasProcessing = false
    const underWay: FailedSend = { messageId: '', content: rawMessage, text: rawMessage, attachments, replyTo }
    sendsUnderWayRef.current.set(underWay, sessionId)
    try {
      // Step 0: Attach chat context — editor selections added with Cmd/Ctrl+L and `#code`,
      // `#current`… tokens — as collapsed `<context>` blocks at the end of the message.
      const context = await expandChatContext(sessionId, rawMessage)
      if (context.empty.length > 0) {
        toast.info(t('workbench.contextEmpty', { providers: context.empty.map(id => `#${id}`).join(', ') }))
      }
      for (const failure of context.failed) {
        toast.error(t('chatContext.failed', { token: failure.token, error: failure.error }))
      }
      const message = context.message
      const externalBadges = context.badges.length > 0 ? [...(rawExternalBadges ?? []), ...context.badges] : rawExternalBadges
      // Capture pre-send processing state so we can flag mid-stream sends
      // for the queued badge (#616 follow-up — covers Pi steer path which
      // returns status 'accepted', not 'queued').
      const sessionBeforeSend = store.get(sessionAtomFamily(sessionId))
      const sendingMidStream = sessionBeforeSend?.isProcessing === true
      wasProcessing = sendingMidStream
      // Spec agent: the first message is the spec request; it carries the Feature / Bug choice
      // made in the composer's agent picker (the server creates the spec folder of that type)
      const specType = sessionBeforeSend?.agentId === SPEC_AGENT_ID && !sessionBeforeSend.messages.some(m => m.role === 'user')
        ? store.get(specTypeBySessionAtom)[sessionId] ?? 'feature'
        : undefined

      // Step 1: Store attachments and get persistent metadata
      let storedAttachments: StoredAttachment[] | undefined
      let processedAttachments: FileAttachment[] | undefined

      if (attachments?.length) {
        // Store each attachment to disk (generates thumbnails, converts Office→markdown)
        // Use allSettled so one failure doesn't kill all attachments
        const storeResults = await Promise.allSettled(
          attachments.map(a => window.electronAPI.storeAttachment(sessionId, toStore(a)))
        )

        // No connection: the message goes back into the box with its files, instead of on without them
        const noConnection = storeResults.find(result => result.status === 'rejected' && isConnectionLoss(result.reason))
        if (noConnection) throw (noConnection as PromiseRejectedResult).reason

        // Filter successful stores, warn about failures
        storedAttachments = []
        const successfulAttachments: FileAttachment[] = []
        storeResults.forEach((result, i) => {
          if (result.status === 'fulfilled') {
            storedAttachments!.push(result.value)
            successfulAttachments.push(attachments[i])
          } else {
            console.warn(`Failed to store attachment "${attachments[i].name}":`, result.reason)
          }
        })

        // The message goes without the files that were not stored: the chat names each, with the reason
        const failed = storeResults.flatMap((result, i) => (result.status === 'rejected' ? [{ name: attachments[i].name, error: result.reason as unknown }] : []))
        if (failed.length > 0) {
          updateSessionById(sessionId, (s) => ({
            messages: [...s.messages, {
              id: generateMessageId(),
              role: 'warning' as const,
              content: attachmentsNotSentText(failed.map(f => f.name), failed.map(f => f.error), t),
              timestamp: timestampAtEnd(s.messages)
            }]
          }))
        }

        // Step 2: what the message says of them: where each lies (the agent reads them there) and what it became
        const sent = toSend(successfulAttachments, storedAttachments)
        processedAttachments = sent.attachments
        storedAttachments = sent.stored
      }

      // Step 3: Extract badges from mentions (sources/skills) with embedded icons
      // Badges are self-contained for display in UserMessageBubble and viewer
      // Merge with any externally provided badges (e.g., from EditPopover context badges)
      // Use workspace slug (not UUID) for skill qualification - SDK expects "workspaceSlug:skillSlug"
      // (none inside the context blocks: terminal output or code can print an "@name")
      const mentionBadges: ContentBadge[] = (windowWorkspaceSlug
        ? extractBadges(message, skills, sources, windowWorkspaceSlug)
        : []
      ).filter(b => !context.badges.some(c => b.start < c.end && b.end > c.start))
      const badges: ContentBadge[] = [...(externalBadges || []), ...mentionBadges]

      // Step 4.1: Detect SDK slash commands (e.g., /compact) and create command badges
      // This makes /compact render as an inline badge rather than raw text
      const commandMatch = message.match(/^\/([a-z]+)(\s|$)/i)
      const commandLabel = commandMatch?.[1].toLowerCase() === 'compact' ? 'Compact'
        // `/goal <condition>` (sent as a message, as in Claude Code): the chip, then the condition
        : commandMatch?.[1].toLowerCase() === 'goal' && message.slice(commandMatch[0].length).trim() ? 'Goal'
        : null
      if (commandMatch && commandLabel) {
        const commandText = commandMatch[0].trimEnd() // "/compact" without trailing space
        badges.unshift({
          type: 'command',
          label: commandLabel,
          rawText: commandText,
          start: 0,
          end: commandText.length,
        })
      }

      // Step 4.2: Detect plan execution messages and create file badges
      // Pattern: "Read the plan at <path> and execute it."
      // This is sent after compaction when accepting a plan, displays as clickable file badge
      // Only the file path is replaced with a badge - surrounding text remains visible
      const planExecuteMatch = message.match(/^(Read the plan at )(.+?)( and execute it\.?)$/i)
      if (planExecuteMatch) {
        const prefix = planExecuteMatch[1]      // "Read the plan at "
        const filePath = planExecuteMatch[2]    // the actual path
        const fileName = filePath.split('/').pop() || 'plan.md'
        badges.push({
          type: 'file',
          label: fileName,
          rawText: filePath,
          filePath: filePath,
          start: prefix.length,
          end: prefix.length + filePath.length,
        })
      }

      // Step 5: Create user message with StoredAttachments (for UI display)
      // Mark as isPending for optimistic UI — will be confirmed by user_message
      // event. Flag mid-stream sends as queued so the bubble renders with the
      // dashed-draft treatment immediately. Applies to both backends:
      // Pi steers (server emits status: 'accepted' but the renderer preserves
      // isQueued through that update) and Claude queues (server emits 'queued'
      // which confirms it). Cleared by 'processing' status or when the current
      // turn ends.
      const userMessage: Message = {
        id: generateMessageId(),
        role: 'user',
        content: message,
        timestamp: hostNow(),
        seenAt: hostNow(),
        attachments: storedAttachments,
        badges: badges.length > 0 ? badges : undefined,
        isPending: true,  // Optimistic - will be confirmed by backend
        isQueued: sendingMidStream,
        ...(replyTo ? { replyTo } : {}),
      }

      // Optimistic UI update - add user message and set processing state
      optimisticId = userMessage.id
      updateSessionById(sessionId, (s) => ({
        messages: [...s.messages, { ...userMessage, timestamp: timestampAtEnd(s.messages) }],
        isProcessing: true,
        lastMessageAt: hostNow()
      }))

      // Step 6: Send to Claude with processed attachments + stored attachments for persistence
      const openArtifact = lookingAtArtifact(store.get(artifactPanelBySessionAtom)[sessionId])
      handedOver = message
      Object.assign(underWay, { messageId: userMessage.id, content: message })
      await window.electronAPI.sendMessage(sessionId, message, processedAttachments, storedAttachments, {
        skillSlugs,
        badges: badges.length > 0 ? badges : undefined,
        optimisticMessageId: userMessage.id,
        ...(specType ? { specType } : {}),
        ...(sendOptions?.intent ? { intent: sendOptions.intent } : {}),
        ...(replyTo ? { replyTo } : {}),
        // The artifact open beside the chat, unless its chip was removed (ART-22)
        ...(openArtifact ? { openArtifact } : {}),
      })
    } catch (error) {
      if (isFeatureDisabled(error) || isForbiddenRole(error)) {
        // Turned off in the cloud, or refused for a workspace viewer (WEB-05): nothing was sent, so the message goes
        // back into the box. The web host already announced a viewer's refusal (cloud.workspace.viewOnlyRefused)
        updateSessionById(sessionId, (s) => ({ isProcessing: false, messages: s.messages.filter(m => m.id !== optimisticId) }))
        restoreInputRef.current?.(sessionId, rawMessage)
        if (replyTo && !store.get(replyDraftsAtom)[sessionId]) store.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, replyTo))
        if (isFeatureDisabled(error)) toast.error(t(FEATURE_DISABLED_KEY))
        return
      }
      console.error('Failed to send message:', error)
      // also when nobody answered in time: the service hung, and the chat that comes with the reconnect tells whether it arrived
      if (gotNoAnswer(error)) {
        const send: FailedSend = { ...underWay, messageId: optimisticId ?? '' }
        if (handedOver === null || isNeverSent(error)) {
          updateSessionById(sessionId, (s) => ({ isProcessing: wasProcessing, messages: s.messages.filter(m => m.id !== optimisticId) }))
          takeBackSendsRef.current?.(sessionId, [send])
          return
        }
        failedSendsRef.current.set(sessionId, [...(failedSendsRef.current.get(sessionId) ?? []), send])
      }
      updateSessionById(sessionId, (s) => ({
        isProcessing: false,
        messages: [
          ...s.messages,
          {
            id: generateMessageId(),
            role: 'error' as const,
            content: t('appNotices.failedToSendMessage', { error: error instanceof Error ? error.message : 'Unknown error' }),
            timestamp: timestampAtEnd(s.messages)
          }
        ]
      }))
    } finally {
      sendsUnderWayRef.current.delete(underWay)
    }
  }, [sessionOptions, updateSessionById, skills, sources, windowWorkspaceId, t])
  // Between the box and the answer of the server the words are nowhere else: the page does not load again by itself meanwhile
  const handleSendMessage = useCallback((...message: Parameters<typeof sendMessageNow>) => holdPageFor(sendMessageNow(...message)), [sendMessageNow])
  // Sends a message queued with Ctrl+Enter once its chat's turn completes (the event handler above
  // is set up once, so it reaches the current send through this ref)
  sendQueuedMessageRef.current = (sessionId: string, message: QueuedMessage) =>
    handleSendMessage(sessionId, message.text, message.attachments, message.skills, undefined, message.replyTo ? { replyTo: message.replyTo } : undefined)

  /**
   * Unified handler for all session option changes.
   * Handles persistence and backend sync for each option type.
   */
  const handleSessionOptionsChange = useCallback((sessionId: string, updates: SessionOptionUpdates) => {
    setSessionOptions(prev => {
      const next = new Map(prev)
      const current = next.get(sessionId) ?? defaultSessionOptions
      next.set(sessionId, mergeSessionOptions(current, updates))
      return next
    })

    // Handle persistence/backend for specific options
    if (updates.permissionMode !== undefined) {
      // Sync permission mode change with backend. Until it answers, events for earlier changes
      // don't move the level back; once the last one is answered, the server's state wins.
      const seq = ++permissionModeSeqRef.current
      pendingPermissionModesRef.current.set(sessionId, { mode: updates.permissionMode, seq })
      void Promise.resolve(window.electronAPI.sessionCommand(sessionId, { type: 'setPermissionMode', mode: updates.permissionMode }))
        .catch(() => undefined)
        .finally(() => {
          if (pendingPermissionModesRef.current.get(sessionId)?.seq !== seq) return
          pendingPermissionModesRef.current.delete(sessionId)
          void reconcilePermissionModeState(sessionId)
        })
    }
    if (updates.thinkingLevel !== undefined) {
      // Sync thinking level change with backend (session-level, persisted)
      window.electronAPI.sessionCommand(sessionId, { type: 'setThinkingLevel', level: updates.thinkingLevel })
    }
    if (updates.codingMode !== undefined) {
      const enabled = updates.codingMode
      // The server refuses once the conversation has started (the composer then offers a new
      // session instead); roll the optimistic value back if it does
      window.electronAPI.sessionCommand(sessionId, { type: 'setCodingMode', enabled }).catch((error: unknown) => {
        setSessionOptions(prev => {
          const next = new Map(prev)
          next.set(sessionId, mergeSessionOptions(next.get(sessionId), { codingMode: !enabled }))
          return next
        })
        toast.error(t('chat.codingMode.toggleFailed'), {
          description: error instanceof Error ? error.message : String(error),
        })
      })
    }
  }, [sessionOptions, t, reconcilePermissionModeState])

  // Handle input draft changes per session with debounced persistence
  const draftSavesRef = useRef<Map<string, SettledSave>>(new Map())
  const draftSendsRef = useRef<Set<Promise<unknown>>>(new Set())

  // Cleanup draft save timers on unmount to prevent memory leaks; a page that goes away saves what still waits
  useEffect(() => {
    const saves = draftSavesRef.current
    const stop = onPageLeaving(() => {
      saves.forEach(save => save.flush())
      // The answer to these may come too late, or never: the connection may be gone
      overReload.keep(untoldDraftsRef.current)
      const underWay = [...sendsUnderWayRef.current].map(([send, sessionId]) => [sessionId, [send]] as const)
      sendsKept.keep([...failedSendsRef.current, ...underWay], sessionId => store.get(sessionAtomFamily(sessionId))?.messages ?? [])
    })
    // The app's own page load (a changed role) waits until the kept drafts have arrived, also what a message left that could not be sent
    const stopKeeping = keepBeforeLeaving(async () => {
      saveBeforeLeaving()
      await Promise.all(draftSendsRef.current)
    })
    return () => {
      stop()
      stopKeeping()
      saves.forEach(save => save.cancel())
      saves.clear()
    }
  }, [overReload, sendsKept, store])

  // Getter for draft text - reads from ref without triggering re-renders
  const getDraft = useCallback((sessionId: string): string => {
    const draft = sessionDraftsRef.current.get(sessionId) as unknown
    const text = draft && typeof draft === 'object'
      ? (draft as { text?: unknown }).text
      : draft
    return coerceInputText(text)
  }, [])

  // Getter for persisted attachment refs (path + name only — not hydrated files).
  // Consumers that need FileAttachment objects should call hydrateDraftAttachments.
  const getDraftAttachmentRefs = useCallback((sessionId: string): DraftAttachmentRef[] => {
    const attachments = sessionDraftsRef.current.get(sessionId)?.attachments
    return Array.isArray(attachments) ? attachments : []
  }, [])

  const hasDraft = useCallback(
    (sessionId: string): boolean => !draftsArrivedRef.current || holdsDraft(getDraft(sessionId), getDraftAttachmentRefs(sessionId)) || awaitsDictation(sessionId),
    [getDraft, getDraftAttachmentRefs],
  )

  // Hydrate persisted attachment refs into full FileAttachment objects.
  //  - Track C (ref.content set): reconstruct directly from the inlined bytes.
  //  - Track P (path-only): re-read from disk via the readUserAttachment RPC.
  // Missing/moved files on Track P are silently dropped with a console warn — same
  // UX as any other editor draft restore when the backing file is gone.
  const hydrateDraftAttachments = useCallback(async (sessionId: string): Promise<FileAttachment[]> => {
    const attachments = sessionDraftsRef.current.get(sessionId)?.attachments
    const refs = Array.isArray(attachments) ? attachments : []
    if (refs.length === 0) return []
    const results = await Promise.all(
      refs.map(async (ref) => {
        if (ref.content) {
          return attachmentFromContentRef(ref)
        }
        try {
          const attachment = await window.electronAPI.readUserAttachment(ref.path)
          if (!attachment) {
            console.warn('[drafts] Attachment missing on restore, dropping:', ref.path)
            return null
          }
          return attachment
        } catch (err) {
          console.warn('[drafts] Failed to restore attachment, dropping:', ref.path, err)
          return null
        }
      })
    )
    return results.filter((a): a is FileAttachment => a !== null)
  }, [])

  // Write a debounced snapshot of the current ref entry to disk.
  const schedulePersistDraft = useCallback((sessionId: string) => {
    const save = draftSavesRef.current.get(sessionId) ?? createSettledSave(DRAFT_SAVE_DEBOUNCE_MS)
    draftSavesRef.current.set(sessionId, save)
    // With what waits above the box for the turn's end: a page that goes away before it would lose that
    const kept = () => draftWithQueued(sessionDraftsRef.current.get(sessionId), store.get(queuedMessagesAtom)[sessionId])
    save.touch(() => {
      const draft = kept()
      // Refused for a person who may only read, and not said: nobody asked for a save. The next change saves again.
      untoldDraftsRef.current.set(sessionId, draft)
      const told = () => {
        if (untoldDraftsRef.current.get(sessionId) !== draft) return
        untoldDraftsRef.current.delete(sessionId)
        overReload.forget(sessionId)
      }
      const sent = window.electronAPI.setDraft(sessionId, draft).then(told, error => { if (!isConnectionLoss(error)) told() }).finally(() => draftSendsRef.current.delete(sent))
      draftSendsRef.current.add(sent)
      // A pasted file travels with every save: it waits for a real pause (the box hands its text on every 2 s of typing)
    }, kept().attachments?.some(attachment => attachment.content) ? 3_000 : undefined)
  }, [overReload, store])
  schedulePersistDraftRef.current = schedulePersistDraft

  // A message queued with Ctrl+Enter, sent, edited or removed: its chat's kept draft holds it, or no longer does
  useEffect(() => {
    let known = store.get(queuedMessagesAtom)
    return store.sub(queuedMessagesAtom, () => {
      const now = store.get(queuedMessagesAtom)
      const changed = changedQueues(known, now)
      known = now
      changed.forEach(schedulePersistDraft)
    })
  }, [store, schedulePersistDraft])

  const handleInputChange = useCallback((sessionId: string, value: string) => {
    const text = coerceInputText(value)
    const existing = sessionDraftsRef.current.get(sessionId)
    const existingAttachments = Array.isArray(existing?.attachments) ? existing.attachments : []
    const nextDraft: SessionDraft = {
      text,
      ...(existingAttachments.length > 0
        ? { attachments: existingAttachments }
        : {}),
    }
    const isEmpty = !nextDraft.text && (!nextDraft.attachments || nextDraft.attachments.length === 0)
    if (isEmpty) {
      sessionDraftsRef.current.delete(sessionId)
    } else {
      sessionDraftsRef.current.set(sessionId, nextDraft)
    }
    schedulePersistDraft(sessionId)
  }, [schedulePersistDraft])

  const handleAttachmentsChange = useCallback((sessionId: string, attachments: FileAttachment[]) => {
    const existing = sessionDraftsRef.current.get(sessionId)
    const refs: DraftAttachmentRef[] = []
    for (const a of attachments) {
      const ref = toDraftRef(a)
      if (ref) {
        refs.push(ref)
      } else {
        console.warn('[drafts] attachment exceeds per-draft size cap, not persisted:', a.name, a.size)
      }
    }
    const nextDraft: SessionDraft = {
      text: coerceInputText(existing?.text),
      ...(refs.length > 0 ? { attachments: refs } : {}),
    }
    const isEmpty = !nextDraft.text && (!nextDraft.attachments || nextDraft.attachments.length === 0)
    if (isEmpty) {
      sessionDraftsRef.current.delete(sessionId)
    } else {
      sessionDraftsRef.current.set(sessionId, nextDraft)
    }
    schedulePersistDraft(sessionId)
  }, [schedulePersistDraft])

  /** Puts files into the message of a chat: into its box where it is on the screen, else beside what its draft has */
  const putFilesInto = useCallback((sessionId: string, files: FileAttachment[]) => {
    const event = new CustomEvent('craft:restore-attachments', { detail: { sessionId, attachments: files }, cancelable: true })
    if (!window.dispatchEvent(event)) return
    const existing = sessionDraftsRef.current.get(sessionId)
    const attachments = [...(Array.isArray(existing?.attachments) ? existing.attachments : []), ...files.flatMap(file => toDraftRef(file) ?? [])]
    if (attachments.length === 0) return
    sessionDraftsRef.current.set(sessionId, { text: coerceInputText(existing?.text), attachments })
    schedulePersistDraft(sessionId)
  }, [schedulePersistDraft])
  putFilesIntoRef.current = putFilesInto
  useEffect(() => {
    const attach = (e: Event) => {
      const { sessionId, attachments } = (e as CustomEvent<{ sessionId: string; attachments: FileAttachment[] }>).detail
      putFilesInto(sessionId, attachments)
    }
    window.addEventListener('craft:attach-to-chat', attach)
    return () => window.removeEventListener('craft:attach-to-chat', attach)
  }, [putFilesInto])
  useNoStrayFiles()

  // Messages that did not reach the server: back into the box with their files and the message they answer
  takeBackSendsRef.current = (sessionId: string, sends: FailedSend[]) => {
    const files = sends.flatMap(send => send.attachments ?? [])
    if (files.length > 0) putFilesInto(sessionId, files)
    for (const send of sends) restoreInputRef.current?.(sessionId, send.text)
    const replyTo = sends.at(-1)?.replyTo
    if (replyTo && !store.get(replyDraftsAtom)[sessionId]) store.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, replyTo))
    toast.error(t('chat.messageNotSent', { count: sends.length }), { description: t('chat.messageNotSentDescription') })
  }

  // Open new chat - creates session and selects it
  // Used by components via AppShellContext and for programmatic navigation
  const openNewChat = useCallback(async (params: NewChatActionParams = {}) => {
    if (!windowWorkspaceId) {
      if (peekAppHost()?.workspaceMenu) {
        navigate(routes.action.newSession())
        return
      }
      console.warn('[App] Cannot open new chat: no workspace ID')
      return
    }

    const goFromHere = navigateFromHere()
    const session = await handleCreateSession(windowWorkspaceId)

    if (params.name) {
      await window.electronAPI.sessionCommand(session.id, { type: 'rename', name: params.name })
    }

    // Navigate to the chat view - this sets both selectedSession and activeView
    goFromHere(routes.view.allSessions(session.id))

    // Pre-fill input if provided (after a small delay to ensure component is mounted)
    if (params.input) {
      setTimeout(() => handleInputChange(session.id, params.input!), 100)
    }
  }, [windowWorkspaceId, handleCreateSession, handleInputChange])

  const handleRespondToPermission = useCallback(async (
    sessionId: string,
    requestId: string,
    allowed: boolean,
    alwaysAllow: boolean,
    options?: import('../shared/types').PermissionResponseOptions,
  ) => {
    await sendRequestAnswer(
      () => window.electronAPI.respondToPermission(sessionId, requestId, allowed, alwaysAllow, options),
      // The broadcast may already have removed this request. Never shift the next queued ask.
      () => removePermission(sessionId, requestId),
      key => { toast.error(t(key)) },
    )
  }, [removePermission, t])

  const handleRespondToCredential = useCallback((sessionId: string, requestId: string, response: CredentialResponse) => {
    return sendRequestAnswer(
      () => window.electronAPI.respondToCredential(sessionId, requestId, response),
      // Drop the answered request by its id, answered or failed (agent/session gone)
      () => setPendingCredentials(prev => withoutRequest(prev, sessionId, requestId)),
      key => { toast.error(t(key)) },
    )
  }, [t])

  // Centralized link interceptor: classifies file types and decides whether to
  // show an in-app preview overlay or open externally. Replaces the old
  // handleOpenFile/handleOpenUrl that always opened in external apps.
  const linkInterceptor = useLinkInterceptor({
    openFileExternal: async (path) => {
      try {
        await window.electronAPI.openFile(path)
      } catch (error) {
        console.error('Failed to open file:', error)
        toast.error(t('toast.failedToOpenFile'), { description: fileErrorText(t, error, path) })
      }
    },
    openUrl: async (url) => {
      try {
        await window.electronAPI.openUrl(url)
      } catch (error) {
        const message = error instanceof Error ? error.message : t('common.unknownError')
        console.error('Failed to open URL:', error)
        // The blocked-URL classifier already explains WHY and (for file:)
        // points the user at preview blocks. Don't append the generic
        // "use Open File instead" hint when the message already carries
        // that guidance.
        const hasRichGuidance = /URL blocked/.test(message)
        const tail = hasRichGuidance ? '' : '. If this is a local path, use Open File instead.'
        toast.error(t('toast.failedToOpenLink'), {
          description: `${message}${tail}`,
        })
      }
    },
    showInFolder: async (path) => {
      try {
        await window.electronAPI.showInFolder(path)
      } catch (error) {
        const message = error instanceof Error ? error.message : t('common.unknownError')
        console.error('Failed to show in folder:', error)
        toast.error(t("toast.failedToReveal", { fileManager: getFileManagerName() }), {
          description: message,
        })
      }
    },
    readFile: (path) => window.electronAPI.readFile(path),
    readFileDataUrl: (path) => window.electronAPI.readFileDataUrl(path),
    readFileBinary: (path) => window.electronAPI.readFileBinary(path),
    // A file link offers the open menu; in a browser it says what a browser can do (FileLinkActionMenu)
    fileLinkMenu: true,
  })

  const connectionState = useTransportConnectionState()
  const showTransportConnectionBanner = shouldShowTransportConnectionBanner(connectionState)
  const isServerGone = isConnectionGone(connectionState)

  // A page that stays open does not hold every chat that was ever opened in it. Without the server nothing could be read again.
  useEffect(() => {
    if (isServerGone) return
    const timer = setInterval(() => {
      const onTheirWay = new Set([...failedSendsRef.current.keys(), ...sendsUnderWayRef.current.values()])
      store.set(letGoOfMessagesAtom, sessionId => onTheirWay.has(sessionId))
    }, 60_000)
    return () => clearInterval(timer)
  }, [isServerGone, store])

  const handleReconnectTransport = useCallback(() => {
    void window.electronAPI.reconnectTransport().catch((error) => {
      const message = error instanceof Error ? error.message : t('common.unknownError')
      toast.error(t('toast.reconnectFailed'), { description: message })
    })
  }, [])

  // HND-05: a cloud workspace's connection has its own banner copy, and Sign in when the cloud sign-in ended
  const activeCloudWorkspace = useActiveCloudWorkspace()
  const handleCloudSignIn = useCallback(() => {
    void (async () => {
      const result = await window.electronAPI.signInToCloudAccount()
      if (result.state === 'signed_in') await window.electronAPI.reconnectTransport()
    })().catch((error) => {
      const message = error instanceof Error ? error.message : t('common.unknownError')
      toast.error(t('toast.reconnectFailed'), { description: message })
    })
  }, [t])

  // Markdown Review (#25): comments and "Edit with agent" requests go to the focused chat,
  // or to a new chat when none is open.
  const focusedSessionId = useAtomValue(focusedSessionIdAtom)
  const sendReviewMessage = useCallback(async (message: string) => {
    let sessionId = focusedSessionId
    if (!sessionId) {
      if (!windowWorkspaceId) throw new Error(t('markdownReview.noWorkspace'))
      const goFromHere = navigateFromHere()
      const session = await handleCreateSession(windowWorkspaceId)
      sessionId = session.id
      goFromHere(routes.view.allSessions(session.id))
    }
    // Review comments and "Edit with agent" ask for edits: never let them read as questions (#93).
    await handleSendMessage(sessionId, message, undefined, undefined, undefined, { intent: 'action' })
  }, [focusedSessionId, windowWorkspaceId, handleCreateSession, handleSendMessage, t])
  const reviewSendTarget = focusedSessionId ? 'current' : 'new'

  // The Office preview's Reveal and Save as artifact (ART-44 #277)
  const revealInFileManager = useCallback((path: string) => {
    window.electronAPI.showInFolder(path).catch(() => {})
  }, [])
  // ART-37: with artifacts off there is no Save as artifact
  const artifactsEnabled = useArtifactRights().mayMake
  const saveOfficeAsArtifact = useMemo(() => windowWorkspaceId && artifactsEnabled
    ? async (path: string) => {
        const { config, dropped } = await window.electronAPI.importOfficeFileAsArtifact(windowWorkspaceId, path, focusedSessionId ?? undefined)
        return { name: config.name, dropped }
      }
    : undefined, [windowWorkspaceId, focusedSessionId, artifactsEnabled])

  const openFilePreview = linkInterceptor.handleOpenFile
  // `click` is set for a file-link click: the link interceptor offers the open menu there
  const handleOpenFile = useCallback((path: string, click?: FileLinkClick) => {
    if (focusedSessionId && isMarkdownReviewPath(path)) {
      const event = new CustomEvent(OPEN_SPEC_PREVIEW, { cancelable: true, detail: { sessionId: focusedSessionId, filePath: path } })
      if (!window.dispatchEvent(event)) return Promise.resolve()
    }
    return openFilePreview(path, click)
  }, [focusedSessionId, openFilePreview])

  // Nexgile docs links and Help > Documentation open the bundled page in the preview overlay
  useEffect(() => {
    return window.electronAPI.onOpenDocs?.((target) => {
      void Promise.resolve(handleOpenFile(target.filePath)).then(() => {
        if (target.anchor) scrollToDocAnchor(target.anchor)
      })
    }) ?? (() => {})
  }, [handleOpenFile])

  const openUrlExternal = linkInterceptor.handleOpenUrl
  /** A new tab in the session's Browser panel, the panel opened, the address loaded. */
  const openInSessionBrowserPanel = useCallback(async (url: string, sessionId: string) => {
    try {
      const browser = window.electronAPI.browserPane
      const id = await browser.create({ show: false, forSessionId: sessionId })
      store.set(browserDockTabsAtom, previous => {
        const dock = previous[sessionId] ?? EMPTY_DOCK_TABS
        return { ...previous, [sessionId]: { ...dock, tabs: [...dock.tabs, id], active: id } }
      })
      store.set(toggleBrowserDockAtom, { sessionId, open: true })
      await browser.navigate(id, url)
    } catch (error) {
      toast.error(t('toast.failedToOpenLink'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [store, t])
  const handleOpenUrl = useCallback(async (url: string, external = false, sessionId = store.get(focusedSessionIdAtom)) => {
    // Outside the panel a link opens from this click: nothing is awaited first, or the browser would block the new
    // tab. A loopback address with no panel to open it in is the web host's to answer (WEB-08).
    const panelAvailable = window.electronAPI.isChannelAvailable('browser-pane:create')
    if (!sessionId || !opensInBrowserPanel({ url, external, host: hostKind, panelId: sessionId, panelAvailable })) {
      openUrlExternal(url)
      return
    }
    await openInSessionBrowserPanel(url, sessionId)
  }, [hostKind, openInSessionBrowserPanel, openUrlExternal, store])

  // The web host's `openUrl` opens loopback addresses here (WEB-08 step 7: the terminal's links, a thread app's Open)
  useEffect(() => setBrowserPanelOpener(async (url) => {
    const sessionId = store.get(focusedSessionIdAtom)
    if (!sessionId) return false
    await openInSessionBrowserPanel(url, sessionId)
    return true
  }), [openInSessionBrowserPanel, store])

  // Library items and delivered files open rendered or previewed in the app (ART-02 #235)
  const previewFile = linkInterceptor.previewFile
  const handleOpenDeliverable = useCallback((path: string) => {
    void previewFile(path, { intent: 'deliverable' })
  }, [previewFile])

  const handleOpenSettings = useCallback(() => {
    navigate(routes.view.settings())
  }, [])

  const handleOpenKeyboardShortcuts = useCallback(() => {
    navigate(routes.view.settings('shortcuts'))
  }, [])

  const handleOpenStoredUserPreferences = useCallback(() => {
    navigate(routes.view.settings('preferences'))
  }, [])

  // Show reset confirmation dialog
  const handleReset = useCallback(() => {
    setShowResetDialog(true)
  }, [])

  // Execute reset after user confirms in dialog
  const executeReset = useCallback(async () => {
    try {
      await window.electronAPI.logout()
      // Reset all state
      // Clear session atoms - initialize with empty array clears all per-session atoms
      initializeSessions([])
      setWorkspaces([])
      setWindowWorkspaceId(null)
      // Reset setupNeeds to force fresh onboarding start
      setSetupNeeds({
        needsBillingConfig: true,
        needsCredentials: true,
        isFullyConfigured: false,
      })
      // Reset onboarding hook state
      onboarding.reset()
      setAppState('onboarding')
    } catch (error) {
      console.error('Reset failed:', error)
    } finally {
      setShowResetDialog(false)
    }
  }, [onboarding, initializeSessions])

  // Handle workspace selection
  // - Default: switch workspace in same window (in-window switching)
  // - With openInNewWindow=true: open in new window (or focus existing)
  const handleSelectWorkspace = useCallback(async (workspaceId: string, openInNewWindow = false) => {
    // If selecting current workspace, do nothing
    if (workspaceId === windowWorkspaceId) return

    if (openInNewWindow) {
      // Open (or focus) the window for the selected workspace
      window.electronAPI.openWorkspace(workspaceId)
    } else {
      // Switch workspace in current window
      // 0. Keep what is typed or queued in the chats of this one (step 6 forgets it here)
      draftSavesRef.current.forEach(save => save.flush())

      // 1. Update the main process's window-workspace mapping
      await window.electronAPI.switchWorkspace(workspaceId)

      // 2. Update React state to trigger re-renders
      setWindowWorkspaceId(workspaceId)

      // 3. Clear selected session - the old session belongs to the previous workspace
      // and should not remain selected when switching to a new workspace.
      // This prevents showing stale session data from the wrong workspace.
      setSession({ selected: null })

      // 4. Clear pending permissions/credentials (not relevant to new workspace)
      setPendingPermissions(new Map())
      setPendingCredentials(new Map())

      // 5. Clear session options from previous workspace
      // (session IDs are unique UUIDs, but clearing prevents unbounded memory growth
      // and ensures no stale state from old workspace persists)
      setSessionOptions(new Map())

      // 6. Clear message drafts from previous workspace
      // (prevents memory growth on repeated workspace switches). Its queued messages too: the turn's
      // end does not reach this page any more, and the kept drafts hold them
      sessionDraftsRef.current.clear()
      draftsArrivedRef.current = false
      store.set(queuedMessagesAtom, {})
      draftSavesRef.current.forEach(save => save.cancel())

      // 7. Reset sources and skills atoms to empty
      // (prevents stale data flash during workspace switch - AppShell will reload)
      store.set(sourcesAtom, [])
      store.set(skillsAtom, [])

      // 8. Clear session atoms BEFORE workspace switch
      // This prevents stale session data from the previous workspace being visible.
      store.set(sessionMetaMapAtom, new Map())
      store.set(sessionIdsAtom, [])

      // Note: NavigationContext detects the workspaceId change and handles
      // panel restoration from the stored workspace URL (or defaults to allSessions).
      // Sessions and theme will reload automatically due to windowWorkspaceId dependency
      // in useEffect hooks.
    }
  }, [windowWorkspaceId, setSession, store])

  // Handle workspace switch by slug (called by NavigationContext on popstate when ?ws= changes)
  const handleSwitchWorkspaceBySlug = useCallback((slug: string) => {
    const target = workspaces.find(w => w.slug === slug)
    if (target) {
      handleSelectWorkspace(target.id)
    }
  }, [workspaces, handleSelectWorkspace])

  // Handle workspace refresh (e.g., after icon upload)
  const handleRefreshWorkspaces = useCallback(async () => {
    setWorkspaces(await window.electronAPI.getWorkspaces())
  }, [])

  // Handle cancel during onboarding
  const handleOnboardingCancel = useCallback(() => {
    onboarding.handleCancel()
  }, [onboarding])

  // Build context value for AppShell component
  // This is memoized to prevent unnecessary re-renders
  // IMPORTANT: Must be before early returns to maintain consistent hook order
  const appShellContextValue = useMemo<AppShellContextType>(() => ({
    // Data
    // NOTE: sessions is NOT included - use sessionMetaMapAtom for listing
    // and useSession(id) hook for individual sessions. This prevents memory leaks.
    workspaces,
    activeWorkspaceId: windowWorkspaceId,
    activeWorkspaceSlug: windowWorkspaceSlug,
    llmConnections,
    workspaceDefaultLlmConnection,
    refreshLlmConnections,
    pendingPermissions,
    pendingCredentials,
    getDraft,
    getDraftAttachmentRefs,
    hydrateDraftAttachments,
    sessionOptions,
    // Session callbacks
    onCreateSession: handleCreateSession,
    onSendMessage: handleSendMessage,
    onRenameSession: handleRenameSession,
    onFlagSession: handleFlagSession,
    onUnflagSession: handleUnflagSession,
    onArchiveSession: handleArchiveSession,
    onUnarchiveSession: handleUnarchiveSession,
    onMarkSessionRead: handleMarkSessionRead,
    onMarkSessionUnread: handleMarkSessionUnread,
    onMarkAllSessionsRead: handleMarkAllSessionsRead,
    onSetActiveViewingSession: handleSetActiveViewingSession,
    onEndActiveViewing: handleEndActiveViewing,
    onSessionStatusChange: handleSessionStatusChange,
    onDeleteSession: handleDeleteSession,
    onRespondToPermission: handleRespondToPermission,
    onRespondToCredential: handleRespondToCredential,
    // File/URL handlers
    onOpenFile: handleOpenFile,
    onOpenDeliverable: handleOpenDeliverable,
    onOpenUrl: handleOpenUrl,
    // Workspace
    onSelectWorkspace: handleSelectWorkspace,
    onRefreshWorkspaces: handleRefreshWorkspaces,
    // App actions
    onOpenSettings: handleOpenSettings,
    onOpenKeyboardShortcuts: handleOpenKeyboardShortcuts,
    onOpenStoredUserPreferences: handleOpenStoredUserPreferences,
    onReset: canReset ? handleReset : () => {},
    // Session options
    onSessionOptionsChange: handleSessionOptionsChange,
    onInputChange: handleInputChange,
    onAttachmentsChange: handleAttachmentsChange,
    // New chat (via deep link navigation)
    openNewChat,
  }), [
    // NOTE: sessions removed to prevent memory leaks - components use atoms instead
    workspaces,
    windowWorkspaceId,
    windowWorkspaceSlug,
    llmConnections,
    workspaceDefaultLlmConnection,
    refreshLlmConnections,
    pendingPermissions,
    pendingCredentials,
    getDraft,
    getDraftAttachmentRefs,
    hydrateDraftAttachments,
    sessionOptions,
    handleCreateSession,
    handleSendMessage,
    handleRenameSession,
    handleFlagSession,
    handleUnflagSession,
    handleArchiveSession,
    handleUnarchiveSession,
    handleMarkSessionRead,
    handleMarkSessionUnread,
    handleMarkAllSessionsRead,
    handleSetActiveViewingSession,
    handleEndActiveViewing,
    handleSessionStatusChange,
    handleDeleteSession,
    handleRespondToPermission,
    handleRespondToCredential,
    handleOpenFile,
    handleOpenDeliverable,
    handleOpenUrl,
    handleSelectWorkspace,
    handleRefreshWorkspaces,
    handleOpenSettings,
    handleOpenKeyboardShortcuts,
    handleOpenStoredUserPreferences,
    handleReset,
    canReset,
    handleSessionOptionsChange,
    handleInputChange,
    handleAttachmentsChange,
    openNewChat,
  ])

  // Platform actions for @nexgile/ui components (overlays, etc.)
  // Memoized to prevent re-renders when these callbacks don't change
  // NOTE: Must be defined before early returns to maintain consistent hook order
  const { sendMessageKey } = useInputSettings()
  const platformActions = useMemo(() => ({
    sendMessageKey,
    placed,
    onOpenFile: handleOpenFile,
    onOpenImages: linkInterceptor.handleOpenImages,
    onOpenUrl: handleOpenUrl,
    onImageContextAction: async (action: ImageContextAction, image: ImageContextSource): Promise<boolean> => {
      try {
        const name = image.name.split(/[\\/]/).pop() || 'image.png'
        if (image.originalPath && action === 'download') {
          const { downloadBytes } = await import('@/lib/browser-download')
          downloadBytes(await window.electronAPI.readFileBinary(image.originalPath), name)
          return true
        }
        const filePath = action === 'reveal' ? image.originalPath ?? image.filePath : image.filePath
        const localPath = filePath && /^(\/|[a-z]:[\\/]|\\\\)/i.test(filePath) ? filePath : undefined
        const dataUrl = localPath ? await window.electronAPI.readFileDataUrl(localPath) : image.src
        const data = dataUrl?.match(/^data:(image\/[\w.+-]+);base64,([\s\S]+)$/)
        if (!data || !dataUrl) throw new Error(t('appNotices.theImageCouldNotBeRead'))
        const attachment: FileAttachment = {
          type: 'image', path: localPath || name, name, mimeType: data[1]!, base64: data[2]!, size: atob(data[2]!).length,
        }

        if (action === 'add-to-chat') {
          window.dispatchEvent(new CustomEvent('craft:add-attachments', {
            detail: { sessionId: focusedSessionId ?? undefined, attachments: [attachment] },
          }))
        } else if (action === 'copy') {
          const bitmap = new window.Image()
          bitmap.src = dataUrl
          await bitmap.decode()
          const canvas = document.createElement('canvas')
          canvas.width = bitmap.naturalWidth
          canvas.height = bitmap.naturalHeight
          const context = canvas.getContext('2d')
          if (!context) throw new Error(t('appNotices.theImageCouldNotBeCopied'))
          context.drawImage(bitmap, 0, 0)
          const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
            blob => blob ? resolve(blob) : reject(new Error(t('appNotices.theImageCouldNotBeCopied'))), 'image/png',
          ))
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
        } else if (action === 'download') {
          const link = document.createElement('a')
          link.href = dataUrl
          link.download = name
          link.click()
        } else {
          if (!localPath && !focusedSessionId) throw new Error(t('appNotices.openAChatBeforeSavingThis'))
          const path = localPath || (await window.electronAPI.storeAttachment(focusedSessionId!, attachment)).storedPath
          if (!path) throw new Error(t('appNotices.theImageCouldNotBeSaved'))
          if (action === 'reveal') {
            await window.electronAPI.showInFolder(path)
          } else {
            if (!focusedSessionId) throw new Error(t('appNotices.openAChatBeforeOpeningAn'))
            // Use a file URL: the browser navigation service treats data URLs as search text.
            const normalized = path.replace(/\\/g, '/')
            const fileUrl = normalized.startsWith('//')
              ? `file://${normalized.slice(2).split('/').map(encodeURIComponent).join('/')}`
              : `file:///${normalized.replace(/^\//, '').split('/').map((part, index) => index === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join('/')}`
            const id = await window.electronAPI.browserPane.create({ show: false, forSessionId: focusedSessionId })
            try {
              try {
                await window.electronAPI.browserPane.navigate(id, fileUrl)
              } catch (error) {
                // A new tab's initial blank page can interrupt its first navigation.
                // Retry only that startup race, once; genuine image errors still surface.
                if (!String(error).includes("loading 'about:blank'")) throw error
                await window.electronAPI.browserPane.navigate(id, fileUrl)
              }
            } catch (error) {
              await window.electronAPI.browserPane.destroy(id).catch(() => {})
              throw error
            }
            store.set(browserDockTabsAtom, previous => {
              const dock = previous[focusedSessionId] ?? EMPTY_DOCK_TABS
              return { ...previous, [focusedSessionId]: { ...dock, tabs: [...dock.tabs, id], active: id } }
            })
            store.set(toggleBrowserDockAtom, { sessionId: focusedSessionId, open: true })
          }
        }
        return true
      } catch (error) {
        toast.error(t('appNotices.imageActionFailed'), { description: error instanceof Error ? error.message : String(error) })
        return false
      }
    },
    // Bypass link interceptor — opens file directly in system editor.
    // Used by overlay header badges (when already viewing a file, "Open" should launch editor).
    onOpenFileExternal: linkInterceptor.openFileExternal,
    // An Office file drawn as one read-only page, for the file cards under a turn (ART-44 #277)
    onPreviewOfficeFile: (path: string) => window.electronAPI.previewOfficeFile(path),
    onOpenImageInSidePanel: focusedSessionId ? (image: { filePath: string; dataUrl: string; title?: string }) => {
      const event = new CustomEvent('nexgile:open-image-preview', { detail: { ...image, sessionId: focusedSessionId }, cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    } : undefined,
    // Read file contents as UTF-8 string (used by datatable/spreadsheet/html-preview src fields)
    onReadFile: (path: string) => window.electronAPI.readFile(path),
    // Read file as data URL (used by image-preview blocks)
    onReadFileDataUrl: (path: string) => window.electronAPI.readFileDataUrl(path),
    // Read file as binary Uint8Array (used by PDF preview blocks)
    onReadFileBinary: (path: string) => window.electronAPI.readFileBinary(path),
    // Print an HTML document to a PDF where the person picks (slide decks)
    onSavePdf: (options: { html: string; defaultFileName: string; title?: string; cssPageSize?: boolean }) => window.electronAPI.savePdfFile(options),
    // An export menu has no room for a sentence of its own
    onNotifyError: (message: string) => { toast.error(message) },
    // Reveal a file in the system file manager (Finder on macOS, Explorer on Windows, etc.)
    onRevealInFinder: (path: string) => {
      window.electronAPI.showInFolder(path).catch(() => {})
    },
    // Platform-specific file manager name for UI labels
    fileManagerName: getFileManagerName(),
    // In a browser the file is on the runner: "Open" downloads it, and there is no file manager to show it in
    ...(filesAreHere() ? {} : { openFileLabel: t('web.files.download'), revealLabel: showFileLabel(t) }),
    // Hide/show macOS traffic lights when fullscreen overlays are open
    onSetTrafficLightsVisible: (visible: boolean) => {
      window.electronAPI.setTrafficLightsVisible(visible)
    },
  }), [handleOpenFile, handleOpenUrl, linkInterceptor.openFileExternal, linkInterceptor.handleOpenImages, focusedSessionId, store, t, sendMessageKey])

  React.useEffect(() => {
    if (appState === 'onboarding' || appState === 'reauth') peekAppHost()?.workspaceMenu?.onSessionShown?.(null)
  }, [appState])

  // Loading state - show splash screen
  if (appState === 'loading') {
    return <SplashScreen isExiting={false} />
  }

  // Reauth state - session expired, need to re-login
  // ModalProvider + WindowCloseHandler ensures X button works on Windows
  if (appState === 'reauth') {
    return (
      <DismissibleLayerProvider>
        <ModalProvider>
          <WindowCloseHandler />
          <ReauthScreen
            onLogin={handleReauthLogin}
            onReset={canReset ? handleReauthReset : undefined}
          />
          <ResetConfirmationDialog
            open={showResetDialog}
            onConfirm={executeReset}
            onCancel={() => setShowResetDialog(false)}
          />
        </ModalProvider>
      </DismissibleLayerProvider>
    )
  }

  // Onboarding state
  // ModalProvider + WindowCloseHandler ensures X button works on Windows
  // (without this, the close IPC message has no listener and window stays open)
  if (appState === 'onboarding') {
    return (
      <DismissibleLayerProvider>
        <ModalProvider>
          <WindowCloseHandler />
          <React.Suspense fallback={<div className="h-full w-full bg-background" data-onboarding-loading="" />}>
          <OnboardingWizard
            state={onboarding.state}
            onContinue={onboarding.handleContinue}
            onBack={onboarding.handleBack}
            onSelectProvider={onboarding.handleSelectProvider}
            onSkip={providerHost === 'cloud' ? handleOnboardingSkip : undefined}
            onSelectApiSetupMethod={onboarding.handleSelectApiSetupMethod}
            onSubmitCredential={onboarding.handleSubmitCredential}
            onSubmitLocalModel={onboarding.handleSubmitLocalModel}
            onStartOAuth={onboarding.handleStartOAuth}
            onFinish={onboarding.handleFinish}
            isWaitingForCode={onboarding.isWaitingForCode}
            onSubmitAuthCode={onboarding.handleSubmitAuthCode}
            onCancelOAuth={onboarding.handleCancelOAuth}
            copilotDeviceCode={onboarding.copilotDeviceCode}
            isWaitingForChatGptAddress={onboarding.isWaitingForChatGptAddress}
            onSubmitChatGptAddress={onboarding.handleSubmitChatGptAddress}
            onBrowseGitBash={onboarding.handleBrowseGitBash}
            onUseGitBashPath={onboarding.handleUseGitBashPath}
            onRecheckGitBash={onboarding.handleRecheckGitBash}
            onClearError={onboarding.handleClearError}
          />
          </React.Suspense>
        </ModalProvider>
      </DismissibleLayerProvider>
    )
  }

  // Show splash until exit animation completes
  const showSplash = !splashHidden

  // Ready state - main app with splash overlay during data loading
  return (
    <PlatformProvider actions={platformActions}>
    <MarkdownLinkScope directory={workspaces.find(workspace => workspace.id === windowWorkspaceId)?.rootPath}>
    <ShikiThemeProvider shikiTheme={shikiTheme}>
      <ActionRegistryProvider>
      <FocusProvider>
        <DismissibleLayerProvider>
        <ModalProvider>
        <TooltipProvider>
        <NavigationProvider
          workspaceId={windowWorkspaceId}
          workspaceSlug={windowWorkspaceSlug}
          onSwitchWorkspaceBySlug={handleSwitchWorkspaceBySlug}
          onCreateSession={handleCreateSession}
          onInputChange={handleInputChange}
          hasDraft={hasDraft}
          onAutoDeleteEmptySession={handleAutoDeleteEmptySession}
          isReady={appState === 'ready'}
          isSessionsReady={sessionsLoaded}
        >
          <DatabaseAnswers>
          {/* Handle window close requests (X button, Cmd+W) - close modal first if open */}
          <WindowCloseHandler />

          {/* `openFolderDialog` in a host without the system's dialog (the browser) */}
          <FolderDialogHost />

          {/* Splash screen overlay - fades out when fully ready */}
          {showSplash && (
            <SplashScreen
              isExiting={splashExiting}
              onExitComplete={handleSplashExitComplete}
            />
          )}

          {/* Main UI - always rendered, splash fades away to reveal it */}
          <div
            className="h-full flex flex-col text-foreground"
            style={{ paddingTop: 'var(--shell-top-inset)' }}
          >
            {showTransportConnectionBanner && connectionState && (
              <TransportConnectionBanner
                state={connectionState}
                onRetry={handleReconnectTransport}
                // The web app is always on a cloud workspace: its words, never a server's address and close code
                cloud={hostKind === 'web' || activeCloudWorkspace != null}
                onSignIn={handleCloudSignIn}
              />
            )}
            <div className="flex-1 min-h-0">
              {sessionLoadError ? (
                <SessionLoadErrorScreen
                  message={sessionLoadError}
                  onRetry={() => { void loadSessionsFromServer() }}
                />
              ) : (
                <AppShell
                  contextValue={appShellContextValue}
                  defaultLayout={[20, 32, 48]}
                  menuNewChatTrigger={menuNewChatTrigger}
                  isFocusedMode={isFocusedMode}
                />
              )}
            </div>
            <ResetConfirmationDialog
              open={showResetDialog}
              onConfirm={executeReset}
              onCancel={() => setShowResetDialog(false)}
            />
          </div>

          {/* Messages, quick picks and input boxes from extensions (#67) */}
          <ExtensionPrompts />

          {/* File preview overlay — rendered by the link interceptor when a previewable file is clicked */}
          {linkInterceptor.previewState && (
            <AppShellProvider value={appShellContextValue}>
            <FilePreviewRenderer
              state={linkInterceptor.previewState}
              onClose={linkInterceptor.closePreview}
              loadDataUrl={linkInterceptor.readFileDataUrl}
              loadPdfData={linkInterceptor.readFileBinary}
              isDark={isDark}
              onSendReviewMessage={sendReviewMessage}
              reviewSendTarget={reviewSendTarget}
              onOpenExternal={linkInterceptor.openFileExternal}
              onReveal={revealInFileManager}
              onSaveOfficeAsArtifact={saveOfficeAsArtifact}
            />
            </AppShellProvider>
          )}

          {/* File-link menu — opened by the link interceptor when a local file link is clicked */}
          <FileLinkActionMenu
            menu={linkInterceptor.fileLinkMenu}
            onClose={linkInterceptor.closeFileLinkMenu}
            onOpenExternal={linkInterceptor.openFileExternal}
            onPreview={linkInterceptor.previewFile}
            onReveal={linkInterceptor.showInFolder}
          />
          </DatabaseAnswers>
        </NavigationProvider>
        </TooltipProvider>
        </ModalProvider>
        </DismissibleLayerProvider>
      </FocusProvider>
      </ActionRegistryProvider>
    </ShikiThemeProvider>
    </MarkdownLinkScope>
    </PlatformProvider>
  )
}

/**
 * Component that handles window close requests.
 * Must be inside ModalProvider to access the modal registry.
 */
function WindowCloseHandler() {
  useWindowCloseHandler()
  return null
}

/** GitHub-style heading slug, matching the anchors used by Nexgile docs links. */
function headingSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')
}

/** Scroll the open docs overlay to the heading whose slug is `anchor` (waits for it to render). */
function scrollToDocAnchor(anchor: string, attemptsLeft = 20): void {
  const wanted = anchor.toLowerCase()
  const heading = Array.from(document.querySelectorAll<HTMLElement>('h1, h2, h3, h4'))
    .find(el => headingSlug(el.textContent ?? '') === wanted)
  if (heading) {
    heading.scrollIntoView({ block: 'start' })
    return
  }
  if (attemptsLeft > 0) setTimeout(() => scrollToDocAnchor(anchor, attemptsLeft - 1), 50)
}

/**
 * FilePreviewRenderer - Routes file preview state to the correct overlay component.
 *
 * Handles all preview types from the link interceptor:
 * - image → ImagePreviewOverlay (binary, loaded via data URL)
 * - pdf → PDFPreviewOverlay (binary, embedded via Chromium viewer)
 * - model → ModelPreviewOverlay (binary, drawn by the graphics card)
 * - code/text → CodePreviewOverlay (syntax highlighted)
 * - markdown → DocumentFormattedMarkdownOverlay
 * - json → JSONPreviewOverlay
 *
 * File path badges with "Open" / "Reveal in {file manager}" menus are provided
 * automatically by PlatformContext — no per-overlay callback props needed.
 */
function FilePreviewRenderer({
  state,
  onClose,
  loadDataUrl,
  loadPdfData,
  isDark,
  onSendReviewMessage,
  reviewSendTarget,
  onOpenExternal,
  onReveal,
  onSaveOfficeAsArtifact,
}: {
  state: FilePreviewState
  onClose: () => void
  loadDataUrl: (path: string) => Promise<string>
  loadPdfData: (path: string) => Promise<Uint8Array>
  isDark: boolean
  onSendReviewMessage: (message: string) => Promise<void>
  reviewSendTarget: 'current' | 'new'
  onOpenExternal: (path: string) => void
  onReveal: (path: string) => void
  onSaveOfficeAsArtifact?: (path: string) => Promise<{ name: string; dropped: string[] }>
}) {
  const theme = isDark ? 'dark' : 'light' as const

  switch (state.type) {
    // Delivered pages and Office files (ART-02 #235)
    case 'html':
      return (
        <DeliverablePreviewOverlay
          kind="html"
          isOpen
          onClose={onClose}
          filePath={state.filePath}
          content={state.content}
          error={state.error}
          tooLarge={state.tooLarge}
          onOpenExternal={onOpenExternal}
          theme={theme}
          // Comments on the page go to the focused chat, or a new one (as Markdown Review's)
          onSendToAgent={onSendReviewMessage}
        />
      )

    case 'office':
      return (
        <DeliverablePreviewOverlay
          kind="office"
          isOpen
          onClose={onClose}
          filePath={state.filePath}
          onOpenExternal={onOpenExternal}
          onReveal={onReveal}
          onSaveAsArtifact={onSaveOfficeAsArtifact}
          theme={theme}
        />
      )

    case 'image':
      return (
        <ImagePreviewOverlay
          isOpen
          onClose={onClose}
          filePath={state.filePath}
          items={state.items}
          initialIndex={state.initialIndex}
          loadDataUrl={loadDataUrl}
          theme={theme}
        />
      )

    case 'pdf':
      return (
        <PDFPreviewOverlay
          isOpen
          onClose={onClose}
          filePath={state.filePath}
          loadPdfData={loadPdfData}
          theme={theme}
        />
      )

    case 'model':
      return (
        <React.Suspense fallback={null}>
          <ModelPreviewOverlay
            filePath={state.filePath}
            onClose={onClose}
            readFile={loadPdfData}
            hasChat={reviewSendTarget === 'current'}
            theme={theme}
          />
        </React.Suspense>
      )

    case 'code':
    case 'text':
      return (
        <CodePreviewOverlay
          isOpen
          onClose={onClose}
          filePath={state.filePath}
          content={state.content ?? ''}
          language={state.type === 'code' ? state.language : 'plaintext'}
          mode="read"
          focusLine={state.line}
          focusEndLine={state.endLine}
          theme={theme}
          error={state.error}
          tooLarge={state.tooLarge}
        />
      )

    case 'markdown': {
      // A file that could not be read shows why, not an empty document (Windows QA run, F12)
      if ((!state.content || !state.content.trim()) && state.error) {
        return (
          <CodePreviewOverlay
            isOpen
            onClose={onClose}
            filePath={state.filePath}
            content={state.content ?? ''}
            language="markdown"
            mode="read"
            theme={theme}
            error={state.error}
            tooLarge={state.tooLarge}
          />
        )
      }
      // Markdown documents and specs open in Review mode (#25): comment on passages,
      // send the comments to the agent, or have the agent edit a passage in place.
      if (isMarkdownReviewPath(state.filePath) && !state.error) {
        return (
          <MarkdownReviewOverlay
            filePath={state.filePath}
            initialContent={state.content}
            onClose={onClose}
            theme={theme}
            onSendToAgent={onSendReviewMessage}
            sendTarget={reviewSendTarget}
          />
        )
      }
      // Show PLAN header for .md files in plans folder (handles both absolute and relative paths)
      const isPlanFile =
        (state.filePath.includes('/plans/') || state.filePath.startsWith('plans/')) &&
        state.filePath.endsWith('.md')
      return (
        <MarkdownFileScope filePath={state.filePath}>
          <DocumentFormattedMarkdownOverlay
            isOpen
            onClose={onClose}
            content={state.content ?? ''}
            filePath={state.filePath}
            variant={isPlanFile ? 'plan' : 'response'}
          />
        </MarkdownFileScope>
      )
    }

    case 'json': {
      // JSONPreviewOverlay expects parsed data, not a raw string.
      // @uiw/react-json-view crashes on null value, so guard against it.
      let parsedData: unknown = null
      try {
        if (state.content) parsedData = JSON.parse(state.content)
      } catch {
        // If parsing fails, fall back to showing as code
        return (
          <CodePreviewOverlay
            isOpen
            onClose={onClose}
            filePath={state.filePath}
            content={state.content ?? ''}
            language="json"
            mode="read"
            theme={theme}
            error={state.error}
            tooLarge={state.tooLarge}
          />
        )
      }
      // If read failed and content is empty, show raw code overlay with the read error.
      if ((!state.content || !state.content.trim()) && state.error) {
        return (
          <CodePreviewOverlay
            isOpen
            onClose={onClose}
            filePath={state.filePath}
            content={state.content ?? ''}
            language="json"
            mode="read"
            theme={theme}
            error={state.error}
            tooLarge={state.tooLarge}
          />
        )
      }
      return (
        <JSONPreviewOverlay
          isOpen
          onClose={onClose}
          filePath={state.filePath}
          title={state.filePath.split('/').pop() ?? 'JSON'}
          data={parsedData}
          theme={theme}
          error={state.error}
        />
      )
    }

    default:
      return null
  }
}
