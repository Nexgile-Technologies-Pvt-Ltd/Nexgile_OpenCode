import { useInputSettings } from '@/hooks/useInputSettings'
import * as React from "react"
import { useTranslation } from "react-i18next"
import { useEffect, useRef, useState, useMemo, useCallback } from "react"
import { flushSync } from "react-dom"
import { Bot, FolderDown, Info } from "lucide-react"
import { useCustomAgents } from '@/hooks/useCustomAgents'
import { toast } from "sonner"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { specTypeBySessionAtom } from "@/atoms/specs"
import type { SpecType } from "@nexgile/shared/specs/types"

import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"
import { toastWithUndo } from "@/lib/undo-toast"
import { useDelayedLoading } from "@/hooks/useDelayedLoading"
import {
  parseReadResult,
  parseBashResult,
  parseGrepResult,
  parseGlobResult,
  extractOverlayData,
  extractOverlayCards,
  ActivityCardsOverlay,
  CodePreviewOverlay,
  MultiDiffPreviewOverlay,
  TerminalPreviewOverlay,
  GenericOverlay,
  JSONPreviewOverlay,
  DocumentFormattedMarkdownOverlay,
  HTMLPreviewOverlay,
  detectLanguage,
  type ActivityItem,
  type FileChange,
  type DiffViewerSettings,
  type FileOpenHandler,
  RunCommandProvider,
  ChatReplyContext,
  type ChatReply,
  currentActivity,
  waitsAtComputer,
  describeActivityNow,
  turnFileChanges,
  isSessionUiPreview,
} from "@nexgile/ui"
import type { HtmlPreviewFile } from "@nexgile/ui"
import { keepReadUntilAnswered } from "@/lib/kept-read"
import { preferencesObject } from "@/lib/preferences-form"
import { useRoleAllows } from "@/host"
import { DeliverablePreviewOverlay } from "@/components/deliverables/DeliverablePreviewOverlay"
import { useFocusZone } from "@/hooks/keyboard"
import { useTheme } from "@/hooks/useTheme"
import type { Session, Message, FileAttachment, StoredAttachment, PermissionRequest, CredentialRequest, CredentialResponse, LoadedSource, LoadedSkill } from "../../../shared/types"
import { planExecutionMode, type PermissionMode } from "@nexgile/shared/agent/modes"
import { cleanPlanReview, planNewSessionMessage } from "@nexgile/shared/modes/plan-review"
import type { ThinkingLevel } from "@nexgile/shared/agent/thinking-levels"
import {
  TurnCard,
  groupMessagesByTurn,
  turnArtifactCards,
  formatTurnAsMarkdown,
  formatActivityAsMarkdown,
  getAssistantTurnUiKey,
  asRecord,
  getAnnotationNoteText,
  isAnnotationFollowUpSent,
  extractAnnotationSelectedText,
  normalizeFollowUpText,
  type Turn,
  type AssistantTurn,
  type UserTurn,
  type SystemTurn,
  type AuthRequestTurn,
} from "@nexgile/ui"
import { MemoizedAuthRequestCard } from "@/components/chat/AuthRequestCard"
import { ArtifactCards } from "@/components/artifacts/ArtifactCard"
import { ReadingAlong } from "@/components/chat-share/ShareChatPane"
import { savedArtifactCards, withSavedCards } from "@/components/artifacts/save-as-artifact-model"
import { artifactsAtom } from "@/atoms/artifacts"
import { handOffReply, replyDraftsAtom, withReplyDraft } from "@/atoms/reply-drafts"
import { dispatchFocusInputEvent } from "./input/focus-input-events"
import { isTypingAhead } from './input/typed-ahead'
import { chatScrollTargetAtom } from "@/atoms/artifact-panel"
import { sentMessageIndex } from "@/components/artifacts/artifact-navigation-model"
import { placeOfStep } from "@/components/look-back/step-place"
import { ChatInputZone, type StructuredInputState, type StructuredResponse, type PermissionResponse, type AdminApprovalResponse } from "./input"
import { pendingElicitationsAtom, removePendingElicitationAtom } from "@/atoms/mcp-elicitation"
import { pendingUserQuestionsAtom, removePendingUserQuestionAtom } from "@/atoms/user-questions"
import type { RichTextInputHandle } from "@/components/ui/rich-text-input"
import { useBackgroundTasks } from "@/hooks/useBackgroundTasks"
import { OPEN_TASK_OUTPUT_EVENT } from "@/atoms/session-details"
import type { BackgroundTask } from "@/atoms/sessions"
import { RPC_CHANNELS, type BackgroundTaskOutput } from "@nexgile/shared/protocol"
import { agentDocument } from "./BackgroundTaskChip"
import { sendRequestAnswer, type AnswerSent } from "@/lib/request-answer"
import { runCommandMessage } from "@/lib/run-command-message"
import { focusFirstControl } from "@/lib/tab-focus"
import { whenPageIsSearched } from "@nexgile/ui/page-search"
import { slideThere } from "@nexgile/ui/reduced-motion"
import { useTurnCardExpansion } from "@/hooks/useTurnCardExpansion"
import { useAppShellContext } from "@/context/AppShellContext"
import { navigateFromHere, routes } from "@/lib/navigate"
import { CHAT_LAYOUT } from "@/config/layout"
import { collectFileChangesFromActivities, collectReviewToolCallIds, getFirstFileChangeIdForActivity } from "@/lib/file-changes"
import { formatHunkQuestion, useTurnReview } from "@/hooks/useTurnReview"
import { isModeOfNewerApp, modeNameForSlug } from "./input/mode-text"
import { OPEN_SUPERVISED_REVIEW_EVENT, type OpenSupervisedReviewDetail } from "./input/structured/SupervisedReviewRequest"
import { MarkdownReviewOverlay } from "@/components/markdown-review/MarkdownReviewOverlay"
import { isMarkdownReviewPath } from "@/lib/markdown-review"
import { GitAccountCard } from "./chat-display/GitAccountCard"
import { HookConfirmCard } from "./chat-display/HookConfirmCard"
import { SkillProposalCard } from "./chat-display/SkillProposalCard"
import { SourceSignInCard } from "./chat-display/SourceSignInCard"
import { BudgetEndCard } from "./chat-display/BudgetEndCard"
import { withMoveCards } from "@/components/chat-to-cloud/ChatMoveCard"
import { placesOfMoves } from "@/components/chat-to-cloud/places"
import { MemoizedMessageBubble } from "./chat-display/MessageBubble"
import { useMayReact, useResponseReactions, useToggleSessionReaction } from "@/components/reactions/use-session-reactions"
import { ProcessingIndicator, statusParts } from "./chat-display/ProcessingIndicator"
import { EndFollow } from "./chat-display/end-follow"
import { findPlaces, matchAfterStep, NO_MATCH, splitPlaces, type SearchMatch } from "./chat-display/search-matches"
import { ScrollOnMount } from "./chat-display/ScrollOnMount"
import { TurnFrame } from "./chat-display/TurnFrame"
import { RevertTurnAction, useSessionCheckpoints } from "./chat-display/Checkpoints"
import { findRevertTurn } from "./chat-display/revert-turn"
import { NewChatSuggestions } from "./chat-display/NewChatSuggestions"
import { TaskBriefState } from "./chat-display/TaskBrief"
import { newChatSuggestionMentions, newChatSuggestionMessage, pickNewChatSuggestions, pickCustomSuggestions, type NewChatSuggestion } from "./chat-display/new-chat-suggestions"
import {
  CompactEmptyState,
  NewChatEmptyState,
  EarlierMessagesHint,
  NoRenderableMessages,
  TranscriptLoadError,
  TranscriptSkeleton,
  WaitingChildApprovals,
} from "./chat-display/TranscriptStates"

// ============================================================================
// CSS Custom Highlight API helper
// ============================================================================

/** At most this many places are drawn for a search. */
const MAX_HIGHLIGHT_RANGES = 5000

/** Access CSS.highlights lazily — avoids stale ref from module-init / HMR timing */
function getCSSHighlights(): Map<string, Highlight> | undefined {
  try {
    return (CSS as any).highlights as Map<string, Highlight> | undefined
  } catch {
    return undefined
  }
}

// ============================================================================
// Overlay State Types
// ============================================================================

/** State for multi-diff overlay (Edit/Write activities) */
interface MultiDiffOverlayState {
  type: 'multi-diff'
  changes: FileChange[]
  consolidated: boolean
  focusedChangeId?: string
  /** The turn's Write/Edit tool call ids, for per-hunk review (#34) */
  reviewToolCallIds: string[]
}

/** State for markdown overlay (pop-out, turn details, generic activities) */
interface MarkdownOverlayState {
  type: 'markdown'
  content: string
  title: string
  /** When true, show raw markdown source in code viewer instead of rendered preview */
  forceCodeView?: boolean
}

/** State for a background task's full output (the task chip's card → Open) */
interface TaskOutputOverlayState {
  type: 'task-output'
  title: string
  output: BackgroundTaskOutput
}

/** Markdown Review of a .md file the agent wrote (#25) */
interface MarkdownReviewOverlayState {
  type: 'markdown-review'
  filePath: string
}

/** Union of all overlay states, or null for no overlay */
type OverlayState =
  | MarkdownReviewOverlayState
  | { type: 'activity'; activity: ActivityItem }
  | MultiDiffOverlayState
  | MarkdownOverlayState
  | TaskOutputOverlayState
  | null

function isStackedActivityTool(activity: ActivityItem): boolean {
  const toolName = activity.toolName?.toLowerCase() || ''
  return toolName === 'bash' || toolName.startsWith('mcp__') || toolName.startsWith('browser_')
}

function getTurnKey(turn: Turn): string {
  if (turn.type === 'user') return `user-${turn.message.id}`
  if (turn.type === 'system') return `system-${turn.message.id}`
  if (turn.type === 'auth-request') return `auth-${turn.message.id}`
  return `turn-${turn.turnId}-${turn.timestamp}`
}

interface ChatDisplayProps {
  session: Session | null
  onSendMessage: (message: string, attachments?: FileAttachment[], skillSlugs?: string[]) => void
  onOpenFile: FileOpenHandler
  onOpenUrl: (url: string) => void
  // Model selection
  currentModel: string
  onModelChange: (model: string, connection?: string) => void
  // Connection selection (locked after first message)
  /** Callback when LLM connection changes (only works when session is empty) */
  onConnectionChange?: (connectionSlug: string, switchAccount?: boolean) => void
  /** Ref for the input, used for external focus control */
  textareaRef?: React.RefObject<RichTextInputHandle>
  /** When true, disables input (e.g., when agent needs activation) */
  disabled?: boolean
  /** Pending permission request for this session */
  pendingPermission?: PermissionRequest
  /** Callback to respond to permission request */
  onRespondToPermission?: (
    sessionId: string,
    requestId: string,
    allowed: boolean,
    alwaysAllow: boolean,
    options?: import('../../../shared/types').PermissionResponseOptions
  ) => void
  /** Pending credential request for this session */
  pendingCredential?: CredentialRequest
  /** Callback to respond to credential request */
  onRespondToCredential?: (sessionId: string, requestId: string, response: CredentialResponse) => AnswerSent
  // Thinking level (session-level setting)
  /** Current thinking level ('off', 'think', 'max') */
  thinkingLevel?: ThinkingLevel
  /** Callback when thinking level changes */
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  // Coding mode (session-level, fixed once the conversation starts)
  /** Coding mode is on: lean coding prompt and session tools */
  codingMode?: boolean
  /** Toggle coding mode (only before the first message) */
  onCodingModeChange?: (enabled: boolean) => void
  // Advanced options
  /** Current permission mode */
  permissionMode?: PermissionMode
  /** Mode before the last change (plan approval returns to Guarded from it) */
  previousPermissionMode?: PermissionMode
  onPermissionModeChange?: (mode: PermissionMode) => void
  /** Enabled permission modes for Shift+Tab cycling */
  enabledModes?: PermissionMode[]
  // Input value preservation (controlled from parent)
  /** Current input value - preserved across mode switches and conversation changes */
  inputValue?: string
  /** Callback when input value changes */
  onInputChange?: (value: string) => void
  /** Persisted attachment draft for this session (hydrated from disk in ChatPage) */
  attachmentsValue?: FileAttachment[]
  /** Callback when attachment draft changes (add, remove, clear on send) */
  onAttachmentsChange?: (attachments: FileAttachment[]) => void
  // Source selection
  /** Available sources (enabled only) */
  sources?: LoadedSource[]
  /** User-defined chat starters from workspace config; replaces auto-generated suggestions when non-empty. */
  chatStarters?: Array<{ label: string; prompt: string }>
  /** Callback when source selection changes */
  onSourcesChange?: (slugs: string[]) => void
  // Skill selection (for @mentions)
  /** Available skills for @mention autocomplete */
  skills?: LoadedSkill[]
  // Label selection (for the composer's # menu; the chips themselves live in the chat header)
  /** Available label configs (tree) for the label menu */
  labels?: import('@nexgile/shared/labels').LabelConfig[]
  /** Callback when labels change */
  onLabelsChange?: (labels: string[]) => void
  /** Workspace ID for loading skill icons */
  workspaceId?: string
  // Working directory (per session)
  /** Current working directory for this session */
  workingDirectory?: string
  /** Callback when working directory changes */
  onWorkingDirectoryChange?: (path: string) => void
  /** Session folder path (for "Reset to Session Root" option) */
  sessionFolderPath?: string
  // Lazy loading
  /** When true, messages are still loading - show spinner in messages area */
  messagesLoading?: boolean
  /** Message load failure shown instead of an infinite spinner */
  messagesLoadError?: string | null
  /** Whether a retry is currently in flight */
  messagesRetrying?: boolean
  /** Retry lazy-loading the session transcript */
  onRetryMessagesLoad?: () => void
  // Tutorial
  /** Disable send action (for tutorial guidance) */
  disableSend?: boolean
  // Search highlighting (from session list search)
  /** Search query for highlighting matches - passed from session list */
  searchQuery?: string
  /** Whether search mode is active (prevents focus stealing to chat input) */
  isSearchModeActive?: boolean
  /** Callback when match info changes - for immediate UI updates */
  onMatchInfoChange?: (info: { count: number; index: number; isHighlighting: boolean; sessionId: string | null }) => void
  // Compact mode (for EditPopover embedding and auto-compact / WebUI mobile)
  /** Enable compact mode - hides non-essential UI elements for popover embedding */
  compactMode?: boolean
  /**
   * When compactMode is true, enable the compact (drawer-based) model selector
   * next to the permission-mode pill. Defaults to false so EditPopover keeps
   * its current behavior; ChatPage opts in when in auto-compact / mobile.
   */
  enableCompactModelPicker?: boolean
  /**
   * Drawn on top of the transcript, at its right edge (ChatPage's Session details panel when it is
   * not a column): it covers the conversation and never the chat box under it
   */
  transcriptOverlay?: React.ReactNode
  /** Custom placeholder for input (used in compact mode for edit context) */
  placeholder?: string | string[]
  /** Label shown as empty state in compact mode (e.g., "Permission Settings") */
  emptyStateLabel?: string
  /** What the empty compact chat asks, in place of "What would you like to change?" */
  emptyStateQuestion?: string
  /** When true, the session's locked connection has been removed - disables send and shows unavailable state */
  connectionUnavailable?: boolean
}

import {
  formatFollowUpSection,
  normalizeFollowUpsMarkdown,
  truncateForChipTooltip,
  type PendingFollowUpAnnotation,
} from './ChatDisplay.follow-ups'

/**
 * Imperative handle exposed via forwardRef for navigation between matches
 */
export interface ChatDisplayHandle {
  goToNextMatch: () => void
  goToPrevMatch: () => void
  matchCount: number
  currentMatchIndex: number
  isHighlighting: boolean
}

/**
 * ChatDisplay - Main chat interface for a selected session
 *
 * Structure:
 * - Session Header: Avatar + workspace name
 * - Messages Area: Scrollable list of MessageBubble components
 * - Input Area: Textarea + Send button
 *
 * Shows empty state when no session is selected
 */
export const ChatDisplay = React.forwardRef<ChatDisplayHandle, ChatDisplayProps>(function ChatDisplay({
  session,
  onSendMessage,
  onOpenFile,
  onOpenUrl,
  currentModel,
  onModelChange,
  onConnectionChange,
  textareaRef: externalTextareaRef,
  disabled = false,
  pendingPermission,
  onRespondToPermission,
  pendingCredential,
  onRespondToCredential,
  // Thinking level
  thinkingLevel = 'medium',
  onThinkingLevelChange,
  codingMode = false,
  onCodingModeChange,
  // Advanced options
  permissionMode = 'ask',
  previousPermissionMode,
  onPermissionModeChange,
  enabledModes,
  // Input value preservation
  inputValue,
  onInputChange,
  attachmentsValue,
  onAttachmentsChange,
  // Sources
  sources,
  chatStarters,
  onSourcesChange,
  // Skills (for @mentions)
  skills,
  // Labels (for #labels)
  labels,
  onLabelsChange,
  workspaceId,
  // Working directory
  workingDirectory,
  onWorkingDirectoryChange,
  sessionFolderPath,
  // Lazy loading
  messagesLoading = false,
  messagesLoadError,
  messagesRetrying = false,
  onRetryMessagesLoad,
  // Tutorial
  disableSend = false,
  // Search highlighting
  searchQuery: externalSearchQuery,
  isSearchModeActive = false,
  onMatchInfoChange,
  // Compact mode (for EditPopover embedding and auto-compact / WebUI mobile)
  compactMode = false,
  enableCompactModelPicker = false,
  transcriptOverlay,
  placeholder,
  emptyStateLabel,
  emptyStateQuestion,
  // Connection unavailable
  connectionUnavailable = false,
}, ref) {
  const { t } = useTranslation()
  // Emoji reactions: the person's on any message, the agent's on the person's
  const toggleReaction = useToggleSessionReaction(session?.id)
  const renderReactions = useResponseReactions(session?.id)
  // What the person's own roles leave out is not offered (CTL-3): highlights and comments, and the answers to a plan
  const mayComment = useMayReact()
  // Reply, Edit, Restore and Try again all end in a message: whoever may not send one is not offered them
  const mayWrite = useRoleAllows('sessions:sendMessage')
  const mayAnswerPlan = useRoleAllows('sessions:command', [session?.id, { type: 'planExitChoice', choice: 'refine' }])
  const mayProceedWithPlan = useRoleAllows('sessions:command', [session?.id, { type: 'planExitChoice', choice: 'implement' }])

  // Panel focus state (for multi-panel auto-scroll behavior)
  const appShellContext = useAppShellContext()
  const isFocusedPanel = appShellContext?.isFocusedPanel ?? true

  // Input is only disabled when explicitly disabled (e.g., agent needs activation)
  // User can type during streaming - submitting will stop the stream and send
  const isInputDisabled = disabled
  const messagesEndRef = React.useRef<HTMLDivElement>(null)
  const scrollViewportRef = React.useRef<HTMLDivElement>(null)
  const prevSessionIdRef = React.useRef<string | null>(null)
  // Reverse pagination: show last N turns initially, load more on scroll up
  const TURNS_PER_PAGE = 20
  const TURNS_PER_SEARCH_STEP = 60
  const [visibleTurnCount, setVisibleTurnCount] = React.useState(TURNS_PER_PAGE)
  // Sticky-bottom: while it follows, auto-scroll on content changes. Toggled by the person's scrolling.
  const endFollow = React.useRef(new EndFollow()).current
  const smoothScrollToEnd = React.useCallback(() => {
    if (scrollViewportRef.current) endFollow.placed(scrollViewportRef.current)
    messagesEndRef.current?.scrollIntoView({ behavior: slideThere() })
  }, [endFollow])
  const jumpToEnd = React.useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'instant' })
    if (scrollViewportRef.current) endFollow.placed(scrollViewportRef.current)
  }, [endFollow])
  // Mirror isFocusedPanel into a ref so the ResizeObserver closure reads the latest value
  const isFocusedPanelRef = React.useRef(isFocusedPanel)
  isFocusedPanelRef.current = isFocusedPanel
  // Skip smooth scroll briefly after session switch (instant scroll already happened)
  const skipSmoothScrollUntilRef = React.useRef(0)
  // Track message commit boundaries so we can auto-scroll when a new user message
  // actually lands in state (important when attachments delay optimistic insertion).
  const prevLastMessageIdRef = React.useRef<string | null>(null)
  const prevMessageCountRef = React.useRef(0)
  const prevSessionIdForCommitScrollRef = React.useRef<string | null>(null)
  const internalTextareaRef = React.useRef<RichTextInputHandle>(null)
  const textareaRef = externalTextareaRef || internalTextareaRef
  const { sendMessageKey } = useInputSettings()
  const [openAnnotationRequest, setOpenAnnotationRequest] = React.useState<{
    messageId: string
    annotationId: string
    mode: 'view' | 'edit'
    anchorX?: number
    anchorY?: number
    nonce: number
  } | null>(null)
  const followUpOpenNonceRef = React.useRef(0)

  // Get isDark from useTheme hook for overlay theme
  // This accounts for scenic themes (like Haze) that force dark mode
  const { isDark } = useTheme()

  // Register as focus zone - when zone gains focus, focus the textarea
  // Guard with isFocusedPanelRef so only the focused panel responds in multi-panel layouts
  const { zoneRef, isFocused } = useFocusZone({
    zoneId: 'chat',
    enabled: isFocusedPanel,
    focusFirst: () => {
      if (!isFocusedPanelRef.current) return
      textareaRef.current?.focus()
      // A chat that a person only reads has no message box: its first control instead, or Tab led nowhere
      if (!zoneRef.current?.contains(document.activeElement)) focusFirstControl(zoneRef.current)
    },
  })

  // Background tasks management
  const { tasks: backgroundTasks, stopTask, dismissTask } = useBackgroundTasks({
    sessionId: session?.id ?? ''
  })

  // TurnCard expansion state — persisted to localStorage across session switches
  const {
    expandedTurns,
    toggleTurn,
    expandedActivityGroups,
    setExpandedActivityGroups,
  } = useTurnCardExpansion(session?.id)


  // ============================================================================
  // Search Highlighting (from session list search)
  // ============================================================================
  // Current match index for navigation (internal state, exposed via ref)
  const [currentMatchIndex, setCurrentMatchIndex] = useState(NO_MATCH)
  const turnRefs = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const registerTurnRef = useCallback((turnKey: string, el: HTMLDivElement | null) => {
    if (el) turnRefs.current.set(turnKey, el)
    else turnRefs.current.delete(turnKey)
  }, [])
  // Inject ::highlight() styles at runtime to avoid LightningCSS build warnings
  // (the optimizer doesn't recognize ::highlight as a valid pseudo-element yet)
  React.useEffect(() => {
    const id = 'search-highlight-styles'
    if (document.getElementById(id)) return
    const style = document.createElement('style')
    style.id = id
    style.textContent = `
      ::highlight(search-passive) { background-color: rgb(253 224 71 / 0.3); color: inherit; }
      ::highlight(search-active) { background-color: rgb(253 224 71); color: rgb(0 0 0 / 0.9); }
    `
    document.head.appendChild(style)
  }, [])
  // Flag to control when scrolling to matches should happen
  // Only scroll when: session changes with search active, or user clicks navigation
  const shouldScrollToMatchRef = React.useRef(false)
  const prevSessionIdForScrollRef = React.useRef<string | null>(null)

  // Use the external search query from props
  const searchQuery = externalSearchQuery || ''
  // Require 2+ characters to activate in-chat search (aligned with session list isSearchMode)
  const isSearchActive = searchQuery.trim().length >= 2

  // Focus textarea when zone gains focus via keyboard (Tab, Cmd+3, ArrowRight)
  // Requires isFocused to be true - respects zone architecture
  // Does NOT auto-focus just because session changed (that would steal focus from SessionList)
  // Uses isSearchModeActive (prop) instead of isSearchActive (query-based) to prevent
  // focus stealing when search is open but query is empty
  // In multi-panel layouts, only the focused panel should auto-focus its textarea
  // Not while somebody writes ahead for a new chat: its box takes the focus with their words, once it shows its own text
  useEffect(() => {
    if (session && !isSearchModeActive && isFocused && isFocusedPanel && !isTypingAhead()) {
      textareaRef.current?.focus()
    }
  }, [session?.id, isFocused, isSearchModeActive, isFocusedPanel])

  // Reset match state when session or search query changes
  useEffect(() => {
    const isSessionSwitch = prevSessionIdForScrollRef.current !== null && prevSessionIdForScrollRef.current !== session?.id
    prevSessionIdForScrollRef.current = session?.id ?? null

    // If session switched with search active, trigger scroll to first match
    const goesToFirst = isSessionSwitch && isSearchActive
    if (goesToFirst) shouldScrollToMatchRef.current = true
    setCurrentMatchIndex(goesToFirst ? 0 : NO_MATCH)
  }, [session?.id, searchQuery, isSearchActive])

  // Helper to count occurrences of a substring
  const countOccurrences = useCallback((text: string, query: string): number => {
    const lowerText = text.toLowerCase()
    const lowerQuery = query.toLowerCase()
    let count = 0
    let pos = 0
    while ((pos = lowerText.indexOf(lowerQuery, pos)) !== -1) {
      count++
      pos += lowerQuery.length
    }
    return count
  }, [])

  // Find ALL individual match occurrences (not just turns)
  const matchingOccurrences = useMemo(() => {
    if (!searchQuery.trim() || !session?.messages) return []
    const startTime = performance.now()
    const query = searchQuery.toLowerCase()
    const turns = groupMessagesByTurn(session.messages, { isSessionProcessing: session.isProcessing })
    const matches: SearchMatch[] = []

    for (let turnIndex = 0; turnIndex < turns.length; turnIndex++) {
      const turn = turns[turnIndex]
      let textContent = ''
      let turnId = ''

      // Use getTurnKey() for consistent IDs between text scan and DOM refs
      turnId = getTurnKey(turn)

      if (turn.type === 'user') {
        const content = turn.message.content as unknown
        if (typeof content === 'string') {
          textContent = content
        } else if (Array.isArray(content)) {
          textContent = content
            .filter((block: { type?: string }) => block.type === 'text')
            .map((block: { text?: string }) => block.text || '')
            .join('\n')
        }
      } else if (turn.type === 'assistant') {
        if (turn.response?.text) {
          textContent = turn.response.text
        }
      } else if (turn.type === 'system') {
        textContent = turn.message.content
      }

      // Count occurrences in this turn's text content
      const occurrenceCount = countOccurrences(textContent, query)
      for (let i = 0; i < occurrenceCount; i++) {
        matches.push({
          turnId,
          turnIndex,
          matchIndexInTurn: i,
        })
      }
    }
    return matches
  }, [searchQuery, session?.messages, session?.isProcessing, countOccurrences])

  // Auto-expand pagination when search is active to show all matching turns
  // This ensures match count is stable and all matches are highlightable from the start
  useEffect(() => {
    if (!isSearchActive || matchingOccurrences.length === 0) return

    // Find the earliest matching turn index (reduce to avoid RangeError on large arrays)
    const earliestMatchTurnIndex = matchingOccurrences.reduce(
      (min, m) => m.turnIndex < min ? m.turnIndex : min,
      matchingOccurrences[0]!.turnIndex
    )
    const totalTurns = groupMessagesByTurn(session?.messages || [], { isSessionProcessing: session?.isProcessing }).length

    // Calculate how many turns we need to show to include all matches
    // totalTurns - visibleTurnCount = startIndex, so we need visibleTurnCount = totalTurns - earliestMatchTurnIndex + buffer
    const requiredVisibleCount = totalTurns - earliestMatchTurnIndex + 5 // +5 buffer for context

    if (requiredVisibleCount > visibleTurnCount) {
      setVisibleTurnCount(requiredVisibleCount)
    }
  }, [isSearchActive, matchingOccurrences, session?.messages, session?.isProcessing, visibleTurnCount])

  // Extract unique turn IDs that have matches (for highlighting)
  const matchingTurnIds = useMemo(() => {
    const uniqueTurnIds = new Set(matchingOccurrences.map(m => m.turnId))
    return Array.from(uniqueTurnIds)
  }, [matchingOccurrences])

  // With CSS Custom Highlight API, navigation is driven by logical matches — no DOM verification needed.
  const validMatches = matchingOccurrences

  // Auto-scroll to match ONLY when there's exactly one match
  // Multiple matches: user navigates with chevrons to avoid jarring scroll
  useEffect(() => {
    if (validMatches.length === 1 && isSearchActive) {
      shouldScrollToMatchRef.current = true
      setCurrentMatchIndex(0)
    }
  }, [validMatches.length, isSearchActive, searchQuery])

  // Scroll to current match turn
  // Only scrolls when shouldScrollToMatchRef is true (single match auto-scroll or nav button click)
  useEffect(() => {
    if (!shouldScrollToMatchRef.current) return

    const match = validMatches[currentMatchIndex]
    if (match) {
      const { turnId, turnIndex } = match
      const totalTurns = totalTurnCountRef.current

      // Check if the match is outside the visible range
      const currentStartIndex = Math.max(0, totalTurns - visibleTurnCount)
      if (turnIndex < currentStartIndex) {
        const newVisibleCount = totalTurns - turnIndex + 5
        setVisibleTurnCount(newVisibleCount)
        return
      }

      // Scroll the words into view, not only their turn: an answer can be longer than the screen
      const turnEl = turnRefs.current.get(turnId)
      const viewport = scrollViewportRef.current
      if (turnEl && viewport) {
        const place = splitPlaces(new Map([[turnId, findPlaces(turnEl, searchQuery, MAX_HIGHLIGHT_RANGES)]]), match).active?.getBoundingClientRect()
        const rect = place?.height ? place : turnEl.getBoundingClientRect()
        const view = viewport.getBoundingClientRect()
        const buffer = 64
        if (rect.top < view.top + buffer || rect.bottom > view.bottom - buffer) {
          viewport.scrollTop += rect.top + rect.height / 2 - (view.top + view.height / 2)
          endFollow.jumped(viewport)
        }
      }
      shouldScrollToMatchRef.current = false
    }
  }, [validMatches, currentMatchIndex, session?.id, visibleTurnCount, searchQuery, endFollow])

  // ---------------------------------------------------------------------------
  // CSS Custom Highlight API — non-destructive text highlighting
  // Creates browser-native highlight ranges over matching text without
  // modifying the DOM tree. Safe with React re-renders and streaming.
  // Uses cross-node matching: concatenates text across node boundaries
  // to find matches that span multiple DOM nodes (e.g. Shiki-split tokens).
  // ---------------------------------------------------------------------------

  // Store computed ranges so the active-match effect can restyle without re-walking the DOM
  const highlightRangesRef = React.useRef<Map<string, Range[]>>(new Map())
  const currentMatchRef = React.useRef<SearchMatch | undefined>(undefined)
  currentMatchRef.current = validMatches[currentMatchIndex]
  const drawHighlights = useCallback(() => {
    const cssHighlights = getCSSHighlights()
    if (!cssHighlights || highlightRangesRef.current.size === 0) return
    try {
      const { active, passive } = splitPlaces(highlightRangesRef.current, currentMatchRef.current)
      cssHighlights.set('search-passive', new Highlight(...passive))
      if (active) cssHighlights.set('search-active', new Highlight(active))
      else cssHighlights.delete('search-active')
    } catch { /* graceful degradation */ }
  }, [])

  // Effect 1: Walk DOM and collect highlight ranges when search/session/pagination changes
  useEffect(() => {
    const cssHighlights = getCSSHighlights()
    highlightRangesRef.current = new Map()

    // Clear previous highlights
    try {
      cssHighlights?.delete('search-passive')
      cssHighlights?.delete('search-active')
    } catch { /* API unavailable — no-op */ }

    if (!searchQuery.trim() || !isSearchActive || !cssHighlights) return

    if (matchingTurnIds.length === 0) return

    const rafId = requestAnimationFrame(() => {
      let left = MAX_HIGHLIGHT_RANGES
      for (const turnId of matchingTurnIds) {
        const container = turnRefs.current.get(turnId)
        if (!container || left <= 0) continue
        const places = findPlaces(container, searchQuery, left)
        if (places.length > 0) highlightRangesRef.current.set(turnId, places)
        left -= places.length
      }
      if (highlightRangesRef.current.size === 0) {
        console.warn('[search-highlight] 0 ranges from', matchingTurnIds.length, 'matching turns — possible turn ID mismatch')
      }
      drawHighlights()
    })

    return () => cancelAnimationFrame(rafId)
  }, [searchQuery, isSearchActive, matchingTurnIds, session?.id, visibleTurnCount, drawHighlights])

  // Effect 2: Update active/passive highlight split when navigation index changes
  // Lightweight — just reshuffles existing Range objects between two Highlight instances
  useEffect(drawHighlights, [currentMatchIndex, drawHighlights])

  // Next and previous match, without going round
  const goToMatch = useCallback((step: 1 | -1) => {
    const next = matchAfterStep(currentMatchIndex, validMatches.length, step)
    if (next === currentMatchIndex) return
    shouldScrollToMatchRef.current = true
    setCurrentMatchIndex(next)
  }, [currentMatchIndex, validMatches.length])
  const goToNextMatch = useCallback(() => goToMatch(1), [goToMatch])
  const goToPrevMatch = useCallback(() => goToMatch(-1), [goToMatch])

  // With CSS Highlight API, highlighting is instant — no settling phase
  const isHighlighting = false

  // Expose navigation via imperative handle (for session list navigation controls)
  React.useImperativeHandle(ref, () => ({
    goToNextMatch,
    goToPrevMatch,
    matchCount: validMatches.length,
    currentMatchIndex,
    isHighlighting,
  }), [goToNextMatch, goToPrevMatch, validMatches.length, currentMatchIndex])

  // Notify parent when match info (count, index, highlighting state) changes
  useEffect(() => {
    onMatchInfoChange?.({
      count: validMatches.length,
      index: currentMatchIndex,
      isHighlighting,
      sessionId: session?.id ?? null,
    })
  }, [validMatches.length, currentMatchIndex, isHighlighting, session?.id, onMatchInfoChange])

  // ============================================================================
  // Overlay State Management
  // ============================================================================

  // Overlay state - controls which overlay is shown (if any)
  const [overlayState, setOverlayState] = useState<OverlayState>(null)

  // Diff viewer settings - loaded from user preferences on mount, persisted on change
  // These settings are stored in ~/.nexgile-opencode/preferences.json (not localStorage)
  const [diffViewerSettings, setDiffViewerSettings] = useState<Partial<DiffViewerSettings>>({})

  // Load diff viewer settings from preferences on mount
  useEffect(() => {
    const kept = keepReadUntilAnswered({
      read: async (isCurrent) => {
        const { content } = await window.electronAPI.readPreferences()
        const { diffViewer } = preferencesObject(content)
        if (isCurrent() && diffViewer) setDiffViewerSettings(diffViewer as Partial<DiffViewerSettings>)
      },
      onNothing: (error, willRetry) => { if (!willRetry) console.warn('[ChatDisplay] The diff layout was not read:', error) },
      onReconnected: window.electronAPI.onReconnected?.bind(window.electronAPI),
    })
    void kept.refresh()
    return kept.stop
  }, [])

  // Persist diff viewer settings to preferences when changed
  const maySavePreferences = useRoleAllows(RPC_CHANNELS.preferences.WRITE)
  const handleDiffViewerSettingsChange = useCallback((settings: DiffViewerSettings) => {
    setDiffViewerSettings(settings)
    // In a shared workspace the kept layout is its owner's; for everybody else it holds until the page closes
    if (!maySavePreferences) return
    // Read again: only the layout changes, and a file that does not parse is not written over
    window.electronAPI.readPreferences()
      .then(({ content }) => window.electronAPI.writePreferences(
        JSON.stringify({ ...preferencesObject(content), diffViewer: settings, updatedAt: Date.now() }, null, 2)))
      .catch(error => console.warn('[ChatDisplay] The diff layout was not kept:', error))
  }, [maySavePreferences])

  // Close overlay handler
  const handleCloseOverlay = useCallback(() => {
    setOverlayState(null)
  }, [])

  // Review of the open multi-diff's turn: Accept / Reject per hunk, per file, or all (#34).
  // "Ask" on a hunk sends the question with the change to the agent in this chat.
  const handleAskAboutHunk = useCallback((request: Parameters<typeof formatHunkQuestion>[0]) => {
    onSendMessage(formatHunkQuestion(request))
    setOverlayState(null)
  }, [onSendMessage])
  const turnReview = useTurnReview({
    sessionId: session?.id,
    toolCallIds: overlayState?.type === 'multi-diff' ? overlayState.reviewToolCallIds : null,
    onAskAboutHunk: handleAskAboutHunk,
  })

  // Supervised mode (#35): "Review changes" on the pause card opens the review of the run's edits.
  const supervisedSessionRef = useRef(session)
  supervisedSessionRef.current = session
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<OpenSupervisedReviewDetail>).detail
      const current = supervisedSessionRef.current
      if (!current || !detail || detail.sessionId !== current.id || detail.toolCallIds.length === 0) return
      const ids = new Set(detail.toolCallIds)
      const activities = groupMessagesByTurn(current.messages, { isSessionProcessing: current.isProcessing })
        .flatMap(turn => (turn.type === 'assistant' ? turn.activities : []))
        .filter(activity => ids.has(activity.toolUseId || activity.id))
      setOverlayState({
        type: 'multi-diff',
        changes: collectFileChangesFromActivities(activities),
        consolidated: true,
        reviewToolCallIds: detail.toolCallIds,
      })
    }
    window.addEventListener(OPEN_SUPERVISED_REVIEW_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_SUPERVISED_REVIEW_EVENT, onOpen)
  }, [])

  // Extract overlay cards for activity-based overlays (Input/Output, future extensible)
  const overlayCards = useMemo(() => {
    if (!overlayState || overlayState.type !== 'activity') return []
    return extractOverlayCards(overlayState.activity)
  }, [overlayState])

  // Parsed output data for legacy output-only activity overlays
  const activityOutputOverlayData = useMemo(() => {
    if (!overlayState || overlayState.type !== 'activity') return null
    return extractOverlayData(overlayState.activity)
  }, [overlayState])

  // Stacked input/output cards are only enabled for Bash and MCP tools
  const useStackedActivityOverlay = useMemo(() => {
    if (!overlayState || overlayState.type !== 'activity') return false
    return isStackedActivityTool(overlayState.activity)
  }, [overlayState])

  // "Run in background" on a shell/console code block or a pasted snippet: ask the agent to start it
  // as a background command (permissions apply; the task chip shows it)
  const handleRunCommand = useCallback((command: string) => {
    onSendMessage(runCommandMessage(command))
  }, [onSendMessage])

  // New-chat starter prompts (design spec §7.8): use custom starters from workspace config when
  // defined (capped at 3), otherwise fall back to source-based auto-generation.
  const newChatSuggestions = useMemo(
    () => chatStarters && chatStarters.length > 0
      ? pickCustomSuggestions(chatStarters)
      : pickNewChatSuggestions(sources ?? []),
    [chatStarters, sources]
  )

  // Coding mode is fixed once the conversation starts: continue in a new session with it switched.
  // The server carries the folder, model, sources and a summary of this conversation over.
  const handleContinueWithCodingMode = useCallback(async (enabled: boolean) => {
    if (!session) return
    const toastId = toast.loading(t('chat.codingMode.continuing'))
    const goFromHere = navigateFromHere()
    try {
      const result = await window.electronAPI.sessionCommand(session.id, { type: 'continueInNewSession', codingMode: enabled })
      toast.dismiss(toastId)
      goFromHere(routes.view.allSessions(result.sessionId))
    } catch (error) {
      toast.error(t('chat.codingMode.continueFailed'), {
        id: toastId,
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [session, t])

  // Mode picker (MSH-01): switch the session's mode (tool calls follow it at once, the role prompt
  // from the next message)
  const handleModeChange = useCallback(async (modeSlug: string) => {
    if (!session) return
    try {
      const outcome = await window.electronAPI.sessionCommand(session.id, { type: 'setMode', modeSlug })
      // Profile per mode (MSH-04): a started conversation cannot move to another provider
      if (outcome?.kind === 'incompatible') {
        toast.info(t('modes.profile.keptOtherProvider', {
          mode: modeNameForSlug(modeSlug),
          profile: outcome.connectionName ?? outcome.connection,
          current: outcome.currentName ?? outcome.current,
        }))
      }
    } catch (error) {
      toast.error(t('modes.picker.changeFailed'), {
        description: isModeOfNewerApp(modeSlug, error) ? t('modes.picker.oldVersion') : error instanceof Error ? error.message : String(error),
      })
    }
  }, [session, t])

  // UI Designer's preview files (MSH-03): the Preview button under a turn opens the file rendered,
  // with its script running in the page's own origin and no network (`allowScripts`): the script
  // fills its tables and drives its toggles; without it an invoices screen showed an empty table.
  const [uiPreview, setUiPreview] = useState<{ path: string; html: string } | null>(null)
  const handleOpenUiPreview = useCallback(async (path: string) => {
    const isAbsolute = path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
    const base = session?.workingDirectory?.replace(/[\\/]+$/, '')
    const filePath = isAbsolute || !base ? path : `${base}/${path}`
    try {
      setUiPreview({ path: filePath, html: await window.electronAPI.readFile(filePath) })
    } catch (error) {
      toast.error(t('chat.uiPreview.failed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [session?.workingDirectory, t])

  // Save to folder (ART-04, Claude's "Save to project"; NAM-05: the chat's folder is a folder): a preview in the session's own folder is copied into the person's
  // folder, agent_generated/ui-preview/<name>.html, only when they click it
  const [savingUiPreview, setSavingUiPreview] = useState(false)
  const handleSaveUiPreview = useCallback(async (path: string) => {
    if (!session) return
    setSavingUiPreview(true)
    try {
      const result = await window.electronAPI.sessionCommand(session.id, { type: 'saveUiPreviewToProject', path }) as
        | { success: true; savedPath: string }
        | { success: false; error: string; message?: string }
        | undefined
      if (result?.success) {
        toast.success(t('chat.uiPreview.saved'), { description: result.savedPath })
      } else {
        const code = result?.error ?? 'failed'
        toast.error(t('chat.uiPreview.saveFailed'), {
          description: t(`chat.uiPreview.saveFailed.${code}`, { defaultValue: t('chat.uiPreview.saveFailed.failed') }),
        })
      }
    } catch (error) {
      toast.error(t('chat.uiPreview.saveFailed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setSavingUiPreview(false)
    }
  }, [session, t])

  // Any other page a turn wrote or edited (ART-05 #238): rendered in the sandboxed frame with its
  // folder's files, as the turn left it; the overlay says when the file changed since.
  const [htmlPreview, setHtmlPreview] = useState<{ path: string; content: string | null; snapshot?: string; error?: string } | null>(null)
  const handleOpenHtmlPreview = useCallback(async (file: HtmlPreviewFile) => {
    const isAbsolute = file.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(file.path) || file.path.startsWith('\\\\')
    const base = session?.workingDirectory?.replace(/[\\/]+$/, '')
    const filePath = isAbsolute || !base ? file.path : `${base}/${file.path}`
    try {
      setHtmlPreview({ path: filePath, content: await window.electronAPI.readFile(filePath), snapshot: file.content })
    } catch (error) {
      // The file is gone: show the turn's text when the steps have it, else say why.
      if (file.content !== undefined) {
        setHtmlPreview({ path: filePath, content: null, snapshot: file.content, error: undefined })
      } else {
        toast.error(t('chat.uiPreview.failed'), {
          description: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }, [session?.workingDirectory, t])

  // Agent picker: switch the session's agent (applies from the next turn)
  const customAgentsForSession = useCustomAgents(session?.agentId ? session.workspaceId : null, session?.workingDirectory)
  const handleAgentChange = useCallback(async (agentId: string | null) => {
    if (!session) return
    try {
      await window.electronAPI.sessionCommand(session.id, { type: 'setAgent', agentId })
    } catch (error) {
      toast.error(t('agents.picker.changeFailed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [session, t])

  // Spec agent: Feature or Bug for the spec request, per session
  const [specTypes, setSpecTypes] = useAtom(specTypeBySessionAtom)
  const sessionSpecType = session ? specTypes[session.id] ?? 'feature' : 'feature'
  const handleSpecTypeChange = useCallback((type: SpecType) => {
    if (!session) return
    setSpecTypes(prev => ({ ...prev, [session.id]: type }))
  }, [session, setSpecTypes])

  // A background task's full output, from its chip card
  const handleOpenTaskOutput = useCallback((task: BackgroundTask, output: BackgroundTaskOutput) => {
    setOverlayState({ type: 'task-output', title: task.intent?.trim() || task.id, output })
  }, [])

  // A background task's output asked for from the session details panel (beside the chat)
  React.useEffect(() => {
    const sessionIdHere = session?.id
    if (!sessionIdHere) return
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; task: BackgroundTask; output: BackgroundTaskOutput }>).detail
      if (detail?.sessionId === sessionIdHere) handleOpenTaskOutput(detail.task, detail.output)
    }
    window.addEventListener(OPEN_TASK_OUTPUT_EVENT, handler)
    return () => window.removeEventListener(OPEN_TASK_OUTPUT_EVENT, handler)
  }, [session?.id, handleOpenTaskOutput])

  // Pop-out handler - opens message in overlay (read-only markdown)
  const handlePopOut = useCallback((message: Message) => {
    if (!session) return
    setOverlayState({
      type: 'markdown',
      content: message.content,
      title: t('chatView.messagePreview'),
    })
  }, [session])

  // Ref to track total turn count for scroll handler
  const totalTurnCountRef = React.useRef(0)

  // Latest message metadata (for commit-time auto-scroll)
  const messageCount = session?.messages.length ?? 0
  const lastMessage = messageCount > 0 ? session?.messages[messageCount - 1] : undefined
  const lastMessageId = lastMessage?.id
  const lastMessageRole = lastMessage?.role

  const pendingFollowUpAnnotations = useMemo<PendingFollowUpAnnotation[]>(() => {
    if (!session?.messages?.length) return []

    const pending: PendingFollowUpAnnotation[] = []

    for (const message of session.messages) {
      if (message.role !== 'assistant' && message.role !== 'plan') continue
      if (message.role === 'plan' && message.planExit) continue
      if (!message.annotations?.length) continue

      for (const annotation of message.annotations) {
        const note = getAnnotationNoteText(annotation)
        if (!note) continue
        if (isAnnotationFollowUpSent(annotation)) continue

        pending.push({
          messageId: message.id,
          annotationId: annotation.id,
          note,
          selectedText: extractAnnotationSelectedText(annotation, message.content),
          createdAt: annotation.updatedAt ?? annotation.createdAt,
          color: annotation.style?.color,
          meta: asRecord(annotation.meta) ?? undefined,
        })
      }
    }

    return pending.sort((a, b) => a.createdAt - b.createdAt)
  }, [session?.messages])

  // plan_exit (MSH-02), as the Coding Agent's plan review: Proceed switches to Code and the agent
  // implements the plan file; Review sends feedback and comments on the plan (keep planning);
  // Start a new session opens a Code session whose first message points at the plan file. The
  // plan's comments that went with the answer are marked sent.
  const handlePlanExitChoice = useCallback(async (
    messageId: string,
    choice: 'implement' | 'refine' | 'fresh',
    review?: { feedback: string; comments: Array<{ id: string; quote: string; comment: string }> },
  ) => {
    if (!session) return
    const plan = session.messages.find(m => m.id === messageId)
    const sent = { feedback: review?.feedback ?? '', comments: (review?.comments ?? []).map(({ quote, comment }) => ({ quote, comment })) }
    const goFromHere = navigateFromHere()
    try {
      await window.electronAPI.sessionCommand(session.id, { type: 'planExitChoice', messageId, choice, ...(review ? { review: sent } : {}) })
      if (review?.comments.length) {
        const sentAt = Date.now()
        const ids = new Set(review.comments.map(c => c.id))
        void Promise.all(pendingFollowUpAnnotations
          .filter(f => f.messageId === messageId && ids.has(f.annotationId))
          .map(f => {
            const meta = f.meta ?? {}
            return window.electronAPI.sessionCommand(session.id, {
              type: 'updateAnnotation',
              messageId,
              annotationId: f.annotationId,
              patch: { meta: { ...meta, followUp: { ...(asRecord(meta.followUp) ?? {}), text: f.note, lastSentAt: sentAt, lastSentText: f.note } } },
            })
          }))
          .catch(error => console.error('[ChatDisplay] Failed to mark plan comments as sent:', error))
      }
      if (choice === 'fresh') {
        const created = await appShellContext.onCreateSession(session.workspaceId, {
          modeSlug: 'code',
          llmConnection: session.llmConnection,
          model: session.model,
          // Out of Explore, as Proceed does: the new session is there to implement
          permissionMode: session.permissionMode === 'safe' ? planExecutionMode(previousPermissionMode) : session.permissionMode,
          workingDirectory: session.workingDirectory,
          enabledSourceSlugs: session.enabledSourceSlugs,
          ...(session.projectId ? { projectId: session.projectId } : {}),
        })
        goFromHere(routes.view.allSessions(created.id))
        appShellContext.onSendMessage(created.id, planNewSessionMessage(plan?.planPath ?? 'the plan file', cleanPlanReview(sent)))
      }
    } catch (error) {
      toast.error(t('plan.exit.failed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [session, appShellContext, pendingFollowUpAnnotations, previousPermissionMode, t])

  const followUpInputItems = useMemo(() => {
    return pendingFollowUpAnnotations.map((followUp, idx) => ({
      id: `${followUp.messageId}:${followUp.annotationId}`,
      messageId: followUp.messageId,
      annotationId: followUp.annotationId,
      index: idx + 1,
      noteLabel: normalizeFollowUpText(followUp.note),
      selectedText: truncateForChipTooltip(followUp.selectedText, 260),
      color: followUp.color,
    }))
  }, [pendingFollowUpAnnotations])

  // Track scroll position to toggle sticky-bottom behavior
  // - User scrolls up → unstick (stop auto-scrolling)
  // - User scrolls back to bottom → re-stick (resume auto-scrolling)
  // Also handles loading more turns when scrolling near top
  const handleScroll = React.useCallback(() => {
    const viewport = scrollViewportRef.current
    if (!viewport) return
    const { scrollTop } = viewport
    endFollow.scrolled(viewport)

    // Load more turns when scrolling near top (within 100px)
    if (scrollTop < 100) {
      setVisibleTurnCount(prev => {
        // Check if there are more turns to load
        const currentStartIndex = Math.max(0, totalTurnCountRef.current - prev)
        if (currentStartIndex <= 0) return prev // Already showing all

        // Remember scroll height before adding more items
        const prevScrollHeight = viewport.scrollHeight

        // Schedule scroll position adjustment after render
        requestAnimationFrame(() => {
          const newScrollHeight = viewport.scrollHeight
          viewport.scrollTop = newScrollHeight - prevScrollHeight + scrollTop
        })

        return prev + TURNS_PER_PAGE
      })
    }
  }, [])

  // The browser's own search (Ctrl+F) finds only the turns that are drawn. As soon as somebody opens it the rest is drawn too, in steps:
  // a chat of several hundred turns takes seconds. What the person reads stays where it is.
  React.useEffect(() => {
    let next: ReturnType<typeof setTimeout> | undefined
    let drawn = 0
    const drawMore = () => {
      const viewport = scrollViewportRef.current
      const toEnd = viewport ? viewport.scrollHeight - viewport.scrollTop : 0
      drawn += TURNS_PER_SEARCH_STEP
      setVisibleTurnCount(count => Math.max(count, drawn))
      requestAnimationFrame(() => { if (viewport) viewport.scrollTop = viewport.scrollHeight - toEnd })
      if (drawn < totalTurnCountRef.current) next = setTimeout(drawMore, 30)
    }
    const stop = whenPageIsSearched(drawMore)
    return () => {
      stop()
      clearTimeout(next)
    }
  }, [session?.id])

  // Paper has no top that one could scroll to: the whole chat is drawn before it is printed. The browser takes the page as it is when the
  // listener returns. What the person reads stays where it is.
  React.useEffect(() => {
    const drawAll = () => {
      const viewport = scrollViewportRef.current
      const toEnd = viewport ? viewport.scrollHeight - viewport.scrollTop : 0
      flushSync(() => setVisibleTurnCount(count => Math.max(count, totalTurnCountRef.current)))
      if (viewport) viewport.scrollTop = viewport.scrollHeight - toEnd
    }
    window.addEventListener('beforeprint', drawAll)
    return () => window.removeEventListener('beforeprint', drawAll)
  }, [])

  // Set up scroll event listener
  React.useEffect(() => {
    const viewport = scrollViewportRef.current
    if (!viewport) return
    viewport.addEventListener('scroll', handleScroll)
    return () => viewport.removeEventListener('scroll', handleScroll)
  }, [handleScroll])

  // Auto-scroll using ResizeObserver for streaming content
  // Initial scroll is handled by ScrollOnMount (useLayoutEffect, before paint)
  React.useEffect(() => {
    const viewport = scrollViewportRef.current
    if (!viewport) return

    const isSessionSwitch = prevSessionIdRef.current !== session?.id
    prevSessionIdRef.current = session?.id ?? null

    // On session switch: reset UI state (scroll handled by ScrollOnMount)
    if (isSessionSwitch) {
      endFollow.follows = true
      setVisibleTurnCount(TURNS_PER_PAGE)
    }

    // Debounced scroll for streaming - waits for layout to settle
    let debounceTimer: ReturnType<typeof setTimeout> | null = null

    const resizeObserver = new ResizeObserver(() => {
      // Less content than before (a list of steps folded up): the browser may have moved the chat up, not the person
      endFollow.placed(viewport)
      // Nothing to follow without turns; a task brief, read from the top, stays at its top
      if (totalTurnCountRef.current === 0) return

      // Unfocused panels: always scroll to bottom instantly (user isn't reading them)
      if (!isFocusedPanelRef.current) {
        jumpToEnd()
        return
      }

      // Focused panel: respect sticky-bottom preference
      if (!endFollow.follows) return

      // Clear pending scroll and wait for layout to settle
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        // The person scrolled up, or was taken elsewhere, since
        if (!endFollow.follows) return
        // A chat that was just opened stood at its end before a card in it had its picture: no motion, but the end again
        const justOpened = Date.now() < skipSmoothScrollUntilRef.current
        if (justOpened) jumpToEnd()
        else smoothScrollToEnd()
      }, 200)
    })

    // Observe the scroll content container (first child of viewport)
    const content = viewport.firstElementChild
    if (content) {
      resizeObserver.observe(content)
    }

    // The room for the messages changes too: the terminal opens below them, the message box grows. The browser keeps
    // `scrollTop` then, which would leave the end of the chat hidden, so a chat at its end goes on standing there.
    const viewportObserver = new ResizeObserver(() => {
      if (totalTurnCountRef.current === 0) return
      if (isFocusedPanelRef.current && !endFollow.follows) return
      viewport.scrollTop = viewport.scrollHeight
      endFollow.placed(viewport)
    })
    viewportObserver.observe(viewport)

    return () => {
      resizeObserver.disconnect()
      viewportObserver.disconnect()
      if (debounceTimer) clearTimeout(debounceTimer)
    }
  }, [session?.id])

  // Commit-time auto-scroll for new user messages.
  // This complements submit-time scrolling and covers cases where attachments delay
  // optimistic message insertion (e.g., thumbnail generation/resizing).
  React.useEffect(() => {
    const currentSessionId = session?.id ?? null

    // Reset baseline on session switch; defer to ScrollOnMount/session-switch logic.
    if (prevSessionIdForCommitScrollRef.current !== currentSessionId) {
      prevSessionIdForCommitScrollRef.current = currentSessionId
      prevLastMessageIdRef.current = lastMessageId ?? null
      prevMessageCountRef.current = messageCount
      return
    }

    const previousCount = prevMessageCountRef.current
    const previousLastId = prevLastMessageIdRef.current
    const messageActuallyChanged = !!lastMessageId && lastMessageId !== previousLastId
    const countIncreased = messageCount > previousCount

    // Update baselines before early returns to keep refs consistent.
    prevLastMessageIdRef.current = lastMessageId ?? null
    prevMessageCountRef.current = messageCount

    if (!messageActuallyChanged || !countIncreased) return
    if (lastMessageRole !== 'user') return

    // Sending a message should always re-stick to bottom.
    endFollow.follows = true

    requestAnimationFrame(() => {
      if (isFocusedPanelRef.current) smoothScrollToEnd()
      else jumpToEnd()
    })
  }, [session?.id, messageCount, lastMessageId, lastMessageRole])

  // Handle message submission from InputContainer
  // Backend handles interruption and queueing if currently processing
  const handleSubmit = (message: string, attachments?: FileAttachment[], skillSlugs?: string[]) => {
    const hasBaseMessage = message.trim().length > 0
    const followUpSection = formatFollowUpSection(pendingFollowUpAnnotations, {
      includeTopSeparator: hasBaseMessage,
    })
    const messageWithFollowUps = followUpSection.length > 0
      ? (hasBaseMessage ? `${message}\n\n${followUpSection}` : followUpSection)
      : message
    const normalizedMessage = normalizeFollowUpsMarkdown(messageWithFollowUps)

    // Force stick-to-bottom when user sends a message
    endFollow.follows = true
    onSendMessage(normalizedMessage, attachments, skillSlugs)

    // Persist sent marker on follow-up annotations so TurnCard can distinguish
    // sent vs pending follow-ups. If user edits a follow-up later, TurnCard
    // clears these markers and the annotation becomes pending again.
    if (session && pendingFollowUpAnnotations.length > 0) {
      const sentAt = Date.now()
      void Promise.all(pendingFollowUpAnnotations.map((followUp) => {
        const currentMeta = followUp.meta ?? {}
        const currentFollowUpMeta = asRecord(currentMeta.followUp) ?? {}

        return window.electronAPI.sessionCommand(session.id, {
          type: 'updateAnnotation',
          messageId: followUp.messageId,
          annotationId: followUp.annotationId,
          patch: {
            meta: {
              ...currentMeta,
              followUp: {
                ...currentFollowUpMeta,
                text: followUp.note,
                lastSentAt: sentAt,
                lastSentText: followUp.note,
              },
            },
          },
        })
      })).catch((error) => {
        console.error('[ChatDisplay] Failed to mark follow-up annotations as sent:', error)
      })
    }

    // Immediately scroll to bottom after sending - use requestAnimationFrame
    // to ensure the DOM has updated with the new message
    requestAnimationFrame(() => {
      smoothScrollToEnd()
    })
  }

  const handleSaveAndSendFollowUp = useCallback((_target: {
    messageId: string
    annotationId: string
    note: string
    selectedText: string
  }) => {
    if (!session) return

    if (isInputDisabled || disableSend || connectionUnavailable) {
      toast.error(t('toast.cannotSendRightNow'), {
        description: t('chatView.sendingIsCurrentlyDisabledForThis'),
      })
      return
    }

    // Mimic pressing Send in the input after Save completes.
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('craft:submit-input', {
        detail: { sessionId: session.id },
      }))
    }, 0)
  }, [session, isInputDisabled, disableSend, connectionUnavailable])

  // A new-chat suggestion chip sends its prompt as if typed: mentioned sources are enabled first
  // and mentioned skills invoked, like @-mentions sent from the composer.
  const canRunSuggestion = !!session && !isInputDisabled && !disableSend && !connectionUnavailable
  const handleRunSuggestion = (suggestion: NewChatSuggestion) => {
    if (!session || !canRunSuggestion) return
    const mentions = newChatSuggestionMentions(
      suggestion,
      (skills ?? []).map(s => s.slug),
      (sources ?? []).map(s => s.config.slug),
    )
    const enabled = session.enabledSourceSlugs ?? []
    const toEnable = mentions.sources.filter(slug => !enabled.includes(slug))
    if (toEnable.length > 0 && onSourcesChange) onSourcesChange([...enabled, ...toEnable])
    handleSubmit(
      newChatSuggestionMessage(suggestion, (key, options) => t(key, options)),
      undefined,
      mentions.skills.length > 0 ? mentions.skills : undefined,
    )
  }

  // Handle stop request from InputContainer
  // silent=true when redirecting (sending new message), silent=false when user clicks Stop button
  const handleStop = (silent = false) => {
    if (!session?.isProcessing) return

    // Stop leaves the box as it is: the sent prompt stays in the chat, not copied back into the
    // input. (Messages still queued behind it come back to the box: the `restore_input` effect.)
    window.electronAPI.cancelProcessing(session.id, silent).catch(error => {
      console.error('[ChatDisplay] Failed to cancel processing:', error)
    })
  }

  // Per-frame scroll compensation during input height animation
  // Only compensate when user is "stuck to bottom" - otherwise let them control their scroll position
  const handleAnimatedHeightChange = React.useCallback((delta: number) => {
    if (!endFollow.follows) return
    const viewport = scrollViewportRef.current
    if (!viewport) return
    // Adjust scroll to maintain position relative to content
    viewport.scrollTop += delta
    endFollow.placed(viewport)
  }, [])

  // An MCP server's request for input (MCP-07): shown after permissions and credentials
  const pendingElicitation = useAtomValue(pendingElicitationsAtom)[session?.id ?? '']?.[0]
  // Artifacts saved from answers (ART-31) show as cards under them
  const artifacts = useAtomValue(artifactsAtom)
  const removePendingElicitation = useSetAtom(removePendingElicitationAtom)
  // The agent's question to the user (ask_followup_question / ask_questions): shown after MCP requests for input
  const pendingUserQuestion = useAtomValue(pendingUserQuestionsAtom)[session?.id ?? '']?.[0]
  const removePendingUserQuestion = useSetAtom(removePendingUserQuestionAtom)

  // Handle structured input responses (permissions, credentials, MCP requests for input)
  const handleStructuredResponse = (response: StructuredResponse): AnswerSent => {
    const say = (key: string) => { toast.error(t(key)) }
    if (response.type === 'user_question' && pendingUserQuestion) {
      const { sessionId, requestId } = pendingUserQuestion
      const { type: _type, ...answer } = response
      return sendRequestAnswer(
        () => window.electronAPI.respondToUserQuestion(sessionId, requestId, answer),
        () => removePendingUserQuestion({ sessionId, requestId }),
        say,
      )
    }
    if (response.type === 'elicitation' && pendingElicitation) {
      const { sessionId, requestId } = pendingElicitation
      return sendRequestAnswer(
        () => window.electronAPI.respondToElicitation(sessionId, requestId, {
          action: response.action,
          ...(response.content ? { content: response.content } : {}),
        }),
        () => removePendingElicitation({ sessionId, requestId }),
        say,
      )
    }
    if ((response.type === 'permission' || response.type === 'admin_approval') && pendingPermission && onRespondToPermission) {
      if (response.type === 'permission') {
        const permResponse = response as PermissionResponse
        onRespondToPermission(
          pendingPermission.sessionId,
          pendingPermission.requestId,
          permResponse.allowed,
          permResponse.alwaysAllow,
          permResponse.alwaysDeny || permResponse.switchToMode
            ? { ...(permResponse.alwaysDeny ? { alwaysDeny: true } : {}), ...(permResponse.switchToMode ? { switchToMode: permResponse.switchToMode } : {}) }
            : undefined,
        )
        return
      }

      const adminResponse = response as AdminApprovalResponse
      onRespondToPermission(
        pendingPermission.sessionId,
        pendingPermission.requestId,
        adminResponse.approved,
        false,
        { rememberForMinutes: adminResponse.rememberForMinutes }
      )
    } else if (response.type === 'credential' && pendingCredential && onRespondToCredential) {
      const credResponse = response as CredentialResponse
      return onRespondToCredential(
        pendingCredential.sessionId,
        pendingCredential.requestId,
        credResponse
      )
    }
  }

  // Build structured input state from pending requests (permissions take priority)
  const structuredInput: StructuredInputState | undefined = React.useMemo(() => {
    if (pendingPermission) {
      if (pendingPermission.type === 'admin_approval') {
        return {
          type: 'admin_approval',
          data: {
            appName: pendingPermission.appName || pendingPermission.toolName || t('chatView.systemAction'),
            reason: pendingPermission.reason || pendingPermission.description,
            impact: pendingPermission.impact,
            command: pendingPermission.command || '',
            requiresSystemPrompt: pendingPermission.requiresSystemPrompt ?? true,
            rememberForMinutes: pendingPermission.rememberForMinutes ?? 10,
          },
        }
      }
      return { type: 'permission', data: pendingPermission }
    }
    if (pendingCredential) {
      return { type: 'credential', data: pendingCredential }
    }
    if (pendingElicitation) {
      return { type: 'elicitation', data: pendingElicitation }
    }
    if (pendingUserQuestion) {
      return { type: 'user_question', data: pendingUserQuestion }
    }
    return undefined
  }, [pendingPermission, pendingCredential, pendingElicitation, pendingUserQuestion])

  // Memoize turn grouping - avoids O(n) iteration on every render/keystroke
  const allTurns = React.useMemo(() => {
    if (!session) return []
    return groupMessagesByTurn(session.messages, { isSessionProcessing: session.isProcessing })
  }, [session?.messages, session?.isProcessing])
  // The last word about a budget: only it can still be waited for (CTL-1)
  const lastBudgetEnd = React.useMemo(() => session?.messages.findLast((message) => message.budgetEnd)?.id, [session?.messages])

  // Keep ref in sync for scroll handler
  totalTurnCountRef.current = allTurns.length

  // Reverse pagination: only render last N turns for fast initial render
  const activePlanIndex = allTurns.findIndex(turn => turn.type === 'assistant'
    && turn.activities.some(activity => activity.type === 'plan' && activity.isLatestPlan
      && activity.planExit && (!activity.planDecision || activity.planDecision === 'refine')))
  const startIndex = Math.min(Math.max(0, allTurns.length - visibleTurnCount),
    activePlanIndex >= 0 ? activePlanIndex : allTurns.length)
  const turns = allTurns.slice(startIndex)
  const hasMoreAbove = startIndex > 0
  // Where the chat went on elsewhere, or came from (CLI-5)
  const moveCards = placesOfMoves(session?.moves, session?.messages ?? [], turns, hasMoreAbove)

  // Per-prompt checkpoints (KR-107 Restore, KR-108 Revert): reloaded whenever the transcript or
  // the processing state changes, which is when a turn adds, reverts or drops one.
  const checkpointReloadKey = `${session?.messages.length ?? 0}:${session?.isProcessing ? 1 : 0}:${session?.messages.at(-1)?.id ?? ''}`
  const { checkpoints, current: checkpointsCurrent } = useSessionCheckpoints(session?.id, checkpointReloadKey)
  // The prompt of the turn that is running: its checkpoint is taken as the turn starts, but the list
  // only reloads when the transcript changes, so Edit and Restore would show only once the reply
  // ended. They show with Copy as soon as the message is in; used mid-reply, they stop it first.
  const runningPromptId = useMemo(() => {
    if (!session?.isProcessing) return undefined
    const prompt = session.messages.findLast(m => m.role === 'user' && !m.hidden && !m.sender && !m.isQueued && !m.steered)
    return prompt ? (prompt.serverId ?? prompt.id) : undefined
  }, [session?.isProcessing, session?.messages])
  const revertTurn = useMemo(() => findRevertTurn(turns, checkpoints, checkpointsCurrent), [turns, checkpoints, checkpointsCurrent])
  // One element for as long as it says the same: the turn's card is drawn again when it is another one
  const undoSessionId = session?.id
  const undoCheckpoint = revertTurn?.checkpoint
  const undoReady = revertTurn?.ready
  const undoOnCard = useMemo(
    () => undoSessionId && undoCheckpoint ? <RevertTurnAction sessionId={undoSessionId} checkpoint={undoCheckpoint} disabled={!undoReady} variant="button" /> : undefined,
    [undoSessionId, undoCheckpoint, undoReady]
  )

  const assistantTurnIndexByMessageId = useMemo(() => {
    const map = new Map<string, number>()
    allTurns.forEach((turn, index) => {
      if (turn.type !== 'assistant') return
      const messageId = turn.response?.messageId
      if (messageId) map.set(messageId, index)
    })
    return map
  }, [allTurns])

  /**
   * Brings a turn into view (showing older turns first when it is not drawn yet). With `within`,
   * the first of the turns from `index` up to `lastIndex` holding an element that matches it is
   * scrolled to that element instead (an artifact's card, ART-30).
   */
  const scrollToTurnIndex = useCallback((targetTurnIndex: number, options?: { lastIndex?: number; within?: string }) => {
    const ensureVisibleCount = allTurns.length - targetTurnIndex
    const lastIndex = Math.max(targetTurnIndex, options?.lastIndex ?? targetTurnIndex)

    const scrollToTurn = () => {
      const containerAt = (index: number) => {
        const turn = allTurns[index]
        return turn ? turnRefs.current.get(getTurnKey(turn)) ?? null : null
      }
      const turnContainer = containerAt(targetTurnIndex)
      if (!turnContainer) return false

      let target: Element = turnContainer
      if (options?.within) {
        for (let index = targetTurnIndex; index <= lastIndex; index++) {
          const found = containerAt(index)?.querySelector(options.within)
          if (found) { target = found; break }
        }
      }
      target.scrollIntoView({ behavior: slideThere(), block: 'center' })
      return true
    }

    if (ensureVisibleCount > visibleTurnCount) {
      setVisibleTurnCount(ensureVisibleCount)
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!scrollToTurn()) {
            setTimeout(() => {
              void scrollToTurn()
            }, 80)
          }
        })
      })
      return
    }

    if (!scrollToTurn()) {
      requestAnimationFrame(() => {
        void scrollToTurn()
      })
    }
  }, [allTurns, visibleTurnCount])

  const scrollToFollowUpTurn = useCallback((item: {
    messageId: string
    annotationId: string
  }) => {
    const targetTurnIndex = assistantTurnIndexByMessageId.get(item.messageId)
    if (targetTurnIndex == null) return
    scrollToTurnIndex(targetTurnIndex)
  }, [assistantTurnIndexByMessageId, scrollToTurnIndex])

  /**
   * A chat that was just opened goes on drawing (slides, previews of cards): that pushes what the person was taken to off
   * the screen, or takes the chat back to its end before a smooth scroll has left it. Brings the element back while they
   * settle, unless the person has scrolled meanwhile. `whole`: all of it is to be seen, not a part.
   */
  const keepInView = useCallback((find: () => Element | null, whole: boolean) => {
    let touched = false
    const stop = () => { touched = true }
    window.addEventListener('wheel', stop, { once: true, passive: true })
    window.addEventListener('keydown', stop, { once: true })
    const timers = [400, 900, 1600].map(delay => setTimeout(() => {
      if (touched) return
      const element = find()
      const viewport = scrollViewportRef.current
      if (!element || !viewport) return
      const rect = element.getBoundingClientRect()
      const view = viewport.getBoundingClientRect()
      const off = whole ? rect.top < view.top || rect.bottom > view.bottom : rect.bottom <= view.top || rect.top >= view.bottom
      if (off) {
        element.scrollIntoView({ block: 'center' })
        endFollow.jumped(viewport)
      }
    }, delay))
    setTimeout(() => {
      timers.forEach(clearTimeout)
      window.removeEventListener('wheel', stop)
      window.removeEventListener('keydown', stop)
    }, 2000)
  }, [endFollow])

  // Open in chat from an artifact saved from an answer (ART-31): bring that answer into view and
  // ring it for a moment
  const [scrollTarget, setScrollTarget] = useAtom(chatScrollTargetAtom)
  const [scrolledTo, setScrolledTo] = useState<string | null>(null)
  const [shownStep, setShownStep] = useState<string>()
  // ART-30: or the turn that made an artifact's version (its user message), at that version's card
  useEffect(() => {
    if (!scrollTarget || !session || scrollTarget.sessionId !== session.id) return
    // WIS-6: a step, in the run of steps that it belongs to
    if (scrollTarget.step) {
      const place = placeOfStep(allTurns, scrollTarget.step)
      if (!place) return
      const frame = () => turnRefs.current.get(getTurnKey(allTurns[place.index]!)) ?? null
      const { activity } = place
      setShownStep(activity)
      if (!activity) setScrolledTo(place.message ?? null)
      scrollToTurnIndex(place.index)
      keepInView(() => (activity && frame()?.querySelector(`[data-step-id="${CSS.escape(activity)}"]`)) || frame(), !!activity)
      setScrollTarget(null)
      return
    }
    if (scrollTarget.messageId) {
      if (!assistantTurnIndexByMessageId.has(scrollTarget.messageId)) return
      const { messageId } = scrollTarget
      scrollToFollowUpTurn({ messageId, annotationId: '' })
      const turn = allTurns[assistantTurnIndexByMessageId.get(messageId)!]
      keepInView(() => (turn ? turnRefs.current.get(getTurnKey(turn)) ?? null : null), false)
      setScrolledTo(messageId)
      setScrollTarget(null)
      return
    }
    if (!scrollTarget.turnId) return
    const userIndex = sentMessageIndex(allTurns, scrollTarget.turnId)
    if (userIndex < 0) return
    let lastIndex = userIndex
    while (lastIndex + 1 < allTurns.length && allTurns[lastIndex + 1]!.type !== 'user') lastIndex++
    const firstAnswer = allTurns.slice(userIndex + 1, lastIndex + 1).findIndex(turn => turn.type === 'assistant')
    const answerIndex = firstAnswer < 0 ? userIndex : userIndex + 1 + firstAnswer
    const card = scrollTarget.artifactId
      ? `[data-testid="artifact-card"][data-artifact-id="${CSS.escape(scrollTarget.artifactId)}"]${scrollTarget.version ? `[data-artifact-version="${scrollTarget.version}"]` : ''}`
      : undefined
    scrollToTurnIndex(answerIndex, { lastIndex, within: card })
    if (card) {
      keepInView(() => {
        for (let index = answerIndex; index <= lastIndex; index++) {
          const turn = allTurns[index]
          const found = turn ? turnRefs.current.get(getTurnKey(turn))?.querySelector(card) : null
          if (found) return found
        }
        return null
      }, true)
    }
    // Ring the turn's answer for a moment, as a search match is
    let ring: string | undefined
    for (let index = lastIndex; index > userIndex && !ring; index--) {
      const turn = allTurns[index]!
      if (turn.type === 'assistant' && turn.response?.messageId) ring = turn.response.messageId
    }
    if (ring) setScrolledTo(ring)
    setScrollTarget(null)
  }, [scrollTarget, session, allTurns, assistantTurnIndexByMessageId, scrollToFollowUpTurn, scrollToTurnIndex, keepInView, setScrollTarget])
  useEffect(() => {
    if (!scrolledTo && !shownStep) return
    const timer = setTimeout(() => {
      setScrolledTo(null)
      setShownStep(undefined)
    }, 2400)
    return () => clearTimeout(timer)
  }, [scrolledTo, shownStep])

  // Reply to a message: Reply puts it above the box (focused); a reply's quote brings the original
  // back into view and rings it, as Open in chat does
  const setReplyDrafts = useSetAtom(replyDraftsAtom)
  const replySessionId = session?.id
  const chatReply = useMemo<ChatReply | null>(() => {
    if (!replySessionId || compactMode) return null
    return {
      reply: (ref) => {
        setReplyDrafts(drafts => withReplyDraft(drafts, replySessionId, ref))
        dispatchFocusInputEvent({ sessionId: replySessionId })
      },
      openOriginal: (messageId) => {
        const index = allTurns.findIndex(turn =>
          (turn.type === 'user' && (turn.message.id === messageId || turn.message.serverId === messageId)) ||
          (turn.type === 'assistant' && turn.response?.messageId === messageId))
        if (index < 0) {
          toast.info(t('chat.reply.originalGone'))
          return
        }
        scrollToTurnIndex(index)
        setScrolledTo(messageId)
      },
    }
  }, [replySessionId, compactMode, setReplyDrafts, allTurns, scrollToTurnIndex, t])
  // A reply to a message the chat no longer has (a Restore took it away) goes with it
  const replyDraft = useAtomValue(replyDraftsAtom)[replySessionId ?? '']
  const sessionMessages = session?.messages
  useEffect(() => {
    if (!replyDraft || !replySessionId || messagesLoading || !sessionMessages?.length) return
    if (sessionMessages.some(m => m.id === replyDraft.messageId || m.serverId === replyDraft.messageId)) return
    setReplyDrafts(drafts => drafts[replySessionId] === replyDraft ? withReplyDraft(drafts, replySessionId, null) : drafts)
  }, [replyDraft, replySessionId, messagesLoading, sessionMessages, setReplyDrafts])

  const handleFollowUpChipClick = useCallback((item: {
    messageId: string
    annotationId: string
  }, anchor?: { x: number; y: number }) => {
    const targetTurnIndex = assistantTurnIndexByMessageId.get(item.messageId)
    if (targetTurnIndex != null) {
      const ensureVisibleCount = allTurns.length - targetTurnIndex
      if (ensureVisibleCount > visibleTurnCount) {
        setVisibleTurnCount(ensureVisibleCount)
      }
    }

    followUpOpenNonceRef.current += 1
    setOpenAnnotationRequest({
      messageId: item.messageId,
      annotationId: item.annotationId,
      mode: 'view',
      anchorX: anchor?.x,
      anchorY: anchor?.y,
      nonce: followUpOpenNonceRef.current,
    })
  }, [assistantTurnIndexByMessageId, allTurns, visibleTurnCount])

  const handleFollowUpIndexClick = useCallback((item: {
    messageId: string
    annotationId: string
  }) => {
    scrollToFollowUpTurn(item)
  }, [scrollToFollowUpTurn])

  // Compute if we should skip scroll-to-bottom (when search is active on session switch)
  // At render time, prevSessionIdForScrollRef still has the OLD session ID, so we can detect the switch
  const isSessionSwitchForScroll = prevSessionIdForScrollRef.current !== null && prevSessionIdForScrollRef.current !== session?.id
  const skipScrollToBottom = isSessionSwitchForScroll && isSearchActive
  // Only hidden messages so far (a project thread's brief, before its first reply): the chat is at
  // work, neither empty (no new-chat suggestions) nor unreadable
  const onlyHiddenMessages = (session?.messages?.length ?? 0) > 0 && !!session?.messages.every(m => m.hidden)
  const hasUnrenderedLoadedMessages = !messagesLoading
    && turns.length === 0
    && !onlyHiddenMessages
    && ((session?.messages?.length ?? 0) > 0 || (session?.messageCount ?? 0) > 0)
  // Transcript placeholder only after 200ms of loading. Loaded messages replace it at once (no
  // minimum display time): holding them back left the turns unmounted while the search
  // highlight / scroll-to-match effects ran, so a slow switch lost the match.
  const showTranscriptSkeleton = useDelayedLoading(messagesLoading)
  // A custom agent's welcome message (E9-7) greets an empty chat that runs as that agent
  const sessionAgent = customAgentsForSession.listing.agents.find(agent => agent.id === session?.agentId && agent.scope !== 'builtin')
  const newChatEmptyState = (
    <NewChatEmptyState compact={compactMode} sessionId={session?.id}>
      {sessionAgent?.welcomeMessage ? (
        <div data-agent-welcome={sessionAgent.id} className="flex max-w-md flex-col items-center gap-1 text-center">
          <div className="text-label font-medium text-foreground">{sessionAgent.icon ? `${sessionAgent.icon} ` : ''}{sessionAgent.name}</div>
          <p className="whitespace-pre-wrap text-label text-secondary">{sessionAgent.welcomeMessage}</p>
        </div>
      ) : canRunSuggestion && <NewChatSuggestions suggestions={newChatSuggestions} onSelect={handleRunSuggestion} />}
    </NewChatEmptyState>
  )
  // A task's orchestrator has no messages until a run, so it shows the task instead (subtask
  // sessions get their prompt when they start)
  const briefTaskSlug = session && !session.parentSessionId ? session.taskSlug : undefined

  return (
    <RunCommandProvider value={session ? handleRunCommand : null}>
    <ChatReplyContext.Provider value={mayWrite ? chatReply : null}>
    {/* flex-1: in a column it takes the room left (ChatPage's terminal panel keeps its own height until the chat is down to its chat box) */}
    <div ref={zoneRef} className="flex h-full flex-1 flex-col min-w-0" data-focus-zone="chat">
      {session ? (
        <div className="flex flex-1 flex-col min-h-0 min-w-0 relative">
          {/* Content layer */}
          <div className="flex flex-1 flex-col min-h-0 min-w-0 relative z-10">
          {/* === MESSAGES AREA: Scrollable list of message bubbles === */}
          {/* Size-contained: a long transcript does not count toward the chat's least height, so the chat
              gives way to ChatPage's terminal panel instead of pushing it past the bottom of the page */}
          <div className="relative flex-1 min-h-0 [contain:size]">
            {/* Mask wrapper - fades content at top and bottom over transparent/image backgrounds */}
            <div
              className="h-full"
              style={{
                maskImage: 'linear-gradient(to bottom, transparent 0%, black 32px, black calc(100% - 32px), transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 32px, black calc(100% - 32px), transparent 100%)'
              }}
            >
              <ScrollArea className="h-full min-w-0" viewportRef={scrollViewportRef}>
              {/* Transcript column: 912px of text + gutters, turns 20px apart (spec §7.4) */}
              <div className={cn(
                CHAT_LAYOUT.maxWidth,
                "mx-auto min-w-0",
                compactMode ? CHAT_LAYOUT.compactContainerPadding : CHAT_LAYOUT.containerPadding,
                CHAT_LAYOUT.messageSpacing
              )}>
                {/* Session switch is instant (spec §6.3): the keyed wrapper swaps the whole transcript
                    in the same frame — no crossfade, no exit that holds back the new content. The keys
                    are the same as before, so ScrollOnMount still re-runs for every session. */}
                <div key={compactMode ? 'compact-session' : session?.id} className="contents">
                    {messagesLoading ? (
                      showTranscriptSkeleton ? <TranscriptSkeleton /> : null
                    ) : messagesLoadError ? (
                      <TranscriptLoadError
                        error={messagesLoadError}
                        onRetry={onRetryMessagesLoad}
                        isRetrying={messagesRetrying}
                      />
                    ) : (
                    /* Turn-based Message Display - memoized to avoid re-grouping on every render */
                    <div
                      key={compactMode ? 'loaded-compact' : `loaded-${session?.id}`}
                      className={CHAT_LAYOUT.messageSpacing}
                    >
                  {/* Scroll to bottom before paint - fires via useLayoutEffect */}
                  {/* Skip when search is active on session switch - scroll to first match instead */}
                  <ScrollOnMount
                    targetRef={messagesEndRef}
                    skip={skipScrollToBottom}
                    onScroll={() => {
                      skipSmoothScrollUntilRef.current = Date.now() + 500
                    }}
                  />
                  {/* Empty state for compact mode - inviting conversational prompt, centered in full popover */}
                  {/* The "what to change" hint is EditPopover's (the only caller passing emptyStateLabel);
                      compact/mobile chats share compactMode but are not edits */}
                  {compactMode && emptyStateLabel !== undefined && turns.length === 0 && <CompactEmptyState question={emptyStateQuestion} />}
                  {emptyStateLabel === undefined && !messagesLoading && !messagesLoadError && turns.length === 0 && !hasUnrenderedLoadedMessages && !onlyHiddenMessages && (
                    briefTaskSlug ? (
                      <TaskBriefState
                        workspaceId={session.workspaceId}
                        sessionId={session.id}
                        taskSlug={briefTaskSlug}
                        title={session.name}
                        compact={compactMode}
                        onOpenUrl={onOpenUrl}
                        onOpenFile={onOpenFile}
                        fallback={newChatEmptyState}
                      />
                    ) : newChatEmptyState
                  )}
                  {!compactMode && hasUnrenderedLoadedMessages && <NoRenderableMessages />}
                  {/* Load more indicator - shown when there are older messages */}
                  {hasMoreAbove && <EarlierMessagesHint count={startIndex} />}
                  {withMoveCards(turns.map((turn, index) => {
                    // Compute turn key and check if it's a search match
                    const turnKey = getTurnKey(turn)
                    const isCurrentMatch = isSearchActive && validMatches[currentMatchIndex]?.turnId === turnKey
                    const isAnyMatch = isSearchActive && matchingTurnIds.includes(turnKey)

                    // User turns - render with MemoizedMessageBubble
                    if (turn.type === 'user') {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch || (!!scrolledTo && (scrolledTo === turn.message.id || scrolledTo === turn.message.serverId))}
                          isAnyMatch={isAnyMatch}
                          className={CHAT_LAYOUT.userMessagePadding}
                        >
                          <MemoizedMessageBubble
                            message={turn.message}
                            onOpenFile={onOpenFile}
                            onOpenUrl={onOpenUrl}
                            sessionId={session?.id}
                            compactMode={compactMode}
                            onToggleReaction={mayComment ? toggleReaction : undefined}
                            // Edit and Restore sit beside Copy, under the bubble. They work while a reply
                            // runs (the server stops it first); only a message the server has not taken
                            // in yet has nothing to rewind to, and a thread's first one (`shownAs`), which
                            // stands for the brief that started it.
                            restore={mayWrite && !compactMode && session && !turn.message.shownAs && (checkpoints.has(turn.message.serverId ?? turn.message.id) || (turn.message.serverId ?? turn.message.id) === runningPromptId)
                              ? { sessionId: session.id, messageId: turn.message.serverId ?? turn.message.id, disabled: !!turn.message.isPending }
                              : undefined}
                          />
                        </TurnFrame>
                      )
                    }

                    // An Agent Stop hook asking before it runs (E7-5)
                    if (turn.type === 'system' && turn.message.hookConfirm) {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch}
                          isAnyMatch={isAnyMatch}
                        >
                          <HookConfirmCard message={turn.message} sessionId={session?.id} />
                        </TurnFrame>
                      )
                    }

                    // An account at a Git server that something waits for (PRQ-6)
                    if (turn.type === 'system' && turn.message.gitAccount) {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch}
                          isAnyMatch={isAnyMatch}
                        >
                          <GitAccountCard card={turn.message.gitAccount} />
                        </TurnFrame>
                      )
                    }

                    // A sign-in at a source that the chat waits for (CTL-7)
                    if (turn.type === 'system' && turn.message.sourceSignIn) {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch}
                          isAnyMatch={isAnyMatch}
                        >
                          <SourceSignInCard messageId={turn.message.id} card={turn.message.sourceSignIn} sessionId={session?.id} />
                        </TurnFrame>
                      )
                    }

                    // A skill suggested from the session's work (SKL-08)
                    if (turn.type === 'system' && turn.message.skillProposal) {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch}
                          isAnyMatch={isAnyMatch}
                        >
                          <SkillProposalCard message={turn.message} sessionId={session?.id} />
                        </TurnFrame>
                      )
                    }

                    // A budget in money is used up (CTL-1)
                    if (turn.type === 'system' && turn.message.budgetEnd) {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch}
                          isAnyMatch={isAnyMatch}
                        >
                          <BudgetEndCard message={turn.message} sessionId={session?.id} wait={session?.budgetWait} isLast={turn.message.id === lastBudgetEnd} />
                        </TurnFrame>
                      )
                    }

                    // System turns (error, status, info, warning) - render with MemoizedMessageBubble
                    if (turn.type === 'system') {
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch || (!!scrolledTo && scrolledTo === turn.message.id)}
                          isAnyMatch={isAnyMatch}
                        >
                          <MemoizedMessageBubble
                            message={turn.message}
                            onOpenFile={onOpenFile}
                            onOpenUrl={onOpenUrl}
                            sessionId={session?.id}
                            followedUp={turn.message.role === 'error' && turns.slice(index + 1).some(t => t.type === 'user')}
                            onRetry={mayWrite && turn.message.role === 'error' ? () => {
                              const msgs = session?.messages
                              if (!msgs) return
                              const errorIdx = msgs.findIndex(m => m.id === turn.message.id)
                              const lastUserMsg = msgs.slice(0, errorIdx).findLast(m => m.role === 'user')
                              if (lastUserMsg) {
                                // A reply is retried as the same reply: its words alone would lose what "this" means
                                if (lastUserMsg.replyTo && session) handOffReply(session.id, lastUserMsg.replyTo)
                                onSendMessage(lastUserMsg.content)
                              }
                            } : undefined}
                          />
                        </TurnFrame>
                      )
                    }

                    // Auth-request turns - render inline auth UI
                    if (turn.type === 'auth-request') {
                      // Interactive only if no user message follows
                      const isAuthInteractive = !turns.slice(index + 1).some(t => t.type === 'user')
                      return (
                        <TurnFrame
                          key={turnKey}
                          turnKey={turnKey}
                          registerRef={registerTurnRef}
                          isCurrentMatch={isCurrentMatch}
                          isAnyMatch={isAnyMatch}
                        >
                          <MemoizedAuthRequestCard
                            message={turn.message}
                            sessionId={session.id}
                            onRespondToCredential={onRespondToCredential}
                            isInteractive={isAuthInteractive}
                          />
                        </TurnFrame>
                      )
                    }

                    // Check if this is the last response (for Accept Plan button visibility)
                    const isLastResponse = index === turns.length - 1 || !turns.slice(index + 1).some(t => t.type === 'user')

                    // Assistant turns - render with TurnCard (buffered streaming)
                    const assistantUiKey = getAssistantTurnUiKey(turn, index)
                    // Undo of the latest turn's file changes (on its changes card)
                    const revertHere = index === revertTurn?.index && !session.isProcessing && !compactMode ? revertTurn : undefined
                    return (
                      <TurnFrame
                        key={turnKey}
                        turnKey={turnKey}
                        registerRef={registerTurnRef}
                        isCurrentMatch={isCurrentMatch || (!!scrolledTo && scrolledTo === turn.response?.messageId)}
                        isAnyMatch={isAnyMatch}
                        messageId={turn.response?.messageId}
                      >
                      <TurnCard
                        sessionId={session.id}
                        sessionFolderPath={session.sessionFolderPath}
                        hasActiveFollowUpAnnotations={pendingFollowUpAnnotations.length > 0}
                        turnId={turn.turnId}
                        activities={turn.activities}
                        response={turn.response}
                        intent={turn.intent}
                        isStreaming={turn.isStreaming}
                        isComplete={turn.isComplete}
                        showCommentary={appShellContext?.showTurnCommentary ?? true}
                        shownStep={shownStep && turn.activities.some(({ id }) => id === shownStep) ? shownStep : undefined}
                        isExpanded={expandedTurns.has(assistantUiKey)}
                        onExpandedChange={(expanded) => toggleTurn(assistantUiKey, expanded)}
                        expandedActivityGroups={expandedActivityGroups}
                        onExpandedActivityGroupsChange={setExpandedActivityGroups}
                        todos={turn.todos}
                        onOpenFile={onOpenFile}
                        onOpenUrl={onOpenUrl}
                        isLastResponse={isLastResponse}
                        compactMode={compactMode}
                        sendMessageKey={sendMessageKey}
                        openAnnotationRequest={openAnnotationRequest}
                        renderReactions={renderReactions}
                        onAddAnnotation={!mayComment ? undefined : async (messageId, annotation) => {
                          if (!session) return
                          try {
                            await window.electronAPI.sessionCommand(session.id, {
                              type: 'addAnnotation',
                              messageId,
                              annotation,
                            })
                          } catch (error) {
                            toast.error(t('toast.couldNotSaveHighlight'), {
                              description: error instanceof Error ? error.message : t('common.unknownError'),
                            })
                            throw error
                          }
                        }}
                        onRemoveAnnotation={!mayComment ? undefined : async (messageId, annotationId) => {
                          if (!session) return
                          const gone = session.messages.find(message => message.id === messageId)?.annotations?.find(annotation => annotation.id === annotationId)
                          try {
                            await window.electronAPI.sessionCommand(session.id, {
                              type: 'removeAnnotation',
                              messageId,
                              annotationId,
                            })
                            if (gone) {
                              toastWithUndo(t('toast.highlightRemoved'), () => {
                                window.electronAPI.sessionCommand(session.id, { type: 'addAnnotation', messageId, annotation: gone })
                                  .catch((error: unknown) => toast.error(t('toast.couldNotSaveHighlight'), { description: error instanceof Error ? error.message : t('common.unknownError') }))
                              }, { id: `highlight:${annotationId}` })
                            }
                          } catch (error) {
                            toast.error(t('toast.couldNotRemoveHighlight'), {
                              description: error instanceof Error ? error.message : t('common.unknownError'),
                            })
                          }
                        }}
                        onUpdateAnnotation={!mayComment ? undefined : async (messageId, annotationId, patch) => {
                          if (!session) return
                          try {
                            await window.electronAPI.sessionCommand(session.id, {
                              type: 'updateAnnotation',
                              messageId,
                              annotationId,
                              patch,
                            })
                          } catch (error) {
                            toast.error(t('toast.couldNotUpdateHighlight'), {
                              description: error instanceof Error ? error.message : t('common.unknownError'),
                            })
                            throw error
                          }
                        }}
                        onSaveAndSendFollowUp={handleSaveAndSendFollowUp}
                        onAcceptPlan={(execution) => {
                          const planMessage = session?.messages.findLast(m => m.role === 'plan')
                          const planPath = planMessage?.planPath

                          window.dispatchEvent(new CustomEvent('craft:approve-plan', {
                            detail: {
                              sessionId: session?.id,
                              planPath,
                              includeDraftInput: true,
                              source: 'plan-card',
                              ...(execution ? { execution } : {}),
                            },
                          }))
                        }}
                        onPlanExitChoice={mayAnswerPlan ? handlePlanExitChoice : undefined}
                        planMayProceed={mayProceedWithPlan}
                        onOpenUiPreview={handleOpenUiPreview}
                        onOpenHtmlPreview={handleOpenHtmlPreview}
                        onAcceptPlanWithCompact={() => {
                          const planMessage = session?.messages.findLast(m => m.role === 'plan')
                          const planPath = planMessage?.planPath

                          window.dispatchEvent(new CustomEvent('craft:approve-plan-with-compact', {
                            detail: {
                              sessionId: session?.id,
                              planPath,
                              includeDraftInput: true,
                              source: 'plan-card',
                            },
                          }))
                        }}
                        onOpenDetails={() => {
                          // Open turn details in markdown overlay
                          const markdown = formatTurnAsMarkdown(turn)
                          setOverlayState({
                            type: 'markdown',
                            content: markdown,
                            title: t('chatView.turnDetails'),
                          })
                        }}
                        onOpenActivityDetails={(activity) => {
                          // Write of a Markdown file → Markdown Review of the file on disk (#25)
                          if (activity.toolName === 'Write' && !activity.error) {
                            const actInput = activity.toolInput as Record<string, unknown> | undefined
                            const written = (actInput?.file_path as string) || (actInput?.path as string) || ''
                            if (isMarkdownReviewPath(written)) {
                              const isAbsolute = written.startsWith('/') || /^[A-Za-z]:[\\/]/.test(written) || written.startsWith('\\\\')
                              const base = session.workingDirectory?.replace(/[\\/]+$/, '')
                              onOpenFile?.(isAbsolute || !base ? written : `${base}/${written}`)
                              return
                            }
                          }
                          // Write tool for .md/.txt → Document overlay (rendered markdown)
                          // rather than multi-diff, since these are better viewed as formatted documents
                          const isDocumentWrite = activity.toolName === 'Write' && (() => {
                            const actInput = activity.toolInput as Record<string, unknown> | undefined
                            const fp = (actInput?.file_path as string) || ''
                            const ext = fp.split('.').pop()?.toLowerCase()
                            return ext === 'md' || ext === 'txt'
                          })()

                          // Edit/Write tool → Multi-file diff overlay (ungrouped, focused on this change)
                          // Exception: Write to .md/.txt files goes to document overlay instead
                          if ((activity.toolName === 'Edit' || activity.toolName === 'Write') && !isDocumentWrite) {
                            const changes = collectFileChangesFromActivities(turn.activities)
                            if (changes.length > 0) {
                              setOverlayState({
                                type: 'multi-diff',
                                changes,
                                consolidated: false, // Ungrouped mode - show individual changes
                                focusedChangeId: getFirstFileChangeIdForActivity(activity.id, changes),
                                reviewToolCallIds: collectReviewToolCallIds(turn.activities),
                              })
                            }
                          } else {
                            // All other tools → open generic activity cards overlay (Input/Output)
                            setOverlayState({ type: 'activity', activity })
                          }
                        }}
                        hasEditOrWriteActivities={turn.activities.some(a =>
                          a.toolName === 'Edit' || a.toolName === 'Write'
                        )}
                        onOpenMultiFileDiff={(focusPath?: string) => {
                          const changes = collectFileChangesFromActivities(turn.activities)
                          if (changes.length > 0) {
                            // From a file's row on the changes card: open at that file
                            const focused = focusPath
                              ? changes.find(change => change.filePath === focusPath)
                                ?? changes.find(change => change.filePath.replace(/\\/g, '/') === focusPath.replace(/\\/g, '/'))
                              : undefined
                            setOverlayState({
                              type: 'multi-diff',
                              changes,
                              consolidated: true, // Consolidated mode - group by file
                              ...(focused ? { focusedChangeId: focused.id } : {}),
                              reviewToolCallIds: collectReviewToolCallIds(turn.activities),
                            })
                          }
                        }}
                        changesAction={revertHere ? undoOnCard : undefined}
                      />
                      {/* ART-21: a card for each artifact the turn made or changed */}
                      {/* ART-31: and one for each artifact saved from its answer or the answer's blocks */}
                      <ArtifactCards cards={withSavedCards(turnArtifactCards(turn.activities), turn.response?.messageId ? savedArtifactCards(artifacts, session.id, turn.response.messageId) : [])} />
                      {/* Files changed without an edit the turn shows (a command): no changes card to hold Undo */}
                      {revertHere && turnFileChanges(turn.activities).length === 0 && (
                        <RevertTurnAction sessionId={session.id} checkpoint={revertHere.checkpoint} disabled={!revertHere.ready} />
                      )}
                      </TurnFrame>
                    )
                  }), moveCards, session?.moves)}
                    </div>
                    )}
                </div>
                {/* Processing Indicator (live line) - always visible while processing */}
                {session.isProcessing && (() => {
                  // The message being answered, for the elapsed time: not one that still waits for its turn
                  const lastUserMsg = session.messages.findLast(m => m.role === 'user' && !m.isQueued)
                  // What it is doing now (the current turn's latest step), or what it waits on from
                  // you. Only the turn under way: before its first step the last turn is the
                  // person's message, and an earlier turn's step would be stale.
                  const lastTurn = allTurns[allTurns.length - 1]
                  const running = lastTurn?.type === 'assistant' ? currentActivity(lastTurn.activities) : undefined
                  // The to-do in progress (its active form, "Running the tests"), as Claude Code's spinner shows it
                  const doing = lastTurn?.type === 'assistant' ? lastTurn.todos?.find(todo => todo.status === 'in_progress') : undefined
                  const activeTodo = doing ? (doing.activeForm?.trim() || doing.content) : undefined
                  const waitingFor = pendingPermission
                    ? 'approval' as const
                    : pendingUserQuestion || pendingElicitation || pendingCredential ? 'input' as const : undefined
                  return (
                    <ProcessingIndicator
                      startTime={lastUserMsg?.seenAt ?? lastUserMsg?.timestamp}
                      {...statusParts(session.currentStatus, lastTurn?.type === 'assistant' ? lastTurn : undefined, t)}
                      activityLabel={running ? describeActivityNow(running) : undefined}
                      activeTodo={activeTodo}
                      waitingFor={waitingFor}
                      waitingThere={lastTurn?.type === 'assistant' ? waitsAtComputer(lastTurn.activities) : undefined}
                    />
                  )
                })()}
                {/* Who has the shared chat open now (SHW-4) */}
                <ReadingAlong sessionId={session.id} />
                {/* Scroll Anchor: For auto-scroll to bottom */}
                <div ref={messagesEndRef} />
              </div>
              </ScrollArea>
            </div>
            {transcriptOverlay}
          </div>

          {/* === INPUT CONTAINER: FreeForm or Structured Input === */}
          {session.modeSlug === 'orchestrator' && <WaitingChildApprovals sessionId={session.id} />}
          <ChatInputZone
            compactMode={compactMode}
            permissionMode={permissionMode}
            onPermissionModeChange={onPermissionModeChange}
            tasks={backgroundTasks}
            sessionId={session.id}
            sessionFolderPath={sessionFolderPath}
            onStopTask={stopTask}
            onDismissTask={dismissTask}
            onOpenTaskOutput={handleOpenTaskOutput}
            onRunCommand={handleRunCommand}
            sessionLabels={session.labels}
            labels={labels}
            onLabelsChange={onLabelsChange}
            currentSessionStatus={session.sessionStatus || 'todo'}
            inputProps={{
              placeholder,
              previousPermissionMode,
              disabled: isInputDisabled,
              isProcessing: session.isProcessing,
              onAnimatedHeightChange: handleAnimatedHeightChange,
              onSubmit: handleSubmit,
              onStop: handleStop,
              textareaRef,
              currentModel,
              onModelChange,
              thinkingLevel,
              onThinkingLevelChange,
              codingMode,
              // A project's thread keeps the modes its project chose: no Coding chip (whose "continue
              // in a new session" would take the work out of the thread), no Mode picker, no `/mode`
              // and no Next Mode / Previous Mode
              onCodingModeChange: session.modeLocked ? undefined : onCodingModeChange,
              onContinueWithCodingMode: session.modeLocked ? undefined : handleContinueWithCodingMode,
              modeSlug: session.modeSlug,
              onModeChange: session.modeLocked ? undefined : handleModeChange,
              agentId: session.agentId,
              onAgentChange: handleAgentChange,
              specType: sessionSpecType,
              onSpecTypeChange: handleSpecTypeChange,
              enabledModes,
              enableCompactModelPicker,
              structuredInput,
              onStructuredResponse: handleStructuredResponse,
              inputValue,
              onInputChange,
              attachmentsValue,
              onAttachmentsChange,
              sources,
              enabledSourceSlugs: session.enabledSourceSlugs,
              onSourcesChange,
              skills,
              workspaceId,
              workingDirectory,
              onWorkingDirectoryChange,
              disableSend: disableSend || connectionUnavailable,
              connectionUnavailable,
              isEmptySession: session.messages.length === 0,
              currentConnection: session.llmConnection,
              onConnectionChange,
              contextStatus: {
                isCompacting: session.currentStatus?.statusType === 'compacting',
                inputTokens: session.tokenUsage?.inputTokens,
                contextWindow: session.tokenUsage?.contextWindow,
                contextUsage: session.tokenUsage?.contextUsage,
              },
              followUpItems: followUpInputItems,
              onFollowUpClick: handleFollowUpChipClick,
              onFollowUpIndexClick: handleFollowUpIndexClick,
            }}
          />
          </div>
        </div>
      ) : null}

      {/* ================================================================== */}
      {/* Preview Overlays - Rendered outside the main chat flow            */}
      {/* ================================================================== */}

      {/* UI preview file, rendered (MSH-03) */}
      {uiPreview && (
        <HTMLPreviewOverlay
          isOpen={true}
          onClose={() => setUiPreview(null)}
          html={uiPreview.html}
          title={uiPreview.path.split(/[\\/]/).pop()}
          theme={isDark ? 'dark' : 'light'}
          allowScripts
          extraActions={isSessionUiPreview(uiPreview.path) ? (
            <button
              type="button"
              data-ui-preview-save
              disabled={savingUiPreview}
              onClick={() => void handleSaveUiPreview(uiPreview.path)}
              title={t('chat.uiPreview.saveToFolderHint')}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] text-xs font-medium bg-background shadow-minimal text-foreground hover:bg-foreground/5 disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <FolderDown className="w-3.5 h-3.5" aria-hidden="true" />
              {t('chat.uiPreview.saveToFolder')}
            </button>
          ) : undefined}
        />
      )}

      {/* Any other page a turn wrote, rendered (ART-05) */}
      {htmlPreview && (
        <DeliverablePreviewOverlay
          kind="html"
          isOpen
          onClose={() => setHtmlPreview(null)}
          filePath={htmlPreview.path}
          content={htmlPreview.content}
          snapshot={htmlPreview.snapshot}
          error={htmlPreview.error}
          externalLabel="browser"
          // eslint-disable-next-line craft-links/no-direct-file-open -- Open in browser: the page in the system's default browser
          onOpenExternal={(path) => { void window.electronAPI.openFile(path) }}
          theme={isDark ? 'dark' : 'light'}
          // Comments on the page go to this chat, the one that wrote it
          onSendToAgent={(message) => onSendMessage(message)}
        />
      )}

      {/* Activity details overlay */}
      {overlayState?.type === 'activity' && useStackedActivityOverlay && (
        <ActivityCardsOverlay
          isOpen={true}
          onClose={handleCloseOverlay}
          cards={overlayCards}
          title={overlayState.activity.displayName || overlayState.activity.toolName || t('chatView.activity')}
          theme={isDark ? 'dark' : 'light'}
          onOpenUrl={onOpenUrl}
          onOpenFile={onOpenFile}
        />
      )}

      {/* Legacy output-only activity overlay for non-bash/non-mcp tools */}
      {overlayState?.type === 'activity' && !useStackedActivityOverlay && activityOutputOverlayData && (
        activityOutputOverlayData.type === 'code' ? (
          <CodePreviewOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={activityOutputOverlayData.content}
            filePath={activityOutputOverlayData.filePath}
            mode={activityOutputOverlayData.mode}
            startLine={activityOutputOverlayData.startLine}
            totalLines={activityOutputOverlayData.totalLines}
            numLines={activityOutputOverlayData.numLines}
            command={activityOutputOverlayData.command}
            error={activityOutputOverlayData.error}
            theme={isDark ? 'dark' : 'light'}
          />
        ) : activityOutputOverlayData.type === 'terminal' ? (
          <TerminalPreviewOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            command={activityOutputOverlayData.command}
            output={activityOutputOverlayData.output}
            exitCode={activityOutputOverlayData.exitCode}
            toolType={activityOutputOverlayData.toolType}
            description={activityOutputOverlayData.description}
            error={activityOutputOverlayData.error}
            theme={isDark ? 'dark' : 'light'}
          />
        ) : activityOutputOverlayData.type === 'json' ? (
          <JSONPreviewOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            data={activityOutputOverlayData.data}
            title={activityOutputOverlayData.title}
            error={activityOutputOverlayData.error}
            theme={isDark ? 'dark' : 'light'}
          />
        ) : activityOutputOverlayData.type === 'document' ? (
          <DocumentFormattedMarkdownOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={activityOutputOverlayData.content}
            onOpenUrl={onOpenUrl}
            onOpenFile={onOpenFile}
            filePath={activityOutputOverlayData.filePath}
            typeBadge={{
              icon: Info,
              label: activityOutputOverlayData.toolName,
              variant: 'blue',
            }}
            errorToolName={overlayState.activity.toolName}
            error={activityOutputOverlayData.error}
          />
        ) : detectLanguage(activityOutputOverlayData.content) === 'markdown' ? (
          <DocumentFormattedMarkdownOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={activityOutputOverlayData.content}
            onOpenUrl={onOpenUrl}
            onOpenFile={onOpenFile}
            typeBadge={{
              icon: Info,
              label: overlayState.activity.displayName || overlayState.activity.toolName || 'Activity',
              variant: 'blue',
            }}
            errorToolName={overlayState.activity.toolName}
            error={activityOutputOverlayData.error}
          />
        ) : (
          <GenericOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={activityOutputOverlayData.content}
            title={activityOutputOverlayData.title}
            error={activityOutputOverlayData.error}
            theme={isDark ? 'dark' : 'light'}
          />
        )
      )}

      {/* Markdown Review of a .md file the agent wrote: comments and edits go to this chat (#25) */}
      {overlayState?.type === 'markdown-review' && (
        <MarkdownReviewOverlay
          filePath={overlayState.filePath}
          onClose={handleCloseOverlay}
          theme={isDark ? 'dark' : 'light'}
          onSendToAgent={(message) => onSendMessage(message)}
          sendTarget="current"
        />
      )}

      {/* Multi-diff preview overlay (Edit/Write tools) */}
      {overlayState?.type === 'multi-diff' && (
        <MultiDiffPreviewOverlay
          isOpen={true}
          onClose={handleCloseOverlay}
          changes={overlayState.changes}
          consolidated={overlayState.consolidated}
          focusedChangeId={overlayState.focusedChangeId}
          theme={isDark ? 'dark' : 'light'}
          diffViewerSettings={diffViewerSettings}
          onDiffViewerSettingsChange={handleDiffViewerSettingsChange}
          review={turnReview}
        />
      )}

      {/* Background task output (task chip card → Open): a command's output, or an agent's message + steps */}
      {overlayState?.type === 'task-output' && (
        overlayState.output.kind === 'text' ? (
          <TerminalPreviewOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            command={overlayState.title}
            output={overlayState.output.text}
            toolType="bash"
            theme={isDark ? 'dark' : 'light'}
          />
        ) : (
          <DocumentFormattedMarkdownOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={agentDocument(overlayState.output, t('chat.backgroundTask.recentSteps'))}
            onOpenUrl={onOpenUrl}
            onOpenFile={onOpenFile}
            typeBadge={{ icon: Bot, label: overlayState.title, variant: 'blue' }}
          />
        )
      )}

      {/* Markdown preview overlay (pop-out, turn details) */}
      {/* forceCodeView: show raw markdown source in code viewer (used by "View as Markdown" button) */}
      {/* otherwise: render formatted markdown (used by turn details, etc.) */}
      {overlayState?.type === 'markdown' && (
        overlayState.forceCodeView ? (
          <CodePreviewOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={overlayState.content}
            filePath="response.md"
            language="markdown"
            mode="read"
            theme={isDark ? 'dark' : 'light'}
          />
        ) : (
          <DocumentFormattedMarkdownOverlay
            isOpen={true}
            onClose={handleCloseOverlay}
            content={overlayState.content}
            onOpenUrl={onOpenUrl}
            onOpenFile={onOpenFile}
          />
        )
      )}
    </div>
    </ChatReplyContext.Provider>
    </RunCommandProvider>
  )
})
