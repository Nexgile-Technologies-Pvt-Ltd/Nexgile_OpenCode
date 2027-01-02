/**
 * ChatPage
 *
 * Displays a single session's chat with a consistent PanelHeader.
 * Extracted from MainContentPanel for consistency with other pages.
 */

import { btwPaneSessionsAtom } from '@/atoms/editor-commands'
import { BtwPane } from '@/components/editor-commands/BtwPane'
import { EditorCommandHost } from '@/components/editor-commands/EditorCommandHost'
import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useTranslation } from 'react-i18next'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, X } from 'lucide-react'
import { PlanPreviewDockContext } from '@nexgile/ui/chat/TurnCard'
import { FloatingInsetsProvider, ImagePreviewOverlay, MarkdownLinkScope, insetsAvoiding, type FileLinkClick, type FloatingInsets } from '@nexgile/ui'
import { ChatDisplay, type ChatDisplayHandle } from '@/components/app-shell/ChatDisplay'
import { LiveDock } from '@/components/screen/LiveDock'
import { SourceControlPanel } from '@/components/source-control/SourceControlPanel'
import { SESSION_DETAILS_MIN_WIDTH, SessionDetailsPanel, useHasSessionDetails, useOpenOnNewPlan } from '@/components/app-shell/session-details/SessionDetailsPanel'
import { isSpecPreviewPath, sameSpecPreviewPath, OPEN_SPEC_PREVIEW, OpenSpecPreviewContext, SpecPreviewPanel } from '@/components/specs/SpecPreviewPanel'
import { isMarkdownReviewPath } from '@/lib/markdown-review'
import { MarkdownReviewOverlay } from '@/components/markdown-review/MarkdownReviewOverlay'
import { pendingUserQuestionsAtom } from '@/atoms/user-questions'
import { detailsPlacement } from '@/components/app-shell/session-details/session-details-data'
import { sessionDetailsOpenAtom } from '@/atoms/session-details'
import { cn } from '@/lib/utils'
import { browserDockSessionsAtom, browserDockTabsAtom, toggleBrowserDockAtom } from '@/atoms/browser-dock'
import { sourceControlDockSessionsAtom, toggleSourceControlDockAtom } from '@/atoms/source-control-dock'
import { terminalDockSessionsAtom, toggleTerminalDockAtom } from '@/atoms/terminal-dock'
import { useChannelAvailable } from '@/hooks/useChannelAvailable'
import { useAllowedModels } from '@/hooks/useManagedSettings'
import { PanelHeader } from '@/components/app-shell/PanelHeader'
import { openQuickOpen } from '@/components/app-shell/quick-open-files'
import { ChatHeader } from '@/components/app-shell/chat-header/ChatHeader'
import { toast } from 'sonner'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { useAppShellContext, usePendingPermission, usePendingCredential, useSessionOptionsFor, useSession as useSessionData } from '@/context/AppShellContext'
import { rendererPerf } from '@/lib/perf'
import { isAbsolutePath } from '@/lib/drafts'
import { findLinkedFile } from '@/lib/linked-file'
import { DRAFTS_LOADED_EVENT } from '@/lib/drafts'
import { coerceInputText } from '@/lib/input-text'
import { deriveSessionMessagesLoadState, formatSessionLoadFailure } from '@/lib/session-load'
import { ensureSessionMessagesLoadedAtom, forceSessionMessagesReloadAtom, loadedSessionsAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import { getSessionTitle } from '@/utils/session'
import { usePrWatch } from '@/hooks/usePrWatch'
import { useSessionProjectTools } from '@/hooks/useSessionProjectTools'
import { filterProjectTools } from '@nexgile/shared/projects/tools'
// Model resolution: connection.defaultModel (no hardcoded defaults)
import { resolveEffectiveConnectionSlug, isSessionConnectionUnavailable } from '@config/llm-connections'
import { TaskUpdateStatusBar } from '@/components/app-shell/update-status/TaskUpdateStatusBar'
import { AnswerSourcePanel, type AnswerSource } from '@/components/answer-source/AnswerSourcePanel'
import { attachedDocument, documentKind } from '@/components/answer-source/document-text'
import { ShareChatPane } from '@/components/chat-share/ShareChatPane'
import { ChatToCloudPane } from '@/components/chat-to-cloud/ChatToCloudPane'
import { chatSharePaneAtom } from '@/atoms/chat-share'
import { lookBackPaneAtom } from '@/atoms/look-back'
import { LookBackPane } from '@/components/look-back/LookBackPane'
import { useCanLookBack } from '@/hooks/useLookBackPane'
import { chatToCloudPaneAtom } from '@/atoms/chats-to-cloud'
import { useCanShareChat } from '@/hooks/useChatShare'
import { useCanGoToCloud } from '@/hooks/useChatsToCloud'
import { ArtifactSidePanel } from '@/components/artifacts/ArtifactSidePanel'
import { ArtifactPanelContext } from '@/components/artifacts/artifact-open'
import { SaveAsArtifactProvider } from '@/components/artifacts/SaveAsArtifact'
import { AnswerHandoffsProvider } from '@/components/chat/AnswerHandoffs'
import { WorkedOutPlace } from '@/components/databases/WorkedOutPlace'
import { useArtifactSidePanel } from '@/components/artifacts/useArtifactSidePanel'
import { artifactToBringBack, nextDisplacedArtifact, sidePaneToClose, type DisplacedArtifact, type SidePaneTurnsState } from '@/components/artifacts/side-pane-turns'
import { dispatchFocusInputEvent } from '@/components/app-shell/input/focus-input-events'
import { peekAppHost, useRoleAllows } from '@/host'

// The terminal (xterm) loads on first use, not at startup
/**
 * What the conversation keeps beside the session details column; with less room the panel is drawn
 * on top of the conversation instead of squeezing it
 */
const CHAT_ROOM_BESIDE_DETAILS = 640

const TerminalDock = lazyPart(() => import('@/components/terminal/TerminalDock').then(m => ({ default: m.TerminalDock })))

export interface ChatPageProps {
  sessionId: string
  /** Shown inside another view that has its own header (a project's thread panel): no chat header. */
  hideHeader?: boolean
  /**
   * Shown above the transcript (a thread's "Done when"): at the top of its column while the browser
   * is beside it, so the browser takes the whole height; above the browser and the transcript otherwise.
   */
  transcriptTop?: React.ReactNode
}

const ChatPage = React.memo(function ChatPage({ sessionId, hideHeader = false, transcriptTop }: ChatPageProps) {
  const { t } = useTranslation()
  const mayUseSources = useRoleAllows('sessions:command', [sessionId, { type: 'setSources', sourceSlugs: ['one'] }])
  // Diagnostic: mark when component runs
  React.useLayoutEffect(() => {
    rendererPerf.markSessionSwitch(sessionId, 'panel.mounted')
  }, [sessionId])

  const {
    activeWorkspaceId,
    llmConnections,
    workspaceDefaultLlmConnection,
    onSendMessage,
    onOpenFile,
    onOpenUrl,
    workspaces,
    onRespondToPermission,
    onRespondToCredential,
    onSetActiveViewingSession,
    onEndActiveViewing,
    getDraft,
    hydrateDraftAttachments,
    onInputChange,
    onAttachmentsChange,
    enabledSources: workspaceSources,
    skills: workspaceSkills,
    chatStarters,
    labels,
    onSessionLabelsChange,
    enabledModes,
    onSessionSourcesChange,
    rightSidebarButton,
    leadingAction,
    isCompactMode,
    sessionListSearchQuery,
    isSearchModeActive,
    chatDisplayRef,
    onChatMatchInfoChange,
    isFocusedPanel,
  } = useAppShellContext()

  // Project tools (PRJ-08): a session in a project is offered only the sources and skills it has on
  const projectTools = useSessionProjectTools(sessionId)
  const enabledSources = React.useMemo(
    () => workspaceSources && filterProjectTools(projectTools, 'sources', workspaceSources, s => s.config.slug),
    [projectTools, workspaceSources],
  )
  const skills = React.useMemo(
    () => workspaceSkills && filterProjectTools(projectTools, 'skills', workspaceSkills, s => s.slug),
    [projectTools, workspaceSkills],
  )

  // The session's browser, docked beside the transcript (desktop only)
  const browserDockOpen = useAtomValue(browserDockSessionsAtom).has(sessionId)
  // Expanded pane, and always on a phone: the browser takes the whole panel
  const browserDockExpanded = (useAtomValue(browserDockTabsAtom)[sessionId]?.expanded ?? false) || !!isCompactMode
  const toggleBrowserDock = useSetAtom(toggleBrowserDockAtom)
  const closeBrowserDock = React.useCallback(
    () => toggleBrowserDock({ sessionId, open: false }),
    [toggleBrowserDock, sessionId],
  )
  // The browser's page is a native view drawn above the app: tooltips and menus opened from the
  // chat keep clear of it instead of being cut off at its edge
  const chatColumnRef = React.useRef<HTMLDivElement>(null)
  const [browserPageInsets, setBrowserPageInsets] = React.useState<FloatingInsets | null>(null)
  const handleBrowserPageArea = React.useCallback((area: { x: number; y: number; width: number; height: number } | null) => {
    const column = chatColumnRef.current
    const next = column ? insetsAvoiding(area, column.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }) : null
    setBrowserPageInsets(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [])

  const session = useSessionData(sessionId)
  const messagesRef = React.useRef(session?.messages)
  messagesRef.current = session?.messages
  const pendingSpec = useAtomValue(pendingUserQuestionsAtom)[sessionId]?.find(request => request.kind === 'followup' && request.spec)
  const [specPreview, setSpecPreview] = React.useState<{ sessionId: string; filePath: string } | null>(null)
  const specPreviewPath = specPreview?.sessionId === sessionId && !browserDockOpen ? specPreview.filePath : null
  const closeSpecPreview = React.useCallback(() => setSpecPreview(null), [])
  const [planPreview, setPlanPreview] = React.useState<{ sessionId: string; messageId: string } | null>(null)
  const [imagePreview, setImagePreview] = React.useState<{ sessionId: string; filePath: string; dataUrl: string; title?: string } | null>(null)
  const shownImage = imagePreview?.sessionId === sessionId && !browserDockOpen ? imagePreview : null
  const closeImagePreview = React.useCallback(() => setImagePreview(null), [])
  const loadPreviewImage = React.useCallback(() => Promise.resolve(shownImage?.dataUrl ?? ''), [shownImage?.dataUrl])
  const openSpecPreview = React.useCallback((filePath: string) => {
    closeBrowserDock()
    setImagePreview(null)
    setPlanPreview(null)
    setSpecPreview({ sessionId, filePath })
  }, [closeBrowserDock, sessionId])
  const shownSpecCheckpoint = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (pendingSpec?.kind !== 'followup' || !pendingSpec.spec || shownSpecCheckpoint.current === pendingSpec.requestId) return
    shownSpecCheckpoint.current = pendingSpec.requestId
    openSpecPreview(pendingSpec.spec.absolutePath)
  }, [pendingSpec, openSpecPreview])
  React.useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; filePath: string }>).detail
      if (detail?.sessionId !== sessionId || !isMarkdownReviewPath(detail.filePath)) return
      event.preventDefault()
      const filePath = isAbsolutePath(detail.filePath) ? detail.filePath : `${session?.workingDirectory ?? session?.sessionFolderPath}/${detail.filePath.replace(/^\.\//, '')}`
      const plan = session?.messages.findLast(message => message.role === 'plan' && message.planPath && sameSpecPreviewPath(message.planPath, filePath))
      if (plan) {
        closeBrowserDock()
        setImagePreview(null)
        setSpecPreview(null)
        setPlanPreview({ sessionId, messageId: plan.id })
        return
      }
      openSpecPreview(filePath)
    }
    window.addEventListener(OPEN_SPEC_PREVIEW, open)
    return () => window.removeEventListener(OPEN_SPEC_PREVIEW, open)
  }, [sessionId, session?.workingDirectory, session?.sessionFolderPath, session?.messages, openSpecPreview, closeBrowserDock])
  const [planPreviewContainer, setPlanPreviewContainer] = React.useState<HTMLDivElement | null>(null)
  const selectedPlan = planPreview?.sessionId === sessionId && !browserDockOpen
    ? session?.messages.find(message => message.id === planPreview.messageId)
    : undefined
  // Follow revisions of this file, without jumping to a different plan in the session.
  const previewPlan = selectedPlan?.planPath
    ? session?.messages.findLast(message => message.role === 'plan' && message.planPath === selectedPlan.planPath)
    : selectedPlan
  const planPreviewMessageId = previewPlan?.id ?? null
  const planPreviewPath = previewPlan?.planPath
  const [livePlan, setLivePlan] = React.useState<{ messageId: string; content?: string; error?: string } | null>(null)
  React.useEffect(() => {
    if (!planPreviewMessageId || !planPreviewPath) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const content = await window.electronAPI.readFile(planPreviewPath)
        if (!cancelled) setLivePlan(previous =>
          previous?.messageId === planPreviewMessageId && previous.content === content && !previous.error
            ? previous
            : { messageId: planPreviewMessageId, content },
        )
      } catch {
        if (!cancelled) setLivePlan(previous => ({
          messageId: planPreviewMessageId,
          content: previous?.messageId === planPreviewMessageId ? previous.content : undefined,
          error: t('chatView.thePlanFileCouldNotBe'),
        }))
      } finally {
        // Poll only the open plan; no overlapping reads or global file watcher to steal.
        if (!cancelled) timer = setTimeout(refresh, 1500)
      }
    }
    void refresh()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [planPreviewMessageId, planPreviewPath, previewPlan?.content])
  const closePlanPreview = React.useCallback(() => setPlanPreview(null), [])
  const [planEditBusy, setPlanEditBusy] = React.useState(false)
  const editPlanPreview = React.useCallback(async (messageId: string, action: 'apply' | 'undo' | 'cancel' | 'status', quote?: string, instruction?: string, annotationId?: string) => {
    const editing = action === 'apply' || action === 'undo'
    if (editing) setPlanEditBusy(true)
    try { return await window.electronAPI.sessionCommand(sessionId, { type: 'planPreviewEdit', messageId, action, quote, instruction, annotationId }) }
    finally { if (editing) setPlanEditBusy(false) }
  }, [sessionId])
  const openPlanPreview = React.useCallback((messageId: string) => {
    closeBrowserDock()
    setImagePreview(null)
    setSpecPreview(null)
    setPlanPreview({ sessionId, messageId })
  }, [closeBrowserDock, sessionId])
  const previewMessages = React.useRef(session?.messages)
  previewMessages.current = session?.messages
  React.useEffect(() => {
    if (browserDockOpen) { setPlanPreview(null); setSpecPreview(null); setImagePreview(null) }
  }, [browserDockOpen])
  const planPreviewHost = React.useMemo(() => ({
    container: planPreviewContainer,
    messageId: planPreviewMessageId,
    content: livePlan?.messageId === planPreviewMessageId ? livePlan.content : undefined,
    error: livePlan?.messageId === planPreviewMessageId ? livePlan.error : undefined,
    open: openPlanPreview,
    close: closePlanPreview,
    edit: editPlanPreview,
    busy: planEditBusy,
  }), [planPreviewContainer, planPreviewMessageId, livePlan, openPlanPreview, closePlanPreview, editPlanPreview, planEditBusy])

  // The session's Source Control pane, beside the transcript (desktop only)
  const sourceControlOpen = useAtomValue(sourceControlDockSessionsAtom).has(sessionId) && !isCompactMode
  const toggleSourceControl = useSetAtom(toggleSourceControlDockAtom)
  const closeSourceControl = React.useCallback(
    () => toggleSourceControl({ sessionId, open: false }),
    [toggleSourceControl, sessionId],
  )

  React.useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<NonNullable<typeof imagePreview>>).detail
      if (detail?.sessionId !== sessionId || !isFocusedPanel || !detail.filePath || !detail.dataUrl) return
      event.preventDefault()
      closeBrowserDock()
      closeSourceControl()
      setPlanPreview(null)
      setSpecPreview(null)
      setImagePreview(detail)
    }
    window.addEventListener('nexgile:open-image-preview', open)
    return () => window.removeEventListener('nexgile:open-image-preview', open)
  }, [sessionId, isFocusedPanel, closeBrowserDock, closeSourceControl])
  React.useEffect(() => { if (sourceControlOpen) setImagePreview(null) }, [sourceControlOpen])

  // `/btw` side questions (MSH-09), beside the transcript
  const btwPaneOpen = useAtomValue(btwPaneSessionsAtom).has(sessionId)

  // The artifact beside the chat (ART-22): opened from a card, or by itself for a new artifact
  const artifactPanel = useArtifactSidePanel(sessionId, { available: !isCompactMode, focused: !!isFocusedPanel })
  const artifactPanelState = artifactPanel.open
  const setArtifactShown = artifactPanel.setShown
  const artifactPanelId = artifactPanelState?.id
  const onArtifactShown = React.useCallback(
    (shown: { name: string; version: number } | null) => { if (artifactPanelId) setArtifactShown(artifactPanelId, shown) },
    [setArtifactShown, artifactPanelId],
  )
  const focusComposer = React.useCallback(() => dispatchFocusInputEvent({ sessionId }), [sessionId])
  // The artifact panel and the browser take turns beside the chat: the one opened last stays
  const closeArtifactPanel = artifactPanel.close
  const sidePanesBefore = React.useRef<SidePaneTurnsState>({ artifactId: artifactPanelId ?? null, browserOpen: browserDockOpen })
  // An artifact the agent's browser pushed aside mid-turn comes back when the turn ends
  const turnProcessing = !!session?.isProcessing
  const displacedArtifact = React.useRef<DisplacedArtifact | null>(null)
  const turnProcessingBefore = React.useRef(turnProcessing)
  React.useEffect(() => {
    const before = sidePanesBefore.current
    const now: SidePaneTurnsState = { artifactId: artifactPanelId ?? null, browserOpen: browserDockOpen }
    const close = sidePaneToClose(before, now)
    sidePanesBefore.current = now
    displacedArtifact.current = nextDisplacedArtifact(displacedArtifact.current, before, now, close, turnProcessing)
    if (close === 'browser') closeBrowserDock()
    else if (close === 'artifact') closeArtifactPanel()
  }, [artifactPanelId, browserDockOpen, closeBrowserDock, closeArtifactPanel, turnProcessing])
  const panelOpener = artifactPanel.opener
  React.useEffect(() => {
    const wasProcessing = turnProcessingBefore.current
    turnProcessingBefore.current = turnProcessing
    const bringBack = artifactToBringBack(displacedArtifact.current, sidePanesBefore.current, wasProcessing, turnProcessing)
    if (!bringBack || !panelOpener) return
    displacedArtifact.current = null
    closeBrowserDock()
    panelOpener.open({ id: bringBack }, { focus: false })
  }, [turnProcessing, panelOpener, closeBrowserDock])

  // The document a statement of an answer comes from, beside the chat: it takes turns with the other panes
  const [answerSource, setAnswerSource] = React.useState<(AnswerSource & { sessionId: string }) | null>(null)
  const answerSourceLink = React.useRef<Element | null>(null)
  const openAnswerSource = React.useCallback((source: AnswerSource) => {
    closeBrowserDock()
    closeSourceControl()
    closeArtifactPanel()
    setImagePreview(null)
    setSpecPreview(null)
    setPlanPreview(null)
    setAnswerSource({ ...source, sessionId })
  }, [closeBrowserDock, closeSourceControl, closeArtifactPanel, sessionId])
  const closeAnswerSource = React.useCallback(() => {
    setAnswerSource(null)
    const link = answerSourceLink.current
    if (link instanceof HTMLElement && link.isConnected) link.focus({ preventScroll: true })
    else focusComposer()
  }, [focusComposer])
  // Going on in the cloud (CLI-5), beside the transcript: it takes turns with the other panes too
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const sessionMeta = sessionMetaMap.get(sessionId)
  const [toCloudPane, setToCloudPane] = useAtom(chatToCloudPaneAtom)
  const canGoToCloud = useCanGoToCloud(sessionMeta)
  const toCloudOpen = toCloudPane === sessionId && canGoToCloud && !hideHeader
  const closeToCloud = React.useCallback(() => {
    setToCloudPane(null)
    focusComposer()
  }, [setToCloudPane, focusComposer])
  // Sharing the chat (SHW-4) in the same place; the pane of a project's thread has a view of its own for it
  const [sharePane, setSharePane] = useAtom(chatSharePaneAtom)
  const canShare = useCanShareChat(sessionMeta)
  const shareOpen = sharePane === sessionId && canShare && !hideHeader && !toCloudOpen
  const closeShare = React.useCallback(() => {
    setSharePane(null)
    focusComposer()
  }, [setSharePane, focusComposer])
  // The look back at the chat (WIS-6) in the same place; a project's thread has a view of its own for it too
  const [lookBackPane, setLookBackPane] = useAtom(lookBackPaneAtom)
  const canLookBack = useCanLookBack(sessionMeta)
  const lookBackOpen = lookBackPane === sessionId && canLookBack && !!activeWorkspaceId && !hideHeader && !toCloudOpen && !shareOpen
  const closeLookBack = React.useCallback(() => {
    setLookBackPane(null)
    focusComposer()
  }, [setLookBackPane, focusComposer])
  const titledPaneOpen = toCloudOpen || shareOpen || lookBackOpen
  React.useEffect(() => {
    if (!titledPaneOpen) return
    closeBrowserDock()
    closeSourceControl()
    closeArtifactPanel()
    setImagePreview(null)
    setSpecPreview(null)
    setPlanPreview(null)
    setAnswerSource(null)
  }, [titledPaneOpen, closeBrowserDock, closeSourceControl, closeArtifactPanel])
  const otherSidePane = browserDockOpen || sourceControlOpen || !!planPreviewMessageId || !!specPreviewPath || !!shownImage || !!artifactPanelState
  React.useEffect(() => { if (otherSidePane) setAnswerSource(null) }, [otherSidePane])
  // One that is opened after it takes its place
  const otherPaneBefore = React.useRef(otherSidePane)
  React.useEffect(() => {
    if (otherSidePane && !otherPaneBefore.current && toCloudOpen) setToCloudPane(null)
    if (otherSidePane && !otherPaneBefore.current && shareOpen) setSharePane(null)
    if (otherSidePane && !otherPaneBefore.current && lookBackOpen) setLookBackPane(null)
    otherPaneBefore.current = otherSidePane
  }, [otherSidePane, toCloudOpen, setToCloudPane, shareOpen, setSharePane, lookBackOpen, setLookBackPane])
  const shownAnswerSource = answerSource?.sessionId === sessionId && !otherSidePane ? answerSource : null

  // A pane that goes above or below the transcript on a chat page under 720px (the row turns to a column)
  const stacksWhenNarrow = (browserDockOpen && !browserDockExpanded) || sourceControlOpen || !!planPreviewMessageId || !!specPreviewPath || !!shownImage

  // The session details panel (as in Claude Code): the plan and background tasks, shown and hidden
  // by the header's button (one choice for every chat, open by default). It always belongs to the
  // chat window, at its right edge, never to the browser, an artifact or another side pane. With none
  // of them open and the conversation keeping CHAT_ROOM_BESIDE_DETAILS beside it (measured below), it
  // is a column there; otherwise it is drawn on top of the transcript, above the chat box
  // (SessionDetailsPanel `overlay`, through ChatDisplay's `transcriptOverlay`). There it hides text:
  // while it only says "No steps yet" it waits for the button.
  const sidePaneOpen = browserDockOpen || btwPaneOpen || sourceControlOpen || !!planPreviewMessageId || !!specPreviewPath || !!shownImage || !!artifactPanelState || !!shownAnswerSource || titledPaneOpen
  // The row of the transcript and its side panes (state: it mounts once the chat has loaded)
  const [rowEl, setRowEl] = React.useState<HTMLDivElement | null>(null)
  const [sessionDetailsChoice, setSessionDetailsChoice] = useAtom(sessionDetailsOpenAtom)
  const [sessionDetailsRoom, setSessionDetailsRoom] = React.useState(true)
  const [emptyDetailsAsked, setEmptyDetailsAsked] = React.useState(false)
  const hasSessionDetails = useHasSessionDetails(sessionId)
  const sessionDetailsAt = detailsPlacement({ open: !isCompactMode && sessionDetailsChoice, sidePane: sidePaneOpen, room: sessionDetailsRoom, hasContent: hasSessionDetails, asked: emptyDetailsAsked })
  const sessionDetailsShown = sessionDetailsAt !== null
  const toggleSessionDetails = React.useCallback(() => {
    setSessionDetailsChoice(!sessionDetailsShown)
    setEmptyDetailsAsked(!sessionDetailsShown)
  }, [sessionDetailsShown, setSessionDetailsChoice])
  const closeSessionDetails = React.useCallback(() => setSessionDetailsChoice(false), [setSessionDetailsChoice])
  // Asked for in one chat, or beside one side pane: not again over the next
  React.useEffect(() => setEmptyDetailsAsked(false), [sessionId, sidePaneOpen])
  // The room for the column (no side pane open, so the row is the chat window): the row less the
  // conversation's room. Under the column's least it is drawn on top instead. The room is also the
  // column's widest (`--session-details-room`), so dragging it wider never squeezes the conversation.
  React.useLayoutEffect(() => {
    const row = rowEl
    if (!row || isCompactMode) return
    const measure = () => {
      const room = Math.floor(row.getBoundingClientRect().width - CHAT_ROOM_BESIDE_DETAILS)
      row.style.setProperty('--session-details-room', `${Math.max(0, room)}px`)
      setSessionDetailsRoom(room >= SESSION_DETAILS_MIN_WIDTH)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [rowEl, isCompactMode])

  // A preview or the session details column beside the transcript: the title row gets the hairline a
  // side pane gives it
  const previewOpen = !!planPreviewMessageId || !!specPreviewPath
  // On a phone what opens beside the chat takes its place until it is closed: under each other neither could be read
  const fillsPhone = !!isCompactMode && (previewOpen || !!shownImage)
  const sendEditorCommandMessage = React.useCallback(
    (text: string) => onSendMessage(sessionId, text),
    [onSendMessage, sessionId],
  )

  // The session's terminal, under the transcript (desktop only; the shell runs in the main process)
  // Only where the server offers terminals (the web app: the runner's RUN-07 channels, WEB-08; a viewer reads them)
  const terminalOpenable = useChannelAvailable('terminal:open')
  const terminalReadable = useChannelAvailable('terminal:getOutput')
  const terminalAvailable = terminalOpenable || terminalReadable
  const terminalDockOpen = useAtomValue(terminalDockSessionsAtom).has(sessionId) && !isCompactMode && terminalAvailable
  const toggleTerminalDock = useSetAtom(toggleTerminalDockAtom)
  const closeTerminalDock = React.useCallback(
    () => toggleTerminalDock({ sessionId, open: false }),
    [toggleTerminalDock, sessionId],
  )
  // On a phone both are opened from the chat's menu: the terminal over the chat, to be read, and only when asked for,
  // since a server that the agent starts opens the panel by itself on a wide window
  const [phoneTerminalOf, setPhoneTerminalOf] = React.useState<string | null>(null)
  const phoneTerminalOpen = !!isCompactMode && terminalAvailable && phoneTerminalOf === sessionId
  const closePhoneTerminal = React.useCallback(() => setPhoneTerminalOf(null), [])
  const openPhoneTerminal = React.useCallback(() => setPhoneTerminalOf(sessionId), [sessionId])
  const showTerminalOnPhone = isCompactMode && terminalAvailable ? openPhoneTerminal : undefined
  const browserOpenable = useChannelAvailable('browser-pane:create')
  const browserWatchable = useChannelAvailable('browser-pane:list')
  const openBrowserDock = React.useCallback(() => toggleBrowserDock({ sessionId, open: true }), [toggleBrowserDock, sessionId])
  const showBrowserOnPhone = isCompactMode && (browserOpenable || browserWatchable) ? openBrowserDock : undefined

  // Use the unified session options hook for clean access
  const {
    options: sessionOpts,
    setOption,
    setPermissionMode,
  } = useSessionOptionsFor(sessionId)

  // Track if messages are loaded for this session (for lazy loading)
  const loadedSessions = useAtomValue(loadedSessionsAtom)
  const messagesLoaded = loadedSessions.has(sessionId)
  // A new to-do list from the agent opens the session details panel again
  useOpenOnNewPlan(sessionId, messagesLoaded)
  React.useEffect(() => {
    if (!messagesLoaded) return
    const knownPlans = new Set(previewMessages.current?.filter(message => message.role === 'plan').map(message => message.id))
    return window.electronAPI.onSessionEvent(event => {
      if (event.type !== 'plan_submitted' || event.sessionId !== sessionId || knownPlans.has(event.message.id)) return
      knownPlans.add(event.message.id)
      if (!event.message.planDecision && event.message.planPath && /\.(md|markdown|mdx)$/i.test(event.message.planPath)) openPlanPreview(event.message.id)
    })
  }, [sessionId, messagesLoaded, openPlanPreview])

  // Check if session exists in metadata (for loading state detection)

  // Fallback: ensure messages are loaded when session is viewed
  const ensureMessagesLoaded = useSetAtom(ensureSessionMessagesLoadedAtom)
  const forceMessagesReload = useSetAtom(forceSessionMessagesReloadAtom)
  const [messagesLoadError, setMessagesLoadError] = React.useState<string | null>(null)
  React.useLayoutEffect(() => {
    if (messagesLoaded || messagesLoadError) peekAppHost()?.workspaceMenu?.onSessionShown?.(sessionId)
  }, [sessionId, messagesLoaded, messagesLoadError])
  const [messagesRetrying, setMessagesRetrying] = React.useState(false)
  const autoForcedReloadSessionRef = React.useRef<string | null>(null)
  const shouldForceInitialMessagesReload = React.useMemo(() => {
    const expectedMessageCount = session?.messageCount ?? sessionMeta?.messageCount ?? 0
    return messagesLoaded
      && !!session
      && (session.messages?.length ?? 0) === 0
      && (expectedMessageCount > 0 || !!session.lastFinalMessageId || !!sessionMeta?.lastFinalMessageId)
  }, [messagesLoaded, session, sessionMeta])

  React.useEffect(() => {
    let cancelled = false
    setMessagesLoadError(null)
    setMessagesRetrying(false)

    if (shouldForceInitialMessagesReload && autoForcedReloadSessionRef.current === sessionId) {
      setMessagesLoadError(t('chatView.sessionMessagesAreNotAvailable'))
      return () => {
        cancelled = true
      }
    }

    const useForceReload = shouldForceInitialMessagesReload
    if (useForceReload) {
      autoForcedReloadSessionRef.current = sessionId
    }

    const loadPromise = useForceReload
      ? forceMessagesReload(sessionId)
      : ensureMessagesLoaded(sessionId)

    loadPromise
      .then((loadedSession) => {
        if (!cancelled && !loadedSession) {
          setMessagesLoadError(t('chatView.sessionMessagesAreNotAvailable'))
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setMessagesLoadError(formatSessionLoadFailure(error))
        }
      })

    return () => {
      cancelled = true
    }
  }, [sessionId, ensureMessagesLoaded, forceMessagesReload, shouldForceInitialMessagesReload])

  const handleRetryMessagesLoad = React.useCallback(async () => {
    setMessagesLoadError(null)
    setMessagesRetrying(true)

    try {
      const loadedSession = await forceMessagesReload(sessionId)
      if (!loadedSession) {
        setMessagesLoadError(t('chatView.sessionMessagesAreNotAvailable'))
      }
    } catch (error) {
      setMessagesLoadError(formatSessionLoadFailure(error))
    } finally {
      setMessagesRetrying(false)
    }
  }, [forceMessagesReload, sessionId])

  const messageLoadState = React.useMemo(() => deriveSessionMessagesLoadState({
    session,
    sessionMeta,
    messagesLoaded,
    loadError: messagesLoadError,
  }), [session, sessionMeta, messagesLoaded, messagesLoadError])

  // Perf: Mark when session data is available
  const sessionLoadedMarkedRef = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    if (session && sessionLoadedMarkedRef.current !== sessionId) {
      sessionLoadedMarkedRef.current = sessionId
      rendererPerf.markSessionSwitch(sessionId, 'session.loaded')
    }
  }, [sessionId, session])

  // Track window focus state for marking session as read when app regains focus
  const [isWindowFocused, setIsWindowFocused] = React.useState(true)
  React.useEffect(() => {
    window.electronAPI.getWindowFocusState().then(setIsWindowFocused)
    const cleanup = window.electronAPI.onWindowFocusChange(setIsWindowFocused)
    return cleanup
  }, [])

  // Track which session user is viewing (for unread state machine).
  // This tells main process user is looking at this session, so:
  // 1. If not processing → clear hasUnread immediately
  // 2. If processing → when it completes, main process will clear hasUnread
  // The main process handles all the logic; we just report viewing state.
  React.useEffect(() => {
    if (session && isWindowFocused && isFocusedPanel !== false) {
      onSetActiveViewingSession(session.id)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, isWindowFocused, isFocusedPanel, onSetActiveViewingSession])
  const viewedId = session?.id
  React.useEffect(() => {
    if (viewedId) return () => onEndActiveViewing(viewedId)
  }, [viewedId, onEndActiveViewing])

  // Get pending permission and credential for this session
  const pendingPermission = usePendingPermission(sessionId)
  const pendingCredential = usePendingCredential(sessionId)

  // Track draft value for this session
  // The page stays when another chat is opened: its draft is there with the first drawing, never the one of the chat
  // before, and what the box still hands over for that chat then does not come into this one
  const [draft, setDraft] = React.useState(() => ({ sessionId, text: coerceInputText(getDraft(sessionId)) }))
  const isOwnDraft = draft.sessionId === sessionId
  const inputValue = isOwnDraft ? draft.text : coerceInputText(getDraft(sessionId))
  if (!isOwnDraft) setDraft({ sessionId, text: inputValue })
  const inputValueRef = React.useRef(inputValue)
  inputValueRef.current = inputValue
  const setInputValue = React.useCallback((text: string) => {
    setDraft(shown => shown.sessionId === sessionId && shown.text !== text ? { sessionId, text } : shown)
  }, [sessionId])

  // Re-sync from parent when session changes
  React.useEffect(() => {
    setInputValue(coerceInputText(getDraft(sessionId)))
  }, [getDraft, sessionId, setInputValue])

  // Sync when draft is set externally (e.g., from notifications or shortcuts)
  // PERFORMANCE NOTE: This bounded polling (max 10 attempts × 50ms = 500ms)
  // handles external draft injection. Drafts use a ref for typing performance,
  // so they're not directly reactive. This polling only runs on session switch,
  // not continuously. Alternative: Add a Jotai atom for draft changes.
  React.useEffect(() => {
    let attempts = 0
    const maxAttempts = 10
    const interval = setInterval(() => {
      const currentDraft = coerceInputText(getDraft(sessionId))
      if (currentDraft !== inputValueRef.current && currentDraft !== '') {
        setInputValue(currentDraft)
        clearInterval(interval)
      }
      attempts++
      if (attempts >= maxAttempts) {
        clearInterval(interval)
      }
    }, 50)

    return () => clearInterval(interval)
  }, [sessionId, getDraft])

  // Listen for restore-input events (queued messages restored to input on abort)
  React.useEffect(() => {
    const handler = (e: Event) => {
      const { sessionId: targetId, text } = (e as CustomEvent).detail ?? {}
      if (targetId === sessionId) {
        const nextText = coerceInputText(text)
        setInputValue(nextText)
        inputValueRef.current = nextText
      }
    }
    window.addEventListener('craft:restore-input', handler)
    return () => window.removeEventListener('craft:restore-input', handler)
  }, [sessionId])

  const handleInputChange = React.useCallback((value: string) => {
    const nextText = coerceInputText(value)
    setInputValue(nextText)
    onInputChange(sessionId, nextText)
  }, [sessionId, onInputChange, setInputValue])

  // Attachments draft state — hydrated async from persisted refs on session switch.
  // `[]` is the safe default while hydration is in flight; FreeFormInput seeds its
  // local state from this prop and swaps in the restored list when ready.
  const [attachmentsValue, setAttachmentsValue] = React.useState<import('../../shared/types').FileAttachment[]>([])

  React.useEffect(() => {
    let cancelled = false
    const hydrate = () => {
      void hydrateDraftAttachments(sessionId).then((atts) => {
        // Files attached meanwhile stay
        if (!cancelled && atts.length > 0) setAttachmentsValue(current => current.length === 0 ? atts : current)
      })
    }
    setAttachmentsValue([])
    hydrate()
    // After a reload the chat may be open before the drafts are here
    const onDraftsLoaded = () => {
      const text = coerceInputText(getDraft(sessionId))
      if (text && !inputValueRef.current) setInputValue(text)
      hydrate()
    }
    window.addEventListener(DRAFTS_LOADED_EVENT, onDraftsLoaded)
    return () => {
      cancelled = true
      window.removeEventListener(DRAFTS_LOADED_EVENT, onDraftsLoaded)
    }
  }, [sessionId, hydrateDraftAttachments, getDraft])

  const handleAttachmentsChange = React.useCallback((attachments: import('../../shared/types').FileAttachment[]) => {
    setAttachmentsValue(attachments)
    onAttachmentsChange(sessionId, attachments)
  }, [sessionId, onAttachmentsChange])

  // The files of a message that did not reach the server: beside those attached meanwhile
  React.useEffect(() => {
    const handler = (e: Event) => {
      const { sessionId: targetId, attachments } = (e as CustomEvent).detail ?? {}
      if (targetId !== sessionId) return
      e.preventDefault() // taken
      handleAttachmentsChange([...attachmentsValue, ...attachments])
    }
    window.addEventListener('craft:restore-attachments', handler)
    return () => window.removeEventListener('craft:restore-attachments', handler)
  }, [sessionId, attachmentsValue, handleAttachmentsChange])

  // Session model change handler - persists per-session model and connection
  const handleModelChange = React.useCallback((model: string, connection?: string) => {
    if (activeWorkspaceId) {
      void window.electronAPI.setSessionModel(sessionId, activeWorkspaceId, model, connection)
        .catch(error => toast.error(error instanceof Error ? error.message : String(error)))
    }
  }, [sessionId, activeWorkspaceId])

  // Picks the connection of an empty session, or switches the Claude account of a started one (OSS #1155)
  const handleConnectionChange = React.useCallback(async (connectionSlug: string, switchAccount?: boolean) => {
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'setConnection', connectionSlug, switchAccount })
    } catch (error) {
      console.error('Failed to change connection:', error)
      if (switchAccount) {
        toast.error(t('chat.modelPicker.switchAccountFailed'), {
          description: error instanceof Error ? error.message : undefined,
        })
      }
    }
  }, [sessionId, t])

  // Check if session's locked connection has been removed
  const connectionUnavailable = React.useMemo(() =>
    isSessionConnectionUnavailable(session?.llmConnection, llmConnections),
    [session?.llmConnection, llmConnections]
  )

  const allowedModels = useAllowedModels()
  // Effective model for this session (session-specific or global fallback)
  const effectiveModel = React.useMemo(() => {
    if (session?.model) return session.model

    // When connection is unavailable, don't resolve through a different connection
    if (connectionUnavailable) return session?.model ?? ''

    const connectionSlug = resolveEffectiveConnectionSlug(
      session?.llmConnection, workspaceDefaultLlmConnection, llmConnections
    )
    const connection = connectionSlug ? llmConnections.find(c => c.slug === connectionSlug) : null

    return allowedModels.unchosen(connection)
  }, [session?.id, session?.model, session?.llmConnection, workspaceDefaultLlmConnection, llmConnections, connectionUnavailable, allowedModels])

  // Working directory for this session
  const workingDirectory = session?.workingDirectory
  // Coding mode's header PR chip: desktop only, with a folder. The chip itself renders only once that
  // folder is a git repo whose branch has a PR (see ChatHeaderPrChip).
  const prWatch = usePrWatch(sessionId, !!sessionOpts.codingMode && !!workingDirectory && !isCompactMode, workingDirectory)
  const activeWorkspace = React.useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || null,
    [workspaces, activeWorkspaceId]
  )
  const additionalDirectories = session?.additionalDirectories
  const sourceControlFolders = React.useMemo(() => {
    const primary = workingDirectory && workingDirectory !== session?.sessionFolderPath ? [workingDirectory] : []
    return [...primary, ...(additionalDirectories ?? [])]
  }, [workingDirectory, session?.sessionFolderPath, additionalDirectories])
  const handleWorkingDirectoryChange = React.useCallback(async (path: string) => {
    if (!session) return
    try {
      await window.electronAPI.sessionCommand(session.id, { type: 'updateWorkingDirectory', dir: path })
    } catch (error) {
      // The cloud's runner takes only folders of the checkouts, and says so
      toast.error(ipcErrorMessage(error))
    }
  }, [session])

  // Keeps the link click (`click`) on every path, so the file-link menu opens next to the link.
  const handleOpenFile = React.useCallback(
    async (path: string, click?: FileLinkClick) => {
      const link = document.activeElement
      // From the chat's folder, or the workspace's where the chat has none
      const found = await findLinkedFile({ path, folder: workingDirectory || activeWorkspace?.rootPath, search: (folder, name) => window.electronAPI.searchFiles(folder, name) })
      if (found.kind === 'several' && workingDirectory && openQuickOpen(click?.line ? `${found.query}:${click.line}` : found.query)) {
        toast.info(t('chat.severalFilesOfName', { name: found.name }))
        return
      }
      // The words a statement comes from: shown in the document, beside the answer
      const quote = click?.altKey ? undefined : click?.quote
      const source = quote && found.kind === 'missing' ? attachedDocument(messagesRef.current ?? [], path) ?? found.path : found.path
      if (quote && documentKind(source)) {
        answerSourceLink.current = link
        openAnswerSource({ path: source, quote })
      } else {
        onOpenFile(found.path, click)
      }
      if (found.kind === 'file' && found.closest) toast.info(t('chat.openedClosestMatch', { path: found.closest }))
    },
    [onOpenFile, openAnswerSource, workingDirectory, activeWorkspace?.rootPath, t]
  )

  const handleOpenUrl = React.useCallback(
    (url: string, external?: boolean) => {
      onOpenUrl(url, external, sessionId)
    },
    [onOpenUrl, sessionId]
  )

  // Perf: Mark when data is ready
  const dataReadyMarkedRef = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    if (messageLoadState.messagesReady && session && dataReadyMarkedRef.current !== sessionId) {
      dataReadyMarkedRef.current = sessionId
      rendererPerf.markSessionSwitch(sessionId, 'data.ready')
    }
  }, [sessionId, messageLoadState.messagesReady, session])

  // Perf: Mark render complete after paint
  React.useEffect(() => {
    if (session) {
      const rafId = requestAnimationFrame(() => {
        rendererPerf.endSessionSwitch(sessionId)
      })
      return () => cancelAnimationFrame(rafId)
    }
  }, [sessionId, session])

  // `transcriptTop` goes at the top of the transcript's column while the browser is beside it (720px
  // and wider, as the container query below); otherwise above everything, as the thread pane had it
  const [pageEl, setPageEl] = React.useState<HTMLDivElement | null>(null)
  const [roomBeside, setRoomBeside] = React.useState(false)
  const measuresWidth = !!transcriptTop && browserDockOpen
  React.useLayoutEffect(() => {
    if (!measuresWidth || !pageEl) return
    const measure = () => setRoomBeside(pageEl.getBoundingClientRect().width >= 720)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(pageEl)
    return () => observer.disconnect()
  }, [measuresWidth, pageEl])
  const topBesideBrowser = measuresWidth && !browserDockExpanded && roomBeside

  // Get display title for header - use getSessionTitle for consistent fallback logic with SessionList
  // Priority: name > first user message > preview > "New chat"
  const displayTitle = session ? getSessionTitle(session) : (sessionMeta ? getSessionTitle(sessionMeta) : t('chat.session'))
  const sharedUrl = session?.sharedUrl || sessionMeta?.sharedUrl || null
  // Use isAsyncOperationOngoing for shimmer effect (sharing, updating share, revoking, title regeneration)
  const isAsyncOperationOngoing = session?.isAsyncOperationOngoing || sessionMeta?.isAsyncOperationOngoing || false

  // Handle missing session - loading or deleted
  if (!session) {
    if (sessionMeta) {
      // Session exists in metadata but not loaded yet - show loading state
      const skeletonSession = {
        id: sessionMeta.id,
        workspaceId: sessionMeta.workspaceId,
        workspaceName: '',
        name: sessionMeta.name,
        preview: sessionMeta.preview,
        lastMessageAt: sessionMeta.lastMessageAt || 0,
        messages: [],
        isProcessing: sessionMeta.isProcessing || false,
        isFlagged: sessionMeta.isFlagged,
        workingDirectory: sessionMeta.workingDirectory,
        enabledSourceSlugs: sessionMeta.enabledSourceSlugs,
      }

      return (
        <div className="h-full flex flex-col">
          {!hideHeader && (
            <ChatHeader
              sessionId={sessionId}
              item={sessionMeta}
              title={displayTitle}
              isRegeneratingTitle={isAsyncOperationOngoing}
              sharedUrl={sharedUrl}
              workingDirectory={sessionMeta.workingDirectory}
              sessionDetailsShown={sessionDetailsShown}
              onToggleSessionDetails={toggleSessionDetails}
            />
          )}
          {transcriptTop}
          <div className="flex-1 flex flex-col min-h-0">
            <ChatDisplay
              ref={chatDisplayRef}
              session={skeletonSession}
              onSendMessage={() => {}}
              onOpenFile={handleOpenFile}
              onOpenUrl={handleOpenUrl}
              currentModel={effectiveModel}
              onModelChange={handleModelChange}
              onConnectionChange={handleConnectionChange}
              pendingPermission={undefined}
              onRespondToPermission={onRespondToPermission}
              pendingCredential={undefined}
              onRespondToCredential={onRespondToCredential}
              thinkingLevel={sessionOpts.thinkingLevel}
              onThinkingLevelChange={(level) => setOption('thinkingLevel', level)}
              codingMode={sessionOpts.codingMode}
              onCodingModeChange={(enabled) => setOption('codingMode', enabled)}
              permissionMode={sessionOpts.permissionMode}
              previousPermissionMode={sessionOpts.previousPermissionMode}
              onPermissionModeChange={setPermissionMode}
              enabledModes={enabledModes}
              inputValue={inputValue}
              onInputChange={handleInputChange}
              attachmentsValue={attachmentsValue}
              onAttachmentsChange={handleAttachmentsChange}
              sources={enabledSources}
              skills={skills}
              chatStarters={chatStarters}
              workspaceId={activeWorkspaceId || undefined}
              onSourcesChange={mayUseSources ? (slugs) => onSessionSourcesChange?.(sessionId, slugs) : undefined}
              workingDirectory={sessionMeta.workingDirectory}
              onWorkingDirectoryChange={handleWorkingDirectoryChange}
              messagesLoading={messageLoadState.messagesLoading || (messagesRetrying && !messageLoadState.messagesReady)}
              messagesLoadError={messageLoadState.error}
              messagesRetrying={messagesRetrying}
              onRetryMessagesLoad={handleRetryMessagesLoad}
              searchQuery={sessionListSearchQuery}
              isSearchModeActive={isSearchModeActive}
              onMatchInfoChange={onChatMatchInfoChange}
              connectionUnavailable={connectionUnavailable}
              compactMode={!!isCompactMode}
              enableCompactModelPicker={!!isCompactMode}
            />
          </div>
        </div>
      )
    }

    // Session truly doesn't exist
    return (
      <div className="h-full flex flex-col">
        <PanelHeader  title={t('chat.session')} leadingAction={leadingAction} rightSidebarButton={rightSidebarButton} />
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <AlertCircle className="h-10 w-10" />
          <p className="text-sm">{t('chat.sessionNoLongerExists')}</p>
        </div>
      </div>
    )
  }

  return (
    <PlanPreviewDockContext.Provider value={planPreviewHost}>
    <MarkdownLinkScope onFileClick={handleOpenFile} onUrlClick={handleOpenUrl}>
    <OpenSpecPreviewContext.Provider value={specPreviewPath}>
    <ArtifactPanelContext.Provider value={artifactPanel.opener}>
    <SaveAsArtifactProvider>
    <AnswerHandoffsProvider>
    <WorkedOutPlace dockId={sessionId}>
    <div ref={setPageEl} className="h-full flex flex-col @container/chatpage">
      {!topBesideBrowser && transcriptTop}
      {!hideHeader && (
        <ChatHeader
          sessionId={sessionId}
          item={sessionMeta}
          title={displayTitle}
          isRegeneratingTitle={isAsyncOperationOngoing}
          sharedUrl={sharedUrl}
          workingDirectory={workingDirectory}
          sessionFolderPath={session?.sessionFolderPath}
          prWatch={prWatch.state}
          prWatchNav={prWatch.nav}
          prWatchActiveOrigin={prWatch.activeOrigin}
          onRefreshPrWatch={prWatch.refresh}
          onUnbindPr={prWatch.unbind}
          onSetPrAutoMerge={prWatch.setAutoMerge}
          prWatchAutoFix={prWatch.autoFix}
          onSetPrAutoFix={prWatch.setAutoFix}
          onPrCardOpenChange={prWatch.onCardOpenChange}
          besideTranscript={previewOpen || sessionDetailsShown ? 'pane' : undefined}
          sessionDetailsShown={sessionDetailsShown}
          onToggleSessionDetails={toggleSessionDetails}
          onShowBrowser={showBrowserOnPhone}
          onShowTerminal={showTerminalOnPhone}
        />
      )}
      <TaskUpdateStatusBar />
      {/* Editor commands typed in this session's composer (MSH-09) */}
      <EditorCommandHost
        sessionId={sessionId}
        workspaceId={activeWorkspaceId ?? null}
        workingDirectory={workingDirectory}
        onSendMessage={sendEditorCommandMessage}
      />
      {/* Too narrow for the transcript and the browser or Source Control side by side (a thread's
          pane, or the editor open beside the chat): the browser goes above the transcript and Source
          Control below it, instead of squeezing the transcript to nothing. Source Control beside another
          pane: the panes give way (300px and 360px at least) and the chat keeps 320px. */}
      <div ref={setRowEl} className={cn("relative flex-1 flex min-h-0", stacksWhenNarrow && "@max-[719px]/chatpage:flex-col", sourceControlOpen && "@min-[980px]/chatpage:[&>*]:shrink")}>
      {/* The chat keeps 200px, room for its whole box (which takes at most 2/3 of the chat), so the
          terminal under it gives way first; with the browser above, the browser gives way to the chat
          and the terminal's least (120px). The session details panel, when drawn on top of the
          conversation, goes in ChatDisplay's transcript (`transcriptOverlay`), above the chat box. */}
      <div ref={chatColumnRef} className={cn(
        "relative flex-1 flex flex-col min-h-0 min-w-0 [&>[data-focus-zone=chat]]:min-h-[200px]",
        ((browserDockOpen && browserDockExpanded) || fillsPhone) && "hidden",
        sourceControlOpen && "@min-[980px]/chatpage:min-w-[320px]",
        stacksWhenNarrow && (terminalDockOpen ? "@max-[719px]/chatpage:min-h-[320px]" : "@max-[719px]/chatpage:min-h-[200px]"),
      )}>
        <FloatingInsetsProvider insets={browserDockOpen ? browserPageInsets : null}>
        {topBesideBrowser && transcriptTop}
        <ChatDisplay
          ref={chatDisplayRef}
          session={session}
          onSendMessage={(message, attachments, skillSlugs) => {
            if (session) {
              onSendMessage(session.id, message, attachments, skillSlugs)
            }
          }}
          onOpenFile={handleOpenFile}
          onOpenUrl={handleOpenUrl}
          currentModel={effectiveModel}
          onModelChange={handleModelChange}
          onConnectionChange={handleConnectionChange}
          pendingPermission={pendingPermission}
          onRespondToPermission={onRespondToPermission}
          pendingCredential={pendingCredential}
          onRespondToCredential={onRespondToCredential}
          thinkingLevel={sessionOpts.thinkingLevel}
          onThinkingLevelChange={(level) => setOption('thinkingLevel', level)}
          codingMode={sessionOpts.codingMode}
          onCodingModeChange={(enabled) => setOption('codingMode', enabled)}
          permissionMode={sessionOpts.permissionMode}
          previousPermissionMode={sessionOpts.previousPermissionMode}
          onPermissionModeChange={setPermissionMode}
          enabledModes={enabledModes}
          inputValue={inputValue}
          onInputChange={handleInputChange}
          attachmentsValue={attachmentsValue}
          onAttachmentsChange={handleAttachmentsChange}
          sources={enabledSources}
          skills={skills}
          chatStarters={chatStarters}
          labels={labels}
          onLabelsChange={(newLabels) => onSessionLabelsChange?.(sessionId, newLabels)}
          workspaceId={activeWorkspaceId || undefined}
          onSourcesChange={mayUseSources ? (slugs) => onSessionSourcesChange?.(sessionId, slugs) : undefined}
          workingDirectory={workingDirectory}
          onWorkingDirectoryChange={handleWorkingDirectoryChange}
          sessionFolderPath={session?.sessionFolderPath}
          messagesLoading={messageLoadState.messagesLoading || (messagesRetrying && !messageLoadState.messagesReady)}
          messagesLoadError={messageLoadState.error}
          messagesRetrying={messagesRetrying}
          onRetryMessagesLoad={handleRetryMessagesLoad}
          searchQuery={sessionListSearchQuery}
          isSearchModeActive={isSearchModeActive}
          onMatchInfoChange={onChatMatchInfoChange}
          connectionUnavailable={connectionUnavailable}
          compactMode={!!isCompactMode}
          enableCompactModelPicker={!!isCompactMode}
          // The session details panel on top of the conversation, at the chat window's right edge (a
          // side pane is open, which it stays clear of, or the chat window is narrow). It covers the
          // transcript only: the chat box under it and the terminal stay in reach (DSK-06).
          transcriptOverlay={sessionDetailsAt === 'overlay'
            ? <SessionDetailsPanel sessionId={sessionId} placement="overlay" onClose={closeSessionDetails} onlyWithContent={hideHeader} />
            : undefined}
        />
        {/* The session's terminal, under the transcript (title bar terminal button / Ctrl+`) */}
        {terminalDockOpen && (
          <React.Suspense fallback={null}>
            <TerminalDock sessionId={sessionId} onClose={closeTerminalDock} />
          </React.Suspense>
        )}
        </FloatingInsetsProvider>
      </div>
      {phoneTerminalOpen && (
        <section
          aria-label={t('terminal.title')}
          data-testid="phone-terminal"
          className="absolute inset-0 z-20 flex flex-col bg-paper"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return
            event.preventDefault()
            closePhoneTerminal()
          }}
        >
          <React.Suspense fallback={null}>
            <TerminalDock sessionId={sessionId} onClose={closePhoneTerminal} phone className="flex-1" />
          </React.Suspense>
        </section>
      )}
      {/* The session details panel as a column at the chat window's right edge (no side pane open) */}
      {sessionDetailsAt === 'side' && (
        <SessionDetailsPanel sessionId={sessionId} placement="side" onClose={closeSessionDetails} onlyWithContent={hideHeader} />
      )}
      {/* The artifact opened from a card or made by this turn (ART-22): beside the transcript, a
          sheet over it on a narrow page */}
      {artifactPanelState && (
        <ArtifactSidePanel
          ref={artifactPanel.panelRef}
          state={artifactPanelState}
          onClose={artifactPanel.close}
          onShown={onArtifactShown}
          onEscape={focusComposer}
          sessionId={sessionId}
        />
      )}
      {/* The words of a document that a statement of an answer names, marked in the document */}
      {shownAnswerSource && (
        <AnswerSourcePanel key={shownAnswerSource.path} source={shownAnswerSource} onClose={closeAnswerSource} onOpenDocument={path => onOpenFile(path)} />
      )}
      {toCloudOpen && activeWorkspaceId && (
        <ChatToCloudPane key={sessionId} sessionId={sessionId} workspaceId={activeWorkspaceId} isProcessing={turnProcessing} onClose={closeToCloud} />
      )}
      {shareOpen && <ShareChatPane key={sessionId} sessionId={sessionId} isWorking={turnProcessing} onClose={closeShare} />}
      {lookBackOpen && activeWorkspaceId && <LookBackPane key={sessionId} workspaceId={activeWorkspaceId} sessionId={sessionId} isWorking={turnProcessing} onClose={closeLookBack} />}
      {/* `/btw` side questions (MSH-09), beside the transcript */}
      {btwPaneOpen && <BtwPane sessionId={sessionId} />}
      {/* The session's browser, docked beside the transcript (title bar globe); in a project thread's
          pane (`transcriptTop`) it follows its place as the project's panel moves */}
      {browserDockOpen && (
        <LiveDock sessionId={sessionId} onClose={closeBrowserDock} followPlace={!!transcriptTop} onPageArea={handleBrowserPageArea} />
      )}
      {shownImage && (
        <section aria-label={t('chatView.imageSidePanel')} data-image-preview-dock className="flex h-full w-1/2 min-w-[360px] shrink-0 flex-col border-l border-subtle bg-background @max-[719px]/chatpage:order-first @max-[719px]/chatpage:h-3/5 in-data-compact:h-full! @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-b">
          <ImagePreviewOverlay key={shownImage.filePath} isOpen embedded filePath={shownImage.filePath} title={shownImage.title} loadDataUrl={loadPreviewImage} onClose={closeImagePreview} />
        </section>
      )}
      {specPreviewPath && (isSpecPreviewPath(specPreviewPath)
        ? <SpecPreviewPanel key={`${sessionId}:${specPreviewPath}`} sessionId={sessionId} filePath={specPreviewPath} onClose={closeSpecPreview} onOpenFile={handleOpenFile} onOpenUrl={onOpenUrl} />
        : <MarkdownReviewOverlay key={`${sessionId}:${specPreviewPath}`} dock sessionId={sessionId} filePath={specPreviewPath} onClose={closeSpecPreview} onOpenFile={handleOpenFile} onOpenUrl={onOpenUrl} onSendToAgent={async () => {}} sendTarget="current" />)}
      {planPreviewMessageId && (
        <section aria-label={`${t('turnCard.plan')} ${t('overlay.preview')}`} data-plan-preview-dock className="flex h-full w-1/2 min-w-[360px] shrink-0 flex-col border-l border-subtle bg-background @max-[719px]/chatpage:order-first @max-[719px]/chatpage:h-3/5 in-data-compact:h-full! @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-b">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-subtle px-3">
            <span className="text-label font-medium">{t('turnCard.plan')} · {t('overlay.preview')}</span>
            <button type="button" aria-label={t('common.close')} onClick={closePlanPreview} className="rounded p-1.5 text-secondary hover:bg-fill-hover">
              <X aria-hidden className="size-4" />
            </button>
          </div>
          <div ref={setPlanPreviewContainer} className="flex min-h-0 flex-1 flex-col" />
        </section>
      )}
      {/* The session's Source Control pane (title bar branch button, ⌘⇧G / Ctrl+Shift+G) */}
      {sourceControlOpen && (
        <SourceControlPanel
          sessionId={sessionId}
          // A session without a chosen folder works in its own data folder: nothing to show there
          workingDirectory={workingDirectory && workingDirectory !== session?.sessionFolderPath ? workingDirectory : undefined}
          // Multi-root (E2-10): the session's other folders can be picked in the pane
          folders={sourceControlFolders}
          onClose={closeSourceControl}
          onOpenFile={handleOpenFile}
        />
      )}
      </div>
    </div>
    </WorkedOutPlace>
    </AnswerHandoffsProvider>
    </SaveAsArtifactProvider>
    </ArtifactPanelContext.Provider>
    </OpenSpecPreviewContext.Provider>
    </MarkdownLinkScope>
    </PlanPreviewDockContext.Provider>
  )
})

export default ChatPage
