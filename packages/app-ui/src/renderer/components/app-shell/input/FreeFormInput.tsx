import { useInputSettings } from '@/hooks/useInputSettings'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import * as React from 'react'
import { flushSync } from 'react-dom'
import { workflowsEnabledAtom } from '@/atoms/workflows'
import { ownUseOfHost, useDictationHost, useMapSearch, useRoleAllows } from '@/host'
import type { HostDictation } from '@/dictation/source'
import { useTranslation } from "react-i18next"
import { toast } from 'sonner'
import { checkAttachmentSizes, DEFAULT_MAX_MESSAGE_BYTES, formatAttachmentBytes, MAX_SENT_IMAGE_BYTES, maxAttachmentBytes, type AttachmentSizeInput, type AttachmentSizeProblem } from '@nexgile/shared/protocol'
import {
  Paperclip,
  ChevronUp,
  ClipboardList,
  Compass,
  Plus,
} from 'lucide-react'
import { Icon_Folder, consoleSnippetCommand } from '@nexgile/ui'

import { IconButton } from '@/components/ui/button'
import {
  InlineSlashCommand,
  useInlineSlashCommand,
  agentIdFromSlashCommand,
  modeSlugFromSlashCommand,
  type SlashModeItem,
  type SlashAgentItem,
  type SlashCommandId,
} from '@/components/ui/slash-command-menu'
import { useCustomAgents } from '@/hooks/useCustomAgents'
import { useCustomModes } from '@/hooks/useCustomModes'
import { useListedModes } from '@/hooks/useListedModes'
import { useSlashMenuSources } from '@/hooks/useSlashMenuSources'
import type { McpPromptGroup } from '@nexgile/shared/protocol'
import { useSessionProjectTools } from '@/hooks/useSessionProjectTools'
import { isProjectToolOn } from '@nexgile/shared/projects/tools'
import {
  InlineMentionMenu,
  useInlineMention,
  type MentionItem,
  type MentionItemType,
} from '@/components/ui/mention-menu'
import {
  InlineLabelMenu,
  useInlineLabelMenu,
  type InlineContextItem,
} from '@/components/ui/label-menu'
import {
  InlineContextArgumentMenu,
  contextMenuItems,
  useContextArgumentMenu,
  useContextProviderStatuses,
} from '@/components/ui/context-provider-menu'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { sessionAtomFamily, sessionMetaMapAtom } from '@/atoms/sessions'
import { projectsAtom } from '@/atoms/projects'
import { buildScheduleDraft, type ScheduleDraft } from '@nexgile/shared/automations/schedule-text'
import { parseEditorCommand, parseSlashCommandText } from '@nexgile/shared/slash-commands'
import { GOAL_CONDITION_MAX_CHARS } from '@nexgile/shared/slash-commands/goal'
import { buildMcpPromptCommandText, mcpPromptMissingArguments } from '@nexgile/shared/slash-commands/mcp-prompts'
import { McpPromptArgumentsDialog, type McpPromptArgumentsRequest } from './McpPromptArgumentsDialog'
import { ScheduleTaskDialog } from '@/components/automations/ScheduleTaskDialog'
import { dispatchEditorCommandAtom } from '@/atoms/editor-commands'
import { GoalChip } from '@/components/editor-commands/GoalChip'
import { specsAtom } from '@/atoms/specs'
import { useSteeringList } from '@/components/app-shell/SteeringListPanel'
import type { LabelConfig } from '@nexgile/shared/labels'
import { isConnectionLoss } from '@/lib/file-error'
import { parseMentions } from '@/lib/mentions'
import { isMac } from '@/lib/platform'
import { filesOnTheWayAtom, withFilesOnTheWay } from '@/atoms/files-on-the-way'
import { enqueueMessage, queuedMessagesAtom, withoutQueuedMessage, withQueuedMessageBack, type QueuedMessage } from '@/atoms/queued-messages'
import { promptSuggestionsAtom, visiblePromptSuggestion, withoutPromptSuggestion } from '@/atoms/prompt-suggestions'
import { QueuedMessages } from './QueuedMessages'
import { RichTextInput, type RichTextInputHandle } from '@/components/ui/rich-text-input'
import { useInputRoom } from '@/hooks/useInputAvailableHeight'
import { useTransportConnectionState } from '@/hooks/useTransportConnectionState'
import { createAttachmentSync } from './attachment-sync'
import { composerFitsNotices, composerOnPageMaxHeight, composerTextMaxHeight, getComposerMaxHeight } from './composer-height'
import { getContextDisplay, getContextDisplayLabels, type ContextStatus } from './context-display'
import { createPendingPlanDispatcher } from './pending-plan-dispatch'
import { scrollFocusedCaretIntoView } from '@/lib/scroll-focused-caret'
import { createSettledSave, onPageLeaving } from '@/lib/settled-save'
import { cn } from '@/lib/utils'
import { toastWithUndo } from '@/lib/undo-toast'
import { coerceInputText } from '@/lib/input-text'
import { AttachmentPreview } from '../AttachmentPreview'
import { ImageSupportWarningBanner } from './ImageSupportWarningBanner'
import { fitsInMessage, isInMessage, kindOfPicked, takeFile } from './take-file'
import { CoworkSpecsLine } from './CoworkSpecsLine'
import { FolderTrustBanner } from './FolderTrustBanner'
import { useCoworkSpecs } from '@/hooks/useCoworkSpecs'
import { useFolderTrusted } from '@/hooks/useFolderTrusted'
import { useTrustFolder } from '@/hooks/useTrustFolder'
import { HookReviewBanner } from './HookReviewBanner'
import { NoConnectionNotice } from './NoConnectionNotice'
import { getModelContextWindow } from '@config/models'
import {
  isCompatProvider,
  modelSupportsImages,
} from '@config/llm-connections'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { EditPopover, getEditConfig } from '@/components/ui/EditPopover'
import { CompactWorkingDirectorySelector } from '@/components/ui/CompactWorkingDirectorySelector'
import { FreeFormInputContextBadge } from './FreeFormInputContextBadge'
import type { FileAttachment, LoadedSource, LoadedSkill } from '../../../../shared/types'
import { isPermissionMode, planExecutionMode, type PermissionMode } from '@nexgile/shared/agent/modes'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { useEscapeInterrupt } from '@/context/EscapeInterruptContext'
import { hasOpenOverlay } from '@/lib/overlay-detection'
import { ToolbarStatusSlot } from './ToolbarStatusSlot'
import { buildPlanApprovalMessage } from '../plan-approval-message'
import { shouldHandleScopedInputEvent, shouldRecallPromptOnArrowUp } from './input-event-guards'
import { caretOnEdgeLine, NOT_BROWSING, sentPromptHistory, stepPromptHistory, type CaretLinePosition, type PromptHistoryState } from './prompt-history'
import { clearPendingFocusForSession, consumePendingFocusForSession, openDialogHasFocus } from './focus-input-events'
import { takeTypedAhead, type TypedAhead } from './typed-ahead'
import { WorkingDirectorySelector, formatPathForDisplay } from './WorkingDirectorySelector'
import { CompactPermissionModeSelector } from './CompactPermissionModeSelector'
import { CompactModelSelector } from './CompactModelSelector'
import { stripPiPrefixForDisplay } from './model-picker-helpers'
import { useMayToggleVision, useModelVisionToggle } from './useModelVisionToggle'
import { useModelPickerState } from './useModelPickerState'
import { ComposerSourcesChip } from './ComposerSourcesChip'
import { useModeShortcuts } from './mode-shortcuts'
import { useModeText } from './mode-text'
import { DATA_MODE_SLUG, normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { isSkillAvailableInMode } from '@nexgile/shared/skills/mode-availability'
import type { SpecType } from '@nexgile/shared/specs/types'
import { CraftyComposerChip } from '@/components/crafty/CraftyComposerChip'
import { ComposerModelMenu } from './ComposerModelMenu'
import { ComposerModeChip } from './ComposerModeChip'
import { ContextUsageChip } from './ContextUsageChip'
import { FollowUpChips } from './FollowUpChips'
import { ReplyComposerBar } from '@nexgile/ui'
import { copiedFiles } from '@nexgile/ui/copied-files'
import { hostNow } from '@nexgile/ui/host-clock'
import { handOffReply, replyDraftsAtom, withReplyDraft } from '@/atoms/reply-drafts'
import { ChatContextChips } from './ChatContextChips'
import { getPendingContexts, listContextProviders } from '@/lib/chat-context'
import { SendButton } from './SendButton'
import { COMPOSER_CARD, COMPOSER_CARD_EDGE, COMPOSER_LIFT, COMPOSER_SURFACE, COMPOSER_TOOLBAR_ROW } from './composer-styles'
import { VoiceInputButton } from './VoiceInputButton'
import { type ComposerDictation, useComposerDictation } from './useComposerDictation'
import { withDictation } from './voice-audio'
import { withInserted } from '@/components/projects/threads/composer-inserts'
import { ChatPromptHint } from './ChatPromptHint'
import { OwnAsks } from '@/components/look-back/OwnAsks'
import { withoutEmptyFormLines, type PromptHintLineProps } from './PromptHintLine'
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'
import { photoThatFits, typeOfPicked } from '@nexgile/ui/smaller-photo'


/** Default rotating placeholders are now generated inside FreeFormInput via useMemo + t() */

/** Fisher-Yates shuffle — returns a new array in random order */
function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

export interface FollowUpInputItem {
  id: string
  messageId: string
  annotationId: string
  index?: number
  noteLabel: string
  selectedText: string
  color?: string
}

export interface FreeFormInputProps {
  /** In a runner-free host, the host owns the file queue, draft and available tools. */
  hostComposer?: {
    toolbar: React.ReactNode
    onFile(file: File): void
    /** Hints for a first message (EVR-6): the host's switch, its files, and the repository while none is chosen. */
    promptHints?: Pick<PromptHintLineProps, 'files' | 'code'> & { isOn: boolean }
    /** Dictation in the person's language (EVR-3), where the page has no host of the app. */
    dictation?: HostDictation
  }
  /** A console snippet was pasted (`$ cmd` lines or a fenced shell block): offer to run it in the background */
  onConsoleSnippetPaste?: (snippet: { command: string; text: string }) => void
  /** Placeholder text(s) for the textarea - can be array for rotation */
  placeholder?: string | string[]
  /** Whether input is disabled */
  disabled?: boolean
  /** Whether the session is currently processing */
  isProcessing?: boolean
  /** Callback when message is submitted (skillSlugs from @mentions) */
  onSubmit: (message: string, attachments?: FileAttachment[], skillSlugs?: string[]) => void
  /** Callback to stop processing. Pass silent=true to skip "Response interrupted" message */
  onStop?: (silent?: boolean) => void
  /** External ref for the input */
  inputRef?: React.RefObject<RichTextInputHandle>
  /** Current model ID */
  currentModel: string
  /** Callback when model changes (includes connection slug for proper persistence) */
  onModelChange: (model: string, connection?: string) => void
  // Thinking level (session-level setting)
  /** Current thinking level ('off', 'think', 'max') */
  thinkingLevel?: ThinkingLevel
  /** Callback when thinking level changes */
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  // Advanced options
  permissionMode?: PermissionMode
  /** Mode before the last change: an approved plan leaving Explore returns to Guarded from it */
  previousPermissionMode?: PermissionMode
  onPermissionModeChange?: (mode: PermissionMode) => void
  /** Enabled permission modes for Shift+Tab cycling (min 2 modes) */
  enabledModes?: PermissionMode[]
  /**
   * Desktop: show the permission-mode chip in the toolbar (it moved there from the badge row
   * above the composer). Compact always uses the drawer selector when `onPermissionModeChange`
   * is set.
   */
  showPermissionModeChip?: boolean
  // Controlled input value (for persisting across mode switches and conversation changes)
  /** Current input value - if provided, component becomes controlled */
  inputValue?: string
  /** Callback when input value changes */
  onInputChange?: (value: string) => void
  /** Persisted attachment draft for this session (seeds local state on session switch) */
  attachmentsValue?: FileAttachment[]
  /** Callback when attachment list changes (add, remove, clear on send) */
  onAttachmentsChange?: (attachments: FileAttachment[]) => void
  /** When true, removes container styling (shadow, bg, rounded) - used when wrapped by InputContainer */
  unstyled?: boolean
  /** Total height budget, including actions; supplied by InputContainer when wrapped. */
  maxHeight?: number
  /** Callback when component height changes (for external animation sync) */
  onHeightChange?: (height: number) => void
  /** Callback when focus state changes */
  onFocusChange?: (focused: boolean) => void
  // Source selection
  /** Available sources (enabled only) */
  sources?: LoadedSource[]
  /** Currently enabled source slugs for this session */
  enabledSourceSlugs?: string[]
  /** Callback when source selection changes */
  onSourcesChange?: (slugs: string[]) => void
  // Skill selection (for @mentions)
  /** Available skills for @mention autocomplete */
  skills?: LoadedSkill[]
  // Label selection (for #labels)
  /** Available labels for #label autocomplete */
  labels?: LabelConfig[]
  /** Currently applied session labels */
  sessionLabels?: string[]
  /** Callback when a label is added via # menu */
  onLabelAdd?: (labelId: string) => void
  /** Workspace ID for loading skill icons */
  workspaceId?: string
  /** Current working directory path */
  workingDirectory?: string
  /** Callback when working directory changes */
  onWorkingDirectoryChange?: (path: string) => void
  /** Session folder path (for "Reset to Session Root" option) */
  sessionFolderPath?: string
  /** Session ID for scoping events like approve-plan */
  sessionId?: string
  /** Current session status of the session (for # menu state selection) */
  currentSessionStatus?: string
  /** Disable send action (for tutorial guidance) */
  disableSend?: boolean
  /** Whether the session is empty (no messages yet) - affects context badge prominence */
  isEmptySession?: boolean
  // Coding mode (session-level, fixed once the conversation starts)
  /** Coding mode is on: lean coding prompt and session tools */
  codingMode?: boolean
  /** Toggle coding mode (only before the first message) */
  onCodingModeChange?: (enabled: boolean) => void
  /** Continue a started session in a new one with coding mode set to `enabled` */
  onContinueWithCodingMode?: (enabled: boolean) => void
  // Mode (MSH-01, session-level: the role prompt and the tools offered)
  /** The session's mode slug (undefined = Code) */
  modeSlug?: string
  /** Switch the session's mode. Shows the mode picker when set. */
  onModeChange?: (modeSlug: string) => void
  // Agent (session-level; applies from the next turn)
  /** The session's agent (undefined = default; 'spec' = Spec agent) */
  agentId?: string
  /** Switch the session's agent (null = default). Shows the agent picker when set. */
  onAgentChange?: (agentId: string | null) => void
  /** Spec agent: Feature or Bug for the spec request (the first message) */
  specType?: SpecType
  onSpecTypeChange?: (type: SpecType) => void
  /** Context status for showing compaction indicator and token usage */
  contextStatus?: ContextStatus
  /** Follow-up annotations shown as context chips above the input */
  followUpItems?: FollowUpInputItem[]
  /** Callback when user clicks a follow-up chip body */
  onFollowUpClick?: (item: FollowUpInputItem, anchor?: { x: number; y: number }) => void
  /** Callback when user clicks the follow-up index badge */
  onFollowUpIndexClick?: (item: FollowUpInputItem) => void
  /**
   * Compact-footer layout. Used by EditPopover (popover embedding) and by
   * ChatPage in auto-compact / WebUI mobile mode. The popover case hides the
   * model picker; the auto-compact case opts the compact picker in via
   * `enableCompactModelPicker`.
   */
  compactMode?: boolean
  /**
   * When `compactMode` is true, render the compact (drawer-based) model
   * selector next to the permission-mode pill. Defaults to false so that
   * EditPopover (which has no use for a model picker) keeps its current
   * behavior.
   */
  enableCompactModelPicker?: boolean
  // Connection selection (hierarchical connection → model selector)
  /** Current LLM connection slug (locked after first message) */
  currentConnection?: string
  /** Callback when connection changes (only works when session is empty) */
  onConnectionChange?: (connectionSlug: string, switchAccount?: boolean) => void
  /** When true, the session's locked connection has been removed */
  connectionUnavailable?: boolean
  /**
   * True when the input is collapsed because the agent is processing in
   * compact mode and the user hasn't expanded it yet. Owned by
   * `InputContainer`; toggle back via `onRequestExpand`.
   */
  isCollapsedInCompact?: boolean
  /** Callback fired when the user clicks or hovers the collapsed-input strip. */
  onRequestExpand?: () => void
}

/**
 * A PNG thumbnail (base64, at most 200px a side) of an image file, drawn in the page: for an
 * image the app's own thumbnailer could not read. Null when Chromium cannot decode it either.
 */
async function renderImageThumbnail(file: Blob): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(200 / bitmap.width, 200 / bitmap.height, 1)
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const url = canvas.toDataURL('image/png')
    return url.startsWith('data:image/png;base64,') ? url.slice('data:image/png;base64,'.length) : null
  } catch {
    return null
  }
}

/**
 * FreeFormInput - Self-contained textarea input with attachments and controls
 *
 * Features:
 * - Auto-growing textarea
 * - File attachments via button or drag-drop
 * - Slash commands menu
 * - Model selector
 * - Active option badges
 */
export function FreeFormInput({
  hostComposer,
  onConsoleSnippetPaste,
  placeholder,
  disabled = false,
  isProcessing = false,
  onSubmit,
  onStop,
  inputRef: externalInputRef,
  currentModel,
  onModelChange,
  thinkingLevel = 'medium',
  onThinkingLevelChange,
  permissionMode = 'ask',
  previousPermissionMode,
  onPermissionModeChange,
  enabledModes = ['safe', 'ask', 'allow-all'],
  showPermissionModeChip = false,
  inputValue,
  onInputChange,
  attachmentsValue,
  onAttachmentsChange,
  unstyled = false,
  onHeightChange,
  maxHeight,
  onFocusChange,
  sources = [],
  enabledSourceSlugs = [],
  onSourcesChange,
  skills = [],
  labels = [],
  sessionLabels = [],
  onLabelAdd,
  workspaceId,
  workingDirectory,
  onWorkingDirectoryChange,
  sessionFolderPath,
  sessionId,
  currentSessionStatus,
  disableSend = false,
  isEmptySession = false,
  codingMode = false,
  onCodingModeChange,
  onContinueWithCodingMode,
  modeSlug,
  onModeChange,
  agentId,
  onAgentChange,
  specType = 'feature',
  onSpecTypeChange,
  contextStatus,
  followUpItems = [],
  onFollowUpClick,
  onFollowUpIndexClick,
  compactMode = false,
  enableCompactModelPicker = false,
  currentConnection,
  onConnectionChange,
  connectionUnavailable = false,
  isCollapsedInCompact = false,
  onRequestExpand,
}: FreeFormInputProps) {
  const { t } = useTranslation()
  const OwnUseSign = ownUseOfHost()?.Sign

  // Default placeholders (i18n-aware). Desktop shows one plain prompt; compact (touch) layouts
  // rotate through tips that make sense there.
  const defaultPlaceholders = React.useMemo(() => compactMode
    ? [
      t("chatInput.placeholder.workOn"),
      t("chatInput.placeholder.mention"),
      t("chatInput.placeholder.labels"),
    ]
    : [t("chatInput.placeholder.describeTask")], [t, compactMode])

  const appShellCtx = useOptionalAppShellContext()
  // The model picker's state (the connection's models, picker mode, the model's name): the same
  // hook as every other model chip (the project chat's coordinator and threads); the model chip
  // (ComposerModelMenu) takes it whole
  const modelPicker = useModelPickerState({ currentModel, currentConnection, connectionUnavailable, isEmptySession })
  // What the box itself needs of it: the image warning and the context window
  const { availableModels, isAuto, capabilityModel, currentModelDisplayName, effectiveConnectionDetails } = modelPicker


  // Access sessionStatuses and onSessionStatusChange from context for the # menu state picker
  const sessionStatuses = appShellCtx?.sessionStatuses ?? []
  const onSessionStatusChange = appShellCtx?.onSessionStatusChange
  // Resolve workspace rootPath for "Add New Label" deep link
  const workspaceRootPath = React.useMemo(() => {
    if (!appShellCtx || !workspaceId) return null
    return appShellCtx.workspaces.find(w => w.id === workspaceId)?.rootPath ?? null
  }, [appShellCtx, workspaceId])

  // Workspace slug for SDK skill qualification (server-computed)
  // SDK expects "workspaceSlug:skillSlug" format, NOT UUID
  const workspaceSlug = React.useMemo(() => {
    if (!appShellCtx || !workspaceId) return workspaceId
    return appShellCtx.workspaces.find(w => w.id === workspaceId)?.slug ?? workspaceId
  }, [appShellCtx, workspaceId])

  // Read panel focus state from context (for multi-panel unfocused styling)
  const appShellContext = useOptionalAppShellContext()
  const isFocusedPanel = appShellContext?.isFocusedPanel ?? true

  // In compact mode, suppress desktop-keyboard guidance that is noisy or misleading on
  // narrow/mobile-like layouts: the defaults drop their keyboard tips above, and caller-provided
  // lists drop entries that mention keys.
  const placeholderOptions = React.useMemo(() => {
    if (placeholder === undefined) return defaultPlaceholders
    if (!Array.isArray(placeholder)) return placeholder
    if (!compactMode) return placeholder
    return placeholder.filter((entry) => {
      const lower = entry.toLowerCase()
      return !lower.includes('shift + tab')
        && !lower.includes('shift + return')
        && !lower.includes('toggle the sidebar')
        && !lower.includes('focus mode')
        && !lower.includes('⌘')
        && !lower.includes('ctrl')
    })
  }, [placeholder, compactMode, defaultPlaceholders])

  // Shuffle placeholder order once per mount so each session feels fresh.
  // Hide placeholder entirely when panel is unfocused in multi-panel layout
  const shuffledPlaceholder = React.useMemo(
    () => Array.isArray(placeholderOptions) ? shuffleArray(placeholderOptions) : placeholderOptions,
    [] // eslint-disable-line react-hooks/exhaustive-deps -- intentionally shuffle only on mount
  )
  // One text is what holds now, so a box that is asked something else says so; only a list keeps its order.
  const effectivePlaceholder = !isFocusedPanel ? '' : Array.isArray(placeholderOptions) ? shuffledPlaceholder : placeholderOptions

  // Performance optimization: Always use internal state for typing to avoid parent re-renders
  // Sync FROM parent on mount/change (for restoring drafts)
  // Sync TO parent on blur/submit (debounced persistence)
  const [input, setInput] = React.useState(() => coerceInputText(inputValue))
  const [attachments, setAttachments] = React.useState<FileAttachment[]>(attachmentsValue ?? [])

  // Ref to track current attachments for use in event handlers (avoids stale closure issues)
  const attachmentsRef = React.useRef<FileAttachment[]>([])
  React.useEffect(() => {
    attachmentsRef.current = attachments
  }, [attachments])

  // Attachments must fit in one message to the connected server, or the send drops the
  // connection ("Connection lost"); the server advertises its limit (message-limits.ts).
  const transportState = useTransportConnectionState()
  const maxMessageBytesRef = React.useRef(DEFAULT_MAX_MESSAGE_BYTES)
  React.useEffect(() => {
    maxMessageBytesRef.current = transportState?.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES
  }, [transportState?.maxMessageBytes])

  const showAttachmentSizeProblem = React.useCallback((problem: AttachmentSizeProblem) => {
    if (problem.kind === 'empty') {
      toast.error(t('toast.attachmentEmpty', { name: problem.name }), { description: t('toast.attachmentEmptyDescription') })
      return
    }
    const size = formatAttachmentBytes(problem.size)
    const limit = formatAttachmentBytes(problem.limit)
    if (problem.kind === 'file') {
      toast.error(t('toast.attachmentTooLarge', { name: problem.name }), { description: t('toast.attachmentTooLargeDescription', { size, limit }) })
    } else {
      toast.error(t('toast.attachmentsTooLarge'), { description: t('toast.attachmentsTooLargeDescription', { size, limit }) })
    }
  }, [t])

  // A message that goes now would go without a file that is still being read or uploaded
  const loadingCountRef = React.useRef(0)
  const isEveryFileThere = React.useCallback((): boolean => {
    if (loadingCountRef.current === 0) return true
    toast.info(t('toast.attachmentOnTheWay'), { id: 'attachment-on-the-way', description: t('toast.attachmentOnTheWayDescription') })
    return false
  }, [t])

  /** Refuse a file that can never be sent, before reading it (reading a huge file can freeze the window). */
  const refuseUnsendableAttachment = React.useCallback((attachment: AttachmentSizeInput): boolean => {
    const problem = checkAttachmentSizes([attachment], maxMessageBytesRef.current)
    if (!problem || problem.kind === 'total') return false
    showAttachmentSizeProblem(problem)
    return true
  }, [showAttachmentSizeProblem])

  // Takes the page's list when it changes (e.g., switching sessions) and hands the person's own changes to it, each
  // only when it is news: the empty list of the first render never goes over a draft that is still being read, nor one
  // chat's files into another's draft. The page stores refs (path + name) and debounces the disk write, so every
  // add, remove and send-clear is handed over at once.
  const onAttachmentsChangeRef = React.useRef(onAttachmentsChange)
  onAttachmentsChangeRef.current = onAttachmentsChange
  const [attachmentSync] = React.useState(() => createAttachmentSync(attachments))
  React.useEffect(() => {
    const { take, save } = attachmentSync.rendered(attachments, attachmentsValue)
    if (take) setAttachments(take)
    if (save) onAttachmentsChangeRef.current?.(save)
  }, [attachmentSync, attachments, attachmentsValue])

  // Optimistic state for source selection - updates UI immediately before IPC round-trip completes
  const [optimisticSourceSlugs, setOptimisticSourceSlugs] = React.useState(enabledSourceSlugs)

  // Sync from prop when server state changes (reconciles after IPC or on external updates)
  // Use content comparison (not reference) to avoid infinite loops with empty arrays
  const prevEnabledSourceSlugsRef = React.useRef(enabledSourceSlugs)
  React.useEffect(() => {
    const prev = prevEnabledSourceSlugsRef.current
    const changed = enabledSourceSlugs.length !== prev.length ||
      enabledSourceSlugs.some((slug, i) => slug !== prev[i])

    if (changed) {
      setOptimisticSourceSlugs(enabledSourceSlugs)
      prevEnabledSourceSlugsRef.current = enabledSourceSlugs
    }
  }, [enabledSourceSlugs])

  // Sync from parent when inputValue changes externally, and always when the box goes on with another chat: what was
  // typed in the last moment before is not in the parent's value yet, so the two values may be the same while the box
  // holds something else. The chat before gets that as its draft (the clean-up below), the next one never does.
  const prevInputValueRef = React.useRef(coerceInputText(inputValue))
  const syncedSessionRef = React.useRef(sessionId)
  const [syncedSession, setSyncedSession] = React.useState(sessionId)
  React.useEffect(() => {
    const isOtherChat = syncedSessionRef.current !== sessionId
    syncedSessionRef.current = sessionId
    setSyncedSession(sessionId)
    if (inputValue === undefined) return
    const nextInputValue = coerceInputText(inputValue)
    if (isOtherChat || nextInputValue !== prevInputValueRef.current) {
      setInput(nextInputValue)
      prevInputValueRef.current = nextInputValue
    }
  }, [inputValue, sessionId])

  // Debounced sync to parent (saves draft without blocking typing)
  // 300 ms after the last key, and every 2 s of typing without a pause
  const [syncSave] = React.useState(() => createSettledSave(300, 2_000))
  const syncToParent = React.useCallback((value: string) => {
    if (!onInputChange) return
    if (hostComposer) {
      prevInputValueRef.current = value
      onInputChange(value)
      return
    }
    syncSave.touch(() => {
      onInputChange(value)
      prevInputValueRef.current = value
    })
  }, [onInputChange, syncSave, hostComposer])
  // Before the app saves the draft (App.tsx): the last words belong to it when the page is reloaded or closed
  React.useEffect(() => onPageLeaving(() => syncSave.flush(), { first: true }), [syncSave])

  // Sync immediately on unmount to preserve input across mode switches
  // Also cleanup any pending debounced sync
  const inputRef = React.useRef(input)
  // In sync with the state, but never back to an older text: a paint for something else may come between a dictated word and its own
  const drawnInputRef = React.useRef(input)
  if (drawnInputRef.current !== input) {
    drawnInputRef.current = input
    inputRef.current = input
  }

  React.useEffect(() => {
    return () => {
      // Cancel pending debounced sync
      syncSave.cancel()
      // Immediately sync current value to parent on unmount
      // This preserves input when switching to structured input (e.g., permission request)
      if (onInputChange && inputRef.current !== prevInputValueRef.current) {
        onInputChange(inputRef.current)
      }
    }
  }, [onInputChange, syncSave])

  // The chat this box is open on; `undefined` once the box is gone (for what arrives late: dictated words)
  const openSessionRef = React.useRef<string | null | undefined>(undefined)
  React.useLayoutEffect(() => {
    openSessionRef.current = sessionId ?? null
    return () => { openSessionRef.current = undefined }
  }, [sessionId])

  const [isDraggingOver, setIsDraggingOver] = React.useState(false)
  const [readingCount, setReadingCount] = React.useState(0)
  const setFilesOnTheWay = useSetAtom(filesOnTheWayAtom)
  const loadingCount = readingCount + (useAtomValue(filesOnTheWayAtom)[sessionId ?? ''] ?? 0)
  loadingCountRef.current = loadingCount
  const [sourceDropdownOpen, setSourceDropdownOpen] = React.useState(false)
  const [isFocused, setIsFocused] = React.useState(false)
  const [modelDropdownOpen, setModelDropdownOpen] = React.useState(false)

  const { autoCapitalisation, sendMessageKey, spellCheck } = useInputSettings()

  // Double-Esc interrupt: show warning overlay on first Esc, interrupt on second
  const { showEscapeOverlay } = useEscapeInterrupt()

  const dragCounterRef = React.useRef(0)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const contentScrollRef = React.useRef<HTMLDivElement>(null)
  const room = useInputRoom(containerRef, maxHeight === undefined)
  const shareOfPane = getComposerMaxHeight(room.height, 'freeform')
  const composerMaxHeight = maxHeight ?? (hostComposer ? composerOnPageMaxHeight(shareOfPane) : shareOfPane)
  // In a chat that scrolls as a whole only the text keeps to a height: composerTextMaxHeight
  const onlyTextIsLimited = maxHeight === undefined && room.scrolls
  const showsFolderNotices = composerFitsNotices(composerMaxHeight)
  const sourceButtonRef = React.useRef<HTMLButtonElement>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  // Merge refs for RichTextInput
  const internalInputRef = React.useRef<RichTextInputHandle>(null)
  const richInputRef = externalInputRef || internalInputRef

  // Track last caret position for focus restoration (e.g., after permission mode popover closes)
  const lastCaretPositionRef = React.useRef<number | null>(null)

  // Listen for craft:insert-text events: another part of the app puts text into the message box, below what the
  // person already wrote (the Browser panel's Send to chat, a recorded test, a part of a creation)
  React.useEffect(() => {
    const handleInsertText = (e: CustomEvent<{ text: string; sessionId?: string }>) => {
      const targetSessionId = e.detail?.sessionId
      if (!shouldHandleScopedInputEvent({ sessionId, isFocusedPanel, targetSessionId })) return

      const text = withInserted(inputRef.current, coerceInputText(e.detail?.text))
      setInput(text)
      syncToParent(text)
      // Focus the input after inserting
      setTimeout(() => {
        richInputRef.current?.focus()
        // Move cursor to end
        richInputRef.current?.setSelectionRange(text.length, text.length)
      }, 0)
    }

    window.addEventListener('craft:insert-text', handleInsertText as EventListener)
    return () => window.removeEventListener('craft:insert-text', handleInsertText as EventListener)
  }, [sessionId, isFocusedPanel, syncToParent, richInputRef])

  // Listen for craft:add-attachments events: files another part of the app puts into this
  // composer, such as the Browser panel's picked element or annotated picture (BRW-07)
  React.useEffect(() => {
    const handleAddAttachments = (e: CustomEvent<{ attachments: FileAttachment[]; sessionId?: string }>) => {
      const targetSessionId = e.detail?.sessionId
      if (!shouldHandleScopedInputEvent({ sessionId, isFocusedPanel, targetSessionId })) return
      const incoming = Array.isArray(e.detail?.attachments) ? e.detail.attachments : []
      const accepted = incoming.filter(attachment => !refuseUnsendableAttachment(attachment))
      if (accepted.length > 0) setAttachments(prev => [...prev, ...accepted])
    }
    window.addEventListener('craft:add-attachments', handleAddAttachments as EventListener)
    return () => window.removeEventListener('craft:add-attachments', handleAddAttachments as EventListener)
  }, [sessionId, isFocusedPanel, refuseUnsendableAttachment])

  const clearInputDraft = React.useCallback(() => {
    setInput('')
    syncSave.cancel()
    onInputChange?.('')
    prevInputValueRef.current = ''
  }, [onInputChange, syncSave])

  const handleToggleModelVision = useModelVisionToggle()
  const mayToggleVision = useMayToggleVision()

  const consumeInputDraftSnapshot = React.useCallback((): string => {
    const snapshot = input.trim()
    clearInputDraft()
    return snapshot
  }, [input, clearInputDraft])

  type PlanApprovalEventDetail = {
    sessionId?: string
    planPath?: string
    includeDraftInput?: boolean
    source?: string
  }

  // Listen for craft:approve-plan events (used by ResponseCard's Accept Plan button)
  // This disables safe mode AND submits the message in one action
  // Only process events for this session (sessionId must match)
  React.useEffect(() => {
    const handleApprovePlan = (e: CustomEvent<PlanApprovalEventDetail>) => {
      // Only handle if this event is for our session
      if (e.detail?.sessionId && e.detail.sessionId !== sessionId) {
        return
      }

      const shouldIncludeDraft = e.detail?.includeDraftInput !== false
      const draftInput = shouldIncludeDraft ? consumeInputDraftSnapshot() : ''
      const text = buildPlanApprovalMessage({
        planPath: e.detail?.planPath,
        draftInput,
      })

      // Leave Plan mode as Claude Code does: "Yes, and use auto mode" → Auto (the default),
      // "Yes, manually approve edits" → Manual. Only from Plan: another mode is the user's choice.
      if (permissionMode === 'safe') {
        onPermissionModeChange?.(planExecutionMode(previousPermissionMode, (e.detail as { execution?: 'auto' | 'manual' } | undefined)?.execution))
      }

      onSubmit(text, undefined)
    }

    window.addEventListener('craft:approve-plan', handleApprovePlan as EventListener)
    return () => window.removeEventListener('craft:approve-plan', handleApprovePlan as EventListener)
  }, [sessionId, permissionMode, previousPermissionMode, onPermissionModeChange, onSubmit, consumeInputDraftSnapshot])

  // Live completion and reload recovery share one persisted-state dispatcher.
  // Register its listener before the approval listener can send /compact.
  const processingRef = React.useRef(isProcessing)
  processingRef.current = isProcessing
  const requestPendingPlanRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    if (!sessionId) return
    const dispatcher = createPendingPlanDispatcher({
      isBusy: () => processingRef.current,
      load: () => window.electronAPI.getPendingPlanExecution(sessionId),
      claim: () => window.electronAPI.sessionCommand(sessionId, { type: 'markPendingPlanExecutionDispatched' }),
      submit: pending => onSubmit(buildPlanApprovalMessage({
        planPath: pending.planPath,
        draftInput: pending.draftInputSnapshot,
      }), undefined),
      clear: () => window.electronAPI.sessionCommand(sessionId, { type: 'clearPendingPlanExecution' }),
    })
    const request = () => {
      void dispatcher.request().catch(error => {
        const message = error instanceof Error ? error.message : String(error)
        // Not while the connection is down or the page is going away: the next mount or idle asks again
        if (!isConnectionLoss(error) && !/Connection closed|Client destroyed|Client disconnected|transport|socket/.test(message)) {
          console.error('[FreeFormInput] Failed to resume pending plan execution:', error)
        }
      })
    }
    const handleCompactionComplete = (event: Event) => {
      if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId) request()
    }
    requestPendingPlanRef.current = request
    window.addEventListener('craft:compaction-complete', handleCompactionComplete)
    request()
    return () => {
      window.removeEventListener('craft:compaction-complete', handleCompactionComplete)
      if (requestPendingPlanRef.current === request) requestPendingPlanRef.current = null
      dispatcher.dispose()
    }
  }, [sessionId, onSubmit])

  // Completion may be published while the host is finishing the current turn.
  // Its idle transition is a second wakeup, not a timing-based guess.
  React.useEffect(() => {
    if (!isProcessing) requestPendingPlanRef.current?.()
  }, [isProcessing, sessionId])

  React.useEffect(() => {
    if (!sessionId) return
    let preparing = false
    const handleApprovePlanWithCompact = async (event: CustomEvent<PlanApprovalEventDetail>) => {
      if (!shouldHandleScopedInputEvent({ sessionId, isFocusedPanel, targetSessionId: event.detail?.sessionId })) return
      if (preparing || processingRef.current) return
      preparing = true
      try {
        const draftInputSnapshot = event.detail?.includeDraftInput !== false ? consumeInputDraftSnapshot() : ''
        if (permissionMode === 'safe') onPermissionModeChange?.(planExecutionMode(previousPermissionMode))
        // Persist first. Only actual successful manual compaction changes this
        // readiness; failure/automatic compaction events never authorize a send.
        await window.electronAPI.sessionCommand(sessionId, {
          type: 'setPendingPlanExecution',
          planPath: event.detail?.planPath ?? '',
          draftInputSnapshot,
        })
        onSubmit('/compact', undefined)
      } catch (error) {
        console.error('[FreeFormInput] Failed to start plan compaction:', error)
      } finally {
        preparing = false
      }
    }
    window.addEventListener('craft:approve-plan-with-compact', handleApprovePlanWithCompact as unknown as EventListener)
    return () => window.removeEventListener('craft:approve-plan-with-compact', handleApprovePlanWithCompact as unknown as EventListener)
  }, [sessionId, isFocusedPanel, permissionMode, previousPermissionMode, onPermissionModeChange, onSubmit, consumeInputDraftSnapshot])

  // Listen for craft:focus-input events (restore focus after popover/dropdown closes)
  React.useEffect(() => {
    const handleFocusInput = (e: Event) => {
      const detail = (e as CustomEvent<{ sessionId?: string }>).detail
      const targetSessionId = detail?.sessionId
      if (!shouldHandleScopedInputEvent({ sessionId, isFocusedPanel, targetSessionId })) return

      if (targetSessionId) {
        clearPendingFocusForSession(targetSessionId)
      }
      if (openDialogHasFocus()) return

      richInputRef.current?.focus()
      // Restore caret position if saved, then clear it (one-shot)
      if (lastCaretPositionRef.current !== null) {
        richInputRef.current?.setSelectionRange(
          lastCaretPositionRef.current,
          lastCaretPositionRef.current
        )
        lastCaretPositionRef.current = null
      }
    }

    window.addEventListener('craft:focus-input', handleFocusInput)
    return () => window.removeEventListener('craft:focus-input', handleFocusInput)
  }, [sessionId, isFocusedPanel, richInputRef])

  // Recover queued focus requests after session switch/mount races.
  React.useEffect(() => {
    if (!consumePendingFocusForSession(sessionId)) return

    setTimeout(() => {
      richInputRef.current?.focus()
    }, 0)
  }, [sessionId, richInputRef])

  // What was written since this chat was asked for (typed-ahead.ts), once the box shows this chat's own text. It goes in
  // as if it was typed here: one step to undo, and a "/" or "@" opens its list
  const takeTypedAheadRef = React.useRef<(words: TypedAhead) => void>(() => {})
  const isInBox = React.useCallback(() => {
    const box = richInputRef.current?.element
    return box != null && box === document.activeElement
  }, [richInputRef])
  React.useEffect(() => takeTypedAhead(syncedSession, isInBox, words => takeTypedAheadRef.current(words)), [syncedSession, isInBox])

  // Get the next available number for a pasted file prefix (e.g., pasted-image-1, pasted-image-2)
  const getNextPastedNumber = (
    prefix: 'image' | 'text' | 'file',
    existingAttachments: FileAttachment[]
  ): number => {
    const pattern = new RegExp(`^pasted-${prefix}-(\\d+)\\.`)
    let maxNum = 0
    for (const att of existingAttachments) {
      const match = att.name.match(pattern)
      if (match) {
        maxNum = Math.max(maxNum, parseInt(match[1], 10))
      }
    }
    return maxNum + 1
  }

  // Listen for craft:paste-files events (for global paste when input not focused)
  React.useEffect(() => {
    const handlePasteFiles = async (e: CustomEvent<{ files: File[]; sessionId?: string }>) => {
      if (disabled) return

      const targetSessionId = e.detail?.sessionId
      if (!shouldHandleScopedInputEvent({ sessionId, isFocusedPanel, targetSessionId })) return

      const { files } = e.detail
      if (!files || files.length === 0) return

      setReadingCount(prev => prev + files.length)

      // Pre-assign sequential names using ref to avoid race conditions
      let nextImageNum = getNextPastedNumber('image', attachmentsRef.current)
      const fileNames: string[] = files.map(file => {
        if (!file.name || file.name === 'image.png' || file.name === 'image.jpg' || file.name === 'blob') {
          const ext = file.type.split('/')[1] || 'png'
          return `pasted-image-${nextImageNum++}.${ext}`
        }
        return file.name
      })

      for (let i = 0; i < files.length; i++) {
        await processFileAttachment(files[i]!, fileNames[i])
      }

      // Focus the input after adding attachments
      richInputRef.current?.focus()
    }

    window.addEventListener('craft:paste-files', handlePasteFiles as unknown as EventListener)
    return () => window.removeEventListener('craft:paste-files', handlePasteFiles as unknown as EventListener)
  }, [disabled, sessionId, isFocusedPanel, richInputRef, refuseUnsendableAttachment])

  // Build active commands list for slash command menu
  const activeCommands = React.useMemo(() => {
    const active: SlashCommandId[] = []
    // Add the currently active permission mode
    if (permissionMode) active.push(permissionMode)
    // …and the session's mode (MSH-04)
    if (onModeChange) active.push(`mode:${normalizeSessionModeSlug(modeSlug)}`)
    return active
  }, [permissionMode, onModeChange, modeSlug])

  // Handle slash command selection (mode/feature commands)
  // Custom agents (E9-7): the `/agent-id` commands (made and managed in Settings → Agents)
  const customAgents = useCustomAgents(onAgentChange ? workspaceId : null, workingDirectory)
  const customAgentList = React.useMemo(
    () => customAgents.commandAgents.filter(agent => agent.scope !== 'builtin'),
    [customAgents.commandAgents],
  )
  const slashAgents = React.useMemo((): SlashAgentItem[] => (onAgentChange ? customAgentList : []).map(agent => ({
    id: agent.id,
    name: agent.name,
    description: agent.description,
    ...(agent.icon ? { icon: agent.icon } : {}),
  })), [customAgentList, onAgentChange])
  const dispatchEditorCommand = useSetAtom(dispatchEditorCommandAtom)

  // The session's MCP prompts (MSH-10), read when the `/` menu opens or `/mcp__` is typed:
  // sources connect with the agent
  const [mcpPrompts, setMcpPrompts] = React.useState<McpPromptGroup[]>([])
  const mcpPromptsRef = React.useRef(mcpPrompts)
  mcpPromptsRef.current = mcpPrompts
  // A prompt whose arguments are being asked for (MCP-08)
  const [mcpArgsRequest, setMcpArgsRequest] = React.useState<McpPromptArgumentsRequest | null>(null)

  const handleSlashCommand = React.useCallback((commandId: SlashCommandId) => {
    // An MCP prompt with arguments (MCP-08): its command is typed, and its arguments asked for
    if (commandId.startsWith('mcp:')) {
      const rest = commandId.slice('mcp:'.length)
      const sourceSlug = rest.slice(0, rest.indexOf(':'))
      const promptName = rest.slice(rest.indexOf(':') + 1)
      const group = mcpPromptsRef.current.find(g => g.sourceSlug === sourceSlug)
      const prompt = group?.prompts.find(p => p.name === promptName)
      if (group && prompt?.arguments?.length) setMcpArgsRequest({ sourceSlug, sourceName: group.sourceName, prompt, values: {} })
      return
    }
    const slashAgentId = agentIdFromSlashCommand(commandId)
    const slashModeSlug = modeSlugFromSlashCommand(commandId)
    if (slashModeSlug) onModeChange?.(slashModeSlug)
    else if (slashAgentId) onAgentChange?.(slashAgentId)
    else if (isPermissionMode(commandId)) onPermissionModeChange?.(commandId)
    else if (commandId === 'compact' && !isProcessing) onSubmit('/compact', undefined)
  }, [onPermissionModeChange, isProcessing, onSubmit, onAgentChange, onModeChange])

  const hasWorkingFolder = !!workingDirectory && workingDirectory !== sessionFolderPath

  // Workspace trust (issue #15): until the session's folder is trusted, a banner offers to trust it.
  const { trusted: folderTrusted, setTrusted: setFolderTrusted } = useFolderTrusted(hasWorkingFolder ? workingDirectory : undefined)
  const { busy: trustingFolder, trust: trustFolder } = useTrustFolder(React.useCallback(() => setFolderTrusted(true), [setFolderTrusted]))
  const workflowsEnabled = useAtomValue(workflowsEnabledAtom)
  // Skills, plugin commands and steering files for the `/` menu (E8-6)
  const slashSources = useSlashMenuSources(workspaceId, workingDirectory, folderTrusted)
  // Project tools (PRJ-08): skills switched off for the session's project are not offered
  const projectTools = useSessionProjectTools(sessionId)
  // The session's mode: a skill limited to other modes (SKL-09) is not offered in `/` or `@`
  const sessionModeSlug = normalizeSessionModeSlug(modeSlug)
  const slashInvocations = React.useMemo(
    () => slashSources.invocations.filter(inv => inv.kind !== 'skill'
      || (isProjectToolOn(projectTools, 'skills', inv.skillSlug ?? inv.name) && isSkillAvailableInMode(inv.modeSlugs, sessionModeSlug))),
    [slashSources.invocations, projectTools, sessionModeSlug],
  )
  // The session's modes as `/slug` commands (MSH-04), where the composer can switch them
  const modeText = useModeText()
  // Custom modes and changed built-in texts (MSH-05): Global and this folder's .nexgilemodes
  const { customModes } = useCustomModes(onModeChange ? workspaceId : null, workingDirectory)
  // Next Mode / Previous Mode act on the focused composer (the mode button they belonged to is gone)
  const listedSessionModes = useListedModes(customModes)
  useModeShortcuts(listedSessionModes, sessionModeSlug, onModeChange, isFocusedPanel && !disabled)
  const slashSessionModes = React.useMemo<SlashModeItem[]>(
    () => (onModeChange ? listedSessionModes.map(mode => ({ slug: mode.slug, name: modeText.name(mode), description: modeText.description(mode) })) : []),
    // modeText is rebuilt each render; its output only changes with the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onModeChange, listedSessionModes, t],
  )
  const inlineSlash = useInlineSlashCommand({
    inputRef: richInputRef,
    sessionModes: slashSessionModes,
    onSelectCommand: handleSlashCommand,
    activeCommands,
    workflowsEnabled,
    agents: slashAgents,
    invocations: slashInvocations,
    steering: slashSources.steering,
    // Editor commands (MSH-09) run in a session's chat page
    editorCommands: !!sessionId,
    mcpPrompts,
  })
  const slashMenuOpen = inlineSlash.isOpen
  // Typing a prompt's command reads the list too, so Send can check its arguments (MCP-08)
  // …and so does any `/word` being typed: a search with no match yet closes the menu, and the
  // prompts it is waiting for must still arrive (`/mcp` before the list came back)
  const typingMcpPrompt = input.trimStart().startsWith('/mcp__') || /^\/\S*$/.test(input.trimStart())
  React.useEffect(() => {
    if (!(slashMenuOpen || typingMcpPrompt) || !sessionId || !window.electronAPI?.sessionCommand) return
    let cancelled = false
    window.electronAPI.sessionCommand(sessionId, { type: 'editorCommand', request: { kind: 'mcpPrompts' } })
      .then((groups) => {
        if (cancelled) return
        setMcpPrompts(current => JSON.stringify(current) === JSON.stringify(groups) ? current : groups)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [slashMenuOpen, typingMcpPrompt, sessionId])

  // The `/` menu re-reads the agent folders when it opens (they are read on demand, not watched):
  // a folder trusted meanwhile, or an agent made in Settings → Agents, is offered at once
  const refreshCustomAgents = customAgents.refresh
  React.useEffect(() => {
    if (slashMenuOpen) void refreshCustomAgents()
  }, [slashMenuOpen, refreshCustomAgents])

  // Handle mention selection (sources, skills, files)
  const handleMentionSelect = React.useCallback((item: MentionItem) => {
    // For sources: enable the source immediately
    if (item.type === 'source' && item.source && onSourcesChange) {
      const slug = item.source.config.slug
      if (!optimisticSourceSlugs.includes(slug)) {
        const newSlugs = [...optimisticSourceSlugs, slug]
        setOptimisticSourceSlugs(newSlugs)
        onSourcesChange(newSlugs)
      }
    }

    // Files via @ mention in text are sufficient context for the agent.
    // Skills also don't need special handling beyond text insertion.
  }, [optimisticSourceSlugs, onSourcesChange])

  // Skills switched Off in Settings → Skills (SKL-05), or limited to other modes (SKL-09), are not
  // offered as mentions
  const offeredSkills = React.useMemo(
    () => skills.filter(skill => skill.overrideState !== 'off' && isSkillAvailableInMode(skill.metadata.modeSlugs, sessionModeSlug)),
    [skills, sessionModeSlug],
  )

  // The specs of the chat's repository (CWK-1): the line over the box, and work items and specs in the `@` menu
  const coworkSpecs = useCoworkSpecs(workspaceId, sessionId, workingDirectory, folderTrusted)

  // What the company map has for the words after `@` (USE-1)
  const findInMap = useMapSearch()

  // Inline mention hook (for skills, sources, files, specs and the map)
  const inlineMention = useInlineMention({
    inputRef: richInputRef,
    skills: offeredSkills,
    sources,
    basePath: workingDirectory,
    onSelect: handleMentionSelect,
    // Use workspace slug (not UUID) for SDK skill qualification
    workspaceId: workspaceSlug,
    findSpecs: coworkSpecs.find,
    findInMap,
    isMapFirst: sessionModeSlug === DATA_MODE_SLUG,
  })

  // Inline label menu hook (for #labels)
  const handleLabelSelect = React.useCallback((labelId: string) => {
    onLabelAdd?.(labelId)
  }, [onLabelAdd])

  // `#` context providers: the active project's specs (KR-63) → [spec:<name>] mentions,
  // then its steering files (KR-61) → [steering:<name>], plus [steering:*] for the list of all
  const { specs } = useAtomValue(specsAtom)
  const { result: steeringList, reload: reloadSteeringList } = useSteeringList(workspaceId, workingDirectory)
  const contextItems = React.useMemo((): InlineContextItem[] => {
    const specItems: InlineContextItem[] = specs.map(spec => ({
      type: 'spec' as const,
      id: spec.name,
      label: spec.name,
      description: spec.description,
      icon: <ClipboardList className="size-4" />,
      kindLabel: t('chat.contextMenu.spec'),
    }))
    const steeringFiles = (steeringList?.files ?? []).filter(f => !f.overridden)
    const steeringItems: InlineContextItem[] = steeringFiles.map(file => ({
      type: 'steering' as const,
      id: file.name,
      label: file.name,
      description: file.description,
      icon: <Compass className="size-4" />,
      kindLabel: t('chat.contextMenu.steering'),
    }))
    if (steeringItems.length > 0) {
      steeringItems.push({
        type: 'steering' as const,
        id: '*',
        label: t('chat.contextMenu.allSteering'),
        icon: <Compass className="size-4" />,
        kindLabel: t('chat.contextMenu.steering'),
      })
    }
    return [...specItems, ...steeringItems]
  }, [specs, steeringList, t])

  const inlineLabel = useInlineLabelMenu({
    inputRef: richInputRef,
    labels,
    sessionLabels,
    onSelect: handleLabelSelect,
    sessionStatuses,
    activeStateId: currentSessionStatus,
  })

  // `#` context providers read the session's project folder, if it has one: live status in the
  // # menu (`#codebase` index), and argument suggestions while typing after a token.
  const contextComposerState = React.useMemo(
    () => ({ sessionId, workingDirectory: hasWorkingFolder ? workingDirectory : undefined }),
    [sessionId, hasWorkingFolder, workingDirectory],
  )
  const contextProviderStatuses = useContextProviderStatuses(contextComposerState, inlineLabel.isOpen)
  const contextArgument = useContextArgumentMenu({ inputRef: richInputRef, ...contextComposerState })

  // Steering files can change on disk without a broadcast (e.g. edited in another tool):
  // refresh the list each time the `#` menu opens so it offers the current files
  React.useEffect(() => {
    if (inlineLabel.isOpen) void reloadSteeringList()
  }, [inlineLabel.isOpen, reloadSteeringList])

  // "Add New Label" handler: cleans up the #trigger text and opens a controlled
  // EditPopover so the user can describe the label before the agent creates it.
  const [addLabelPopoverOpen, setAddLabelPopoverOpen] = React.useState(false)
  const [addLabelPrefill, setAddLabelPrefill] = React.useState('')
  const handleAddLabel = React.useCallback((prefill: string) => {
    if (!workspaceRootPath) return

    // Remove the #trigger text from input
    const cleaned = inlineLabel.handleSelect('')
    setInput(cleaned)
    syncToParent(cleaned)
    inlineLabel.close()

    // Store the prefill text (e.g., "Test" from "#Test") to pre-fill the popover
    // Format: "Add new label {prefill}" so user can just press enter or modify
    setAddLabelPrefill(prefill ? t('labels.addNewLabel', { prefill }) : '')

    // Open the EditPopover for label creation
    setAddLabelPopoverOpen(true)
  }, [workspaceRootPath, inlineLabel, syncToParent, t])

  // Memoize the add-label config so the EditPopover doesn't recreate on every render
  const addLabelEditConfig = React.useMemo(() => {
    if (!workspaceRootPath) return null
    return getEditConfig('add-label', workspaceRootPath)
  }, [workspaceRootPath])

  // Report height changes to parent (for external animation sync)
  React.useLayoutEffect(() => {
    if (!onHeightChange || !containerRef.current) return

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        onHeightChange(entry.contentRect.height)
      }
    })

    observer.observe(containerRef.current)
    return () => observer.disconnect()
    // Observed anew when it opens again: a message that fails at once closes and opens the box within one frame, and an observer that saw no other
    // size says nothing. The box stayed 44px high then, and hid the text that it had given back
  }, [onHeightChange, isCollapsedInCompact])

  // In compact mode, immediately report collapsed height when the input is
  // collapsed during processing. This ensures smooth animation timing.
  // When the user expands (or processing ends), the ResizeObserver takes
  // over and reports the actual rendered height.
  React.useEffect(() => {
    if (!onHeightChange) return
    if (isCollapsedInCompact) {
      // Collapsed state - only bottom bar visible (~44px)
      onHeightChange(44)
    }
  }, [isCollapsedInCompact, onHeightChange])

  // Check if running in Electron environment (has electronAPI)
  const hasElectronAPI = typeof window !== 'undefined' && !!window.electronAPI

  // Shared helper: read a File, add as attachment, decrement loading count
  const processFileAttachment = async (file: File, overrideName?: string) => {
    if (hostComposer) {
      hostComposer.onFile(file)
      setReadingCount(prev => prev - 1)
      return
    }
    const add = (attachment: FileAttachment) => {
      // at once: the next file of this pick asks what there is already
      attachmentsRef.current = [...attachmentsRef.current, attachment]
      setAttachments(prev => [...prev, attachment])
    }
    try {
      // The photo of a telephone that is too large for one message is made smaller instead of refused
      const photo = await photoThatFits(file, maxAttachmentBytes(maxMessageBytesRef.current), { bytes: MAX_SENT_IMAGE_BYTES, side: 8000 })
      const name = overrideName || photo.name
      if (!fitsInMessage(photo, attachmentsRef.current, maxMessageBytesRef.current) && await uploadFile(photo, name, add)) return
      await takeFile(photo, name, {
        refuse: refuseUnsendableAttachment,
        read: readFileAsAttachment,
        add,
        unreadable: name => toast.error(t('toast.attachmentUnreadable', { name }), { description: t('toast.attachmentUnreadableDescription') }),
      })
    } finally {
      setReadingCount(prev => prev - 1)
    }
  }

  /** A file that is too large for the message goes to the workspace in parts, and the message names it. False where there is no such way. */
  const uploadFile = async (file: File, name: string, add: (attachment: FileAttachment) => void): Promise<boolean> => {
    if (!window.electronAPI?.uploadLargeFile) return false
    const chat = sessionId ?? ''
    setReadingCount(prev => prev - 1)
    setFilesOnTheWay(files => withFilesOnTheWay(files, chat, 1))
    try {
      const path = await window.electronAPI.uploadLargeFile(file)
      if (path) {
        const attachment: FileAttachment = { ...kindOfPicked(file, name), path, name, size: file.size }
        // It belongs to the chat that it was chosen for, also when another one is open by now
        if (sessionId) window.dispatchEvent(new CustomEvent('craft:attach-to-chat', { detail: { sessionId, attachments: [attachment] } }))
        else add(attachment)
      }
      return path !== undefined
    } finally {
      setFilesOnTheWay(files => withFilesOnTheWay(files, chat, -1))
      setReadingCount(prev => prev + 1)
    }
  }

  // File attachment handlers
  const handleAttachClick = () => {
    if (disabled) return
    fileInputRef.current?.click()
  }

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    const fileList = Array.from(files)
    setReadingCount(prev => prev + fileList.length)

    for (const file of fileList) {
      await processFileAttachment(file)
    }

    // Reset input so re-selecting the same file triggers onChange again
    e.target.value = ''
  }

  const handleRemoveAttachment = (index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index))
  }

  // Drag and drop handlers
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current++
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingOver(true)
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current--
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  // Helper to read a File using FileReader API
  const readFileAsAttachment = async (file: File, overrideName?: string): Promise<FileAttachment | null> => {
    // Capture the absolute OS path at attach time. Works for <input type="file"> and
    // OS drag-drop; returns null for clipboard paste and web-drag (no disk origin).
    // When null, the draft layer falls back to persisting content inline (Track C).
    const realPath = hasElectronAPI ? window.electronAPI.getFilePath?.(file) ?? null : null

    return new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = async () => {
        const result = reader.result as ArrayBuffer
        // Chunked base64 encoding — btoa + reduce fails on large files (>1MB)
        // due to O(n²) string concatenation and browser string-length limits
        const bytes = new Uint8Array(result)
        let binary = ''
        const chunkSize = 8192
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.length)))
        }
        const base64 = btoa(binary)

        const fileName = overrideName || file.name
        const { type, mimeType } = kindOfPicked(file, fileName)

        // For text files, decode the ArrayBuffer as UTF-8 text
        let text: string | undefined
        if (type === 'text') {
          text = new TextDecoder('utf-8').decode(new Uint8Array(result))
        }

        let thumbnailBase64: string | undefined
        if (hasElectronAPI) {
          try {
            const thumb = await window.electronAPI.generateThumbnail(base64, mimeType)
            if (thumb) thumbnailBase64 = thumb
          } catch {
            // Thumbnail generation is optional, continue without it
          }
        }
        // No thumbnail from the app (another server, or a format it could not read): draw one
        // here from whatever Chromium can decode, so the tile shows the picture, not an icon
        if (!thumbnailBase64 && type === 'image') {
          thumbnailBase64 = await renderImageThumbnail(file) ?? undefined
        }

        resolve({
          type,
          path: realPath ?? fileName,
          name: fileName,
          mimeType,
          base64,
          text,
          size: file.size,
          thumbnailBase64,
        })
      }
      reader.onerror = () => resolve(null)
      reader.readAsArrayBuffer(file)
    })
  }

  // Clipboard paste handler for files/images
  const handlePaste = async (e: React.ClipboardEvent) => {
    if (disabled) return

    const files = copiedFiles(e.clipboardData)
    if (files.length === 0) return

    // We have files to process - prevent default text paste behavior
    e.preventDefault()

    setReadingCount(prev => prev + files.length)

    // Pre-assign sequential names using ref to avoid race conditions
    let nextImageNum = getNextPastedNumber('image', attachmentsRef.current)
    const fileNames: string[] = files.map(file => {
      if (!file.name || file.name === 'image.png' || file.name === 'image.jpg' || file.name === 'blob') {
        const ext = file.type.split('/')[1] || 'png'
        return `pasted-image-${nextImageNum++}.${ext}`
      }
      return file.name
    })

    for (let i = 0; i < files.length; i++) {
      await processFileAttachment(files[i], fileNames[i])
    }
  }

  // Text pastes go in as usual; a console snippet also gets a "Run in background" offer
  const handleTextPaste = React.useCallback((text: string) => {
    const command = consoleSnippetCommand(text)
    if (command) onConsoleSnippetPaste?.({ command, text })
  }, [onConsoleSnippetPaste])

  // Handle long text paste - convert to file attachment
  const handleLongTextPaste = React.useCallback((text: string) => {
    const nextNum = getNextPastedNumber('text', attachmentsRef.current)
    const fileName = `pasted-text-${nextNum}.txt`
    const attachment: FileAttachment = {
      type: 'text',
      path: fileName,
      name: fileName,
      mimeType: 'text/plain',
      text: text,
      size: new Blob([text]).size,
    }
    if (refuseUnsendableAttachment(attachment)) return
    setAttachments(prev => [...prev, attachment])
    // Focus input after adding attachment
    richInputRef.current?.focus()
  }, [refuseUnsendableAttachment])

  takeTypedAheadRef.current = ({ text, caret, files, longTexts, focused }) => {
    const box = richInputRef.current
    // Who is in this box already may have written on here: that stays behind the words
    const since = !focused && isInBox() ? box!.getCaretOffset() : 0
    if (focused) box?.focus()
    if (box && isInBox()) {
      const start = since > 0 ? 0 : inputRef.current.length
      const end = start + (since > 0 ? text.length + since : caret)
      box.setSelectionRange(start, start)
      if (text) document.execCommand('insertText', false, text)
      if (box.getCaretOffset() !== end) box.setSelectionRange(end, end)
    } else if (text) {
      const whole = withInserted(inputRef.current, text)
      setInput(whole)
      syncToParent(whole)
    }
    longTexts.forEach(handleLongTextPaste)
    if (files.length > 0) window.dispatchEvent(new CustomEvent('craft:paste-files', { detail: { files, sessionId } }))
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current = 0
    setIsDraggingOver(false)
    if (disabled) return

    const files = Array.from(e.dataTransfer.files)
    setReadingCount(prev => prev + files.length)

    for (const file of files) {
      await processFileAttachment(file)
    }
  }

  // Submit message - backend handles queueing and interruption
  // `/schedule …` (COW-02) opens the new scheduled task form instead of sending a message
  const jotaiStore = useStore()
  const setPromptSuggestionState = useSetAtom(promptSuggestionsAtom)
  // ↑ / ↓ message history (as in Claude Code): where the box is in the chat's sent messages
  const promptHistoryRef = React.useRef<PromptHistoryState>(NOT_BROWSING)
  React.useEffect(() => { promptHistoryRef.current = NOT_BROWSING }, [sessionId])
  const maySchedule = useRoleAllows('automations:createSchedule')
  const [scheduleDraft, setScheduleDraft] = React.useState<ScheduleDraft | null>(null)
  const [scheduleProject, setScheduleProject] = React.useState<{ id: string; name: string } | undefined>(undefined)

  /** Send the box's text, or `textOverride` in its place (a next-message guess sent with Enter) */
  const submitMessage = React.useCallback((textOverride?: string) => {
    // The lines of a hint's form that nobody filled in stay here (EVR-6)
    const text = withoutEmptyFormLines(textOverride ?? input)
    const hasContent = text.trim() || attachments.length > 0 || followUpItems.length > 0 || (!!sessionId && getPendingContexts(sessionId).length > 0)
    if (!hasContent || disabled) return false

    // Tutorial may disable sending to guide user through specific steps
    if (disableSend) return false

    if (!isEveryFileThere()) return false

    // Too much to send in one message: say so and keep the draft (the send would drop the connection)
    const sizeProblem = checkAttachmentSizes(attachments.filter(isInMessage), maxMessageBytesRef.current)
    if (sizeProblem) {
      showAttachmentSizeProblem(sizeProblem)
      return false
    }

    // `/schedule [when] [what]` (COW-02): the new scheduled task form, filled from the text and
    // the conversation; inside a project the task belongs to it. Nothing is sent to the agent.
    const scheduleCommand = attachments.length === 0 && workspaceId ? parseSlashCommandText(text.trim()) : null
    if (scheduleCommand && scheduleCommand.name.toLowerCase() === 'schedule') {
      if (!maySchedule) {
        toast.error(t('cloud.schedules.ownerOnly'))
        return false
      }
      const meta = sessionId ? jotaiStore.get(sessionMetaMapAtom).get(sessionId) : undefined
      const session = sessionId ? jotaiStore.get(sessionAtomFamily(sessionId)) : null
      const userMessages = (session?.messages ?? []).filter(m => m.role === 'user').map(m => m.content)
      const project = meta?.projectId ? jotaiStore.get(projectsAtom).find(p => p.config.id === meta.projectId) : undefined
      setScheduleProject(project && !project.config.archivedAt ? { id: project.config.id, name: project.config.name } : undefined)
      setScheduleDraft(buildScheduleDraft(scheduleCommand.args, { title: meta?.name, userMessages }, new Date(hostNow())))
      setInput('')
      syncSave.cancel()
      onInputChange?.('')
      prevInputValueRef.current = ''
      return true
    }

    // Editor commands (MSH-09: `/btw`, `/context`, `/memory`, `/goal`, `/batch`, `/import`, `/spec`,
    // `/migrate-to-skills`) are caught here, before the session's queue and the agent: they open a
    // pane or a card and are never sent as a message
    const editorCommand = sessionId ? parseEditorCommand(text) : null
    // `/goal <condition>` is sent as a message, as in Claude Code: the agent sets the goal and starts
    // on it at once, the condition being its task. `/goal` alone and `/goal clear` open the card.
    const goalToSend = editorCommand?.id === 'goal' && editorCommand.action === 'set' ? editorCommand.condition : null
    if (goalToSend !== null && goalToSend.length > GOAL_CONDITION_MAX_CHARS) {
      toast.error(t('editorCommands.goal.tooLong', { length: goalToSend.length.toLocaleString(shownLocale()), limit: GOAL_CONDITION_MAX_CHARS.toLocaleString(shownLocale()) }))
      return false
    }
    if (editorCommand && sessionId && goalToSend === null) {
      dispatchEditorCommand({ sessionId, command: editorCommand })
      setInput('')
      syncSave.cancel()
      onInputChange?.('')
      prevInputValueRef.current = ''
      return true
    }

    // An MCP prompt sent without a required argument (MCP-08): ask for it; the draft stays
    const mcpMissing = sessionId ? mcpPromptMissingArguments(text.trim(), mcpPrompts) : null
    if (mcpMissing) {
      setMcpArgsRequest({ sourceSlug: mcpMissing.group.sourceSlug, sourceName: mcpMissing.group.sourceName, prompt: mcpMissing.prompt, values: mcpMissing.values })
      return false
    }

    // `/agent-id` on its own selects that agent (KR-49); with a message after it the server
    // selects the agent and sends the rest
    const agentCommand = /^\/([a-z0-9][a-z0-9_-]*)$/.exec(text.trim())
    if (agentCommand && attachments.length === 0 && onAgentChange && customAgentList.some(a => a.id === agentCommand[1])) {
      onAgentChange(agentCommand[1]!)
      setInput('')
      syncSave.cancel()
      onInputChange?.('')
      prevInputValueRef.current = ''
      return true
    }

    // Parse all @mentions (skills, sources, folders)
    const skillSlugs = skills.map(s => s.slug)
    const sourceSlugs = sources.map(s => s.config.slug)
    const mentions = parseMentions(text, skillSlugs, sourceSlugs)

    // Enable any mentioned sources that aren't already enabled
    if (mentions.sources.length > 0 && onSourcesChange) {
      const newSlugs = [...new Set([...optimisticSourceSlugs, ...mentions.sources])]
      if (newSlugs.length > optimisticSourceSlugs.length) {
        setOptimisticSourceSlugs(newSlugs)
        onSourcesChange(newSlugs)
      }
    }

    const attachmentSnapshot = attachments

    // A reply: the send takes it from here, and the bar goes with the words
    const replyTo = sessionId ? jotaiStore.get(replyDraftsAtom)[sessionId] : undefined
    if (sessionId && replyTo) {
      handOffReply(sessionId, replyTo)
      jotaiStore.set(replyDraftsAtom, drafts => withReplyDraft(drafts, sessionId, null))
    }

    onSubmit(
      text.trim(),
      attachmentSnapshot.length > 0 ? attachmentSnapshot : undefined,
      mentions.skills.length > 0 ? mentions.skills : undefined
    )
    // The next-message guess was for the reply before this message
    if (sessionId) setPromptSuggestionState(state => withoutPromptSuggestion(state, sessionId))
    // ↑ starts again from the newest message, this one
    promptHistoryRef.current = NOT_BROWSING
    setInput('')
    setAttachments([])
    // Clear draft immediately (cancel any pending debounced sync)
    syncSave.cancel()
    onInputChange?.('')
    onAttachmentsChange?.([])
    prevInputValueRef.current = ''

    // Restore focus after state updates
    requestAnimationFrame(() => {
      richInputRef.current?.focus()
    })

    return true
  }, [input, attachments, followUpItems, disabled, disableSend, onInputChange, onAttachmentsChange, onSubmit, skills, sources, optimisticSourceSlugs, onSourcesChange, onWorkingDirectoryChange, showAttachmentSizeProblem, onAgentChange, customAgentList, workspaceId, sessionId, jotaiStore, dispatchEditorCommand, mcpPrompts, setPromptSuggestionState, maySchedule, t, syncSave])

  // Run an MCP prompt with the arguments its dialog asked for (MCP-08): the host gets its messages
  const runMcpPromptWithArguments = React.useCallback((values: Record<string, string>) => {
    const request = mcpArgsRequest
    setMcpArgsRequest(null)
    if (!request || disabled || disableSend) return
    const text = buildMcpPromptCommandText(request.sourceSlug, request.prompt.name, values, request.prompt.arguments)
    onSubmit(text, attachments.length > 0 ? attachments : undefined)
    setInput('')
    setAttachments([])
    syncSave.cancel()
    onInputChange?.('')
    onAttachmentsChange?.([])
    prevInputValueRef.current = ''
    requestAnimationFrame(() => richInputRef.current?.focus())
  }, [mcpArgsRequest, disabled, disableSend, onSubmit, attachments, onInputChange, onAttachmentsChange, richInputRef, syncSave])

  // Listen for craft:submit-input events (simulate pressing the Send button)
  React.useEffect(() => {
    const handleSubmitInput = (e: CustomEvent<{ sessionId?: string }>) => {
      const targetSessionId = e.detail?.sessionId
      if (!shouldHandleScopedInputEvent({ sessionId, isFocusedPanel, targetSessionId })) return
      submitMessage()
    }

    window.addEventListener('craft:submit-input', handleSubmitInput as EventListener)
    return () => window.removeEventListener('craft:submit-input', handleSubmitInput as EventListener)
  }, [sessionId, isFocusedPanel, submitMessage])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    submitMessage()
  }

  const handleStop = (silent = false) => {
    onStop?.(silent)
  }

  // Reply to a message: the bar above the box, until sent or cancelled (X or Esc)
  const replyDraft = useAtomValue(replyDraftsAtom)[sessionId ?? '']
  const setReplyDrafts = useSetAtom(replyDraftsAtom)
  const cancelReply = React.useCallback(() => {
    if (sessionId) setReplyDrafts(drafts => withReplyDraft(drafts, sessionId, null))
  }, [sessionId, setReplyDrafts])

  // Messages queued with Ctrl+Enter for after the running turn (as in Claude Code): kept per chat
  // outside the box, sent by the turn's `complete` (App), put back in the box by a Stop
  const queuedState = useAtomValue(queuedMessagesAtom)
  const setQueuedState = useSetAtom(queuedMessagesAtom)
  const queuedMessages = sessionId ? queuedState[sessionId] ?? [] : []

  const clearComposer = React.useCallback(() => {
    promptHistoryRef.current = NOT_BROWSING
    setInput('')
    setAttachments([])
    syncSave.cancel()
    onInputChange?.('')
    onAttachmentsChange?.([])
    prevInputValueRef.current = ''
    requestAnimationFrame(() => richInputRef.current?.focus())
  }, [onInputChange, onAttachmentsChange, richInputRef, syncSave])

  /** Ctrl+Enter while the agent works: hold the message until the turn completes */
  const queueMessage = React.useCallback((): boolean => {
    const text = input.trim()
    if (!sessionId || (!text && attachments.length === 0) || disabled || disableSend) return false
    // Commands act at once (they open cards or run before the agent): send them as Enter does
    if (text.startsWith('/')) return submitMessage()
    if (!isEveryFileThere()) return false
    const sizeProblem = checkAttachmentSizes(attachments.filter(isInMessage), maxMessageBytesRef.current)
    if (sizeProblem) {
      showAttachmentSizeProblem(sizeProblem)
      return false
    }
    const mentions = parseMentions(text, skills.map(s => s.slug), sources.map(s => s.config.slug))
    const item: QueuedMessage = {
      id: `queued-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(mentions.skills.length > 0 ? { skills: mentions.skills } : {}),
      ...(replyDraft ? { replyTo: replyDraft } : {}),
    }
    setQueuedState(state => enqueueMessage(state, sessionId, item))
    if (replyDraft) setReplyDrafts(drafts => withReplyDraft(drafts, sessionId, null))
    clearComposer()
    return true
  }, [input, attachments, sessionId, disabled, disableSend, submitMessage, showAttachmentSizeProblem, skills, sources, setQueuedState, clearComposer, replyDraft, setReplyDrafts])

  const handleQueuedSendNow = React.useCallback((item: QueuedMessage) => {
    if (!sessionId) return
    setQueuedState(state => withoutQueuedMessage(state, sessionId, item.id))
    if (item.replyTo) handOffReply(sessionId, item.replyTo)
    onSubmit(item.text, item.attachments, item.skills)
  }, [sessionId, setQueuedState, onSubmit])

  const handleQueuedEdit = React.useCallback((item: QueuedMessage) => {
    if (!sessionId) return
    setQueuedState(state => withoutQueuedMessage(state, sessionId, item.id))
    const current = inputRef.current.trimEnd()
    const text = current ? `${current}\n\n${item.text}` : item.text
    setInput(text)
    syncToParent(text)
    if (item.attachments?.length) setAttachments(prev => [...prev, ...item.attachments!])
    if (item.replyTo) setReplyDrafts(drafts => withReplyDraft(drafts, sessionId, item.replyTo!))
    requestAnimationFrame(() => richInputRef.current?.focus())
  }, [sessionId, setQueuedState, syncToParent, richInputRef, setReplyDrafts])

  const queueNowRef = React.useRef({ sessionId, isProcessing, edit: handleQueuedEdit })
  queueNowRef.current = { sessionId, isProcessing, edit: handleQueuedEdit }
  const handleQueuedRemove = React.useCallback((item: QueuedMessage, index: number) => {
    if (!sessionId) return
    setQueuedState(state => withoutQueuedMessage(state, sessionId, item.id))
    toastWithUndo(t('chatInput.queue.removed'), () => {
      const now = queueNowRef.current
      // The turn it waited for is over: into the box, where it is sent when the person says so
      if (now.sessionId === sessionId && !now.isProcessing) now.edit(item)
      else setQueuedState(state => withQueuedMessageBack(state, sessionId, item, index))
    }, { id: `queued:${item.id}` })
  }, [sessionId, setQueuedState, t])

  // Suggest next message (Settings → Input), as Claude Code does: after a reply the empty box shows
  // a grey guess at the next message. Tab puts it in the box to edit; Enter sends it as it is.
  const promptSuggestionState = useAtomValue(promptSuggestionsAtom)
  const shownSuggestion = sessionId && isFocusedPanel
    ? visiblePromptSuggestion(promptSuggestionState[sessionId], {
      input,
      hasAttachments: attachments.length > 0 || loadingCount > 0 || followUpItems.length > 0,
      isProcessing,
      disabled: !!disabled || !!disableSend,
    })
    : undefined

  /** Put `text` in the box in place of what it holds, the caret at its end (a guess taken with Tab, a history step) */
  const replaceBoxText = React.useCallback((text: string) => {
    setInput(text)
    syncToParent(text)
    setTimeout(() => {
      richInputRef.current?.focus()
      richInputRef.current?.setSelectionRange(text.length, text.length)
    }, 0)
  }, [syncToParent, richInputRef])

  /** Where the caret sits in the box, for ↑ / ↓ history: its offset and, when measurable, its line */
  const measureCaretLine = (): CaretLinePosition => {
    const handle = richInputRef.current
    const el = handle?.element
    const caret = Math.min(handle?.getCaretOffset() ?? input.length, input.length)
    if (!handle || !el) return { text: input, caret }
    const rect = handle.getCaretRect()
    if (!rect || rect.height === 0) return { text: input, caret }
    const box = el.getBoundingClientRect()
    const style = window.getComputedStyle(el)
    const caretTop = rect.top - box.top + el.scrollTop
    return {
      text: input,
      caret,
      caretTop,
      caretBottom: caretTop + rect.height,
      lineHeight: rect.height,
      contentTop: parseFloat(style.paddingTop) || 0,
      contentBottom: el.scrollHeight - (parseFloat(style.paddingBottom) || 0),
    }
  }

  // While the agent works the box says what Enter does now, as Claude Code's does
  const queueKeyLabel = sendMessageKey === 'enter'
    ? (isMac ? '⌘Enter' : `${ctrlKeyName()}+Enter`)
    : (isMac ? '⌘⇧Enter' : `${ctrlKeyName()}+Shift+Enter`)
  const workingPlaceholder = isProcessing && sessionId && !compactMode && isFocusedPanel
    ? (sendMessageKey === 'enter'
      ? t('chatInput.placeholder.whileWorking', { queue: queueKeyLabel })
      : t('chatInput.placeholder.whileWorkingCmd', { send: isMac ? '⌘Enter' : `${ctrlKeyName()}+Enter`, queue: queueKeyLabel }))
    : undefined

  const dictationRef = React.useRef<ComposerDictation | null>(null)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    // During IME composition, ESC should cancel composition, not trigger app/menu ESC behavior.
    if (e.key === 'Escape' && e.nativeEvent.isComposing) {
      return
    }

    // Don't submit when mention menu is open AND has visible content
    if (inlineMention.isOpen) {
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // These keys are handled by the InlineMentionMenu component
        if (inlineMention.hasResults) return
        // The files are still searched: Enter neither sends half a mention nor breaks the line
        if (inlineMention.isSearching) {
          e.preventDefault()
          return
        }
        // "No results": nothing to choose, so the keys do what they do without a menu
        if (!e.nativeEvent.isComposing) inlineMention.close()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        inlineMention.close()
        return
      }
    }

    // Don't submit when slash command menu is open - let it handle the Enter key
    if (inlineSlash.isOpen) {
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // These keys are handled by the InlineSlashCommand component
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        inlineSlash.close()
        return
      }
    }

    // Don't submit when the context argument picker (`#codebase parseMen`) is showing suggestions
    if (contextArgument.isOpen) {
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        contextArgument.close()
        return
      }
    }

    // Don't submit when label menu is open - let it handle navigation keys
    if (inlineLabel.isOpen) {
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        inlineLabel.close()
        return
      }
    }

    // A next-message guess in the empty box: Tab puts it in the box (Shift+Tab keeps cycling modes)
    if (shownSuggestion && e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      replaceBoxText(shownSuggestion)
      return
    }
    // ...and the send key sends it as it is
    const sendOrSendSuggestion = () => (shownSuggestion ? submitMessage(shownSuggestion) : submitMessage())

    // Plain Arrow Up with no draft content cancels the running turn and recalls
    // its prompt through ChatDisplay.handleStop. The pure guard deliberately
    // treats whitespace, attachments, loading files, and follow-up chips as draft
    // content so normal editing is never hijacked.
    if (shouldRecallPromptOnArrowUp({
      key: e.key,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      isComposing: e.nativeEvent.isComposing,
      isProcessing,
      input,
      attachmentCount: attachments.length,
      loadingAttachmentCount: loadingCount,
      followUpItemCount: followUpItems.length,
      inlineMenuOpen: inlineMention.isOpen || inlineSlash.isOpen || inlineLabel.isOpen || contextArgument.isOpen,
      disabled,
      disableSend,
    })) {
      e.preventDefault()
      handleStop()
      return
    }

    // Message history, as in Claude Code: ↑ on the box's first line shows the message sent before,
    // ↓ on its last line a newer one, and past the newest what the box held before (the draft)
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && sessionId && !disabled
        && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) {
      const direction = e.key === 'ArrowUp' ? 'older' : 'newer'
      const state = promptHistoryRef.current
      const unchanged = state.index >= 0 && input === state.shown
      if (unchanged || caretOnEdgeLine(direction === 'older' ? 'first' : 'last', measureCaretLine())) {
        const messages = jotaiStore.get(sessionAtomFamily(sessionId))?.messages ?? []
        const step = stepPromptHistory(sentPromptHistory(messages), state, direction, input)
        if (step) {
          e.preventDefault()
          promptHistoryRef.current = step.state
          replaceBoxText(step.text)
          return
        }
      }
    }

    // While somebody dictates, the send key ends that; nothing is sent that they have not read
    if (dictationRef.current?.onKey(e, e.key === 'Enter' && (sendMessageKey === 'enter' ? !e.shiftKey : e.metaKey || e.ctrlKey))) return

    // Skip submission during IME composition - user is confirming composed characters, not sending
    // Handle send key based on user preference:
    // - 'enter': Enter sends (Shift+Enter for newline)
    // - 'cmd-enter': ⌘/Ctrl+Enter sends (Enter for newline)
    if (sendMessageKey === 'enter') {
      // Enter sends, Shift+Enter adds newline
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        sendOrSendSuggestion()
      }
      // Cmd/Ctrl+Enter sends too; while the agent works it queues the message for after the turn
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
        e.preventDefault()
        if (isProcessing && sessionId) queueMessage()
        else sendOrSendSuggestion()
      }
    } else {
      // cmd-enter mode: ⌘/Ctrl+Enter sends, plain Enter adds newline; with Shift while the agent
      // works, it queues
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
        e.preventDefault()
        if (e.shiftKey && isProcessing && sessionId) queueMessage()
        else sendOrSendSuggestion()
      }
      // Plain Enter is allowed to pass through (adds newline)
    }
    // Esc cancels a reply first (the box keeps focus and its words)
    if (e.key === 'Escape' && replyDraft && !hasOpenOverlay()) {
      e.preventDefault()
      e.stopPropagation()
      cancelReply()
      return
    }
    if (e.key === 'Escape') {
      // Skip blur if a popover/overlay is open — let the overlay handle ESC instead.
      // This prevents the input from consuming ESC when focus gets pulled back here
      // while a popover is still visible (portal DOM isolation means the event won't
      // reach the popover's DismissableLayer otherwise).
      if (!hasOpenOverlay()) {
        richInputRef.current?.blur()
      }
    }
  }

  // Handle input changes from RichTextInput
  const handleInputChange = React.useCallback((value: string) => {
    const nextValue = coerceInputText(value)
    // Get previous input value before updating state
    const prevValue = inputRef.current

    setInput(nextValue)
    syncToParent(nextValue) // Debounced sync to parent for draft persistence

    // Sync source selection when mentions are removed from input
    if (onSourcesChange) {
      const sourceSlugs = sources.map(s => s.config.slug)

      // Parse mentions from previous and current input
      const prevMentions = parseMentions(prevValue, [], sourceSlugs)
      const currMentions = parseMentions(nextValue, [], sourceSlugs)

      // Remove sources that were mentioned before but not anymore
      const removedSources = prevMentions.sources.filter(slug => !currMentions.sources.includes(slug))
      if (removedSources.length > 0) {
        const newSlugs = optimisticSourceSlugs.filter(slug => !removedSources.includes(slug))
        setOptimisticSourceSlugs(newSlugs)
        onSourcesChange(newSlugs)
      }
    }
  }, [syncToParent, sources, optimisticSourceSlugs, onSourcesChange])

  // Handle input with cursor position (for menu detection)
  const handleRichInput = React.useCallback((value: string, cursorPosition: number) => {
    const nextValue = coerceInputText(value)

    // Update inline slash command state
    inlineSlash.handleInputChange(nextValue, cursorPosition)

    // Update inline mention state (for @mentions - skills, sources, folders)
    inlineMention.handleInputChange(nextValue, cursorPosition)

    // Update inline label state (for #labels)
    inlineLabel.handleInputChange(nextValue, cursorPosition)

    // Update the context argument picker (`#codebase parseMen`)
    contextArgument.handleInputChange(nextValue, cursorPosition)

    // Auto-capitalize first letter (but not for slash commands, @mentions, or #labels)
    // Only if autoCapitalisation setting is enabled
    if (autoCapitalisation && nextValue.length > 0 && nextValue.charAt(0) !== '/' && nextValue.charAt(0) !== '@' && nextValue.charAt(0) !== '#') {
      const capitalizedFirst = nextValue.charAt(0).toUpperCase()
      if (capitalizedFirst !== nextValue.charAt(0)) {
        const newValue = capitalizedFirst + nextValue.slice(1)
        // Set cursor position BEFORE state update so it's used when useEffect syncs the value
        richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
        setInput(newValue)
        syncToParent(newValue)
      }
    }
  }, [inlineSlash, inlineMention, inlineLabel, contextArgument, syncToParent, autoCapitalisation])

  // Handle inline slash command selection (removes the /command text)
  const handleInlineSlashCommandSelect = React.useCallback((commandId: SlashCommandId) => {
    const newValue = inlineSlash.handleSelectCommand(commandId)
    const cursor = inlineSlash.lastSelectCursor()
    // Caret after what the command typed (`/skill-name `), so the arguments follow it. Set it
    // BEFORE the state update so the value sync places it there at once: the composer keeps
    // focus while an entry is clicked, and keys typed before a deferred move would land at the
    // old caret and then be split by it.
    richInputRef.current?.setSelectionRange(cursor, cursor)
    setInput(newValue)
    syncToParent(newValue)
    setTimeout(() => {
      if (document.activeElement?.getAttribute('contenteditable') === 'true') return
      // A dialog the command opened (an MCP prompt's arguments, MCP-08) keeps the focus
      if (document.activeElement?.closest('[role="dialog"]')) return
      richInputRef.current?.focus()
      richInputRef.current?.setSelectionRange(cursor, cursor)
    }, 0)
  }, [inlineSlash, syncToParent])

  // Handle inline mention selection (inserts appropriate mention text)
  const handleInlineMentionSelect = React.useCallback((item: MentionItem) => {
    const { value: newValue, cursorPosition } = inlineMention.handleSelect(item)
    // Caret after the badge BEFORE the state update, so keys typed right after the pick follow it
    richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    setInput(newValue)
    syncToParent(newValue)
    setTimeout(() => {
      // A caret that is in the message box already may have moved on with keys typed meanwhile
      if (document.activeElement?.getAttribute('contenteditable') === 'true') return
      richInputRef.current?.focus()
      richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    }, 0)
  }, [inlineMention, syncToParent])

  // Handle inline label selection (removes the #label text from input)
  const handleInlineLabelSelect = React.useCallback((labelId: string) => {
    const newValue = inlineLabel.handleSelect(labelId)
    setInput(newValue)
    syncToParent(newValue)
    richInputRef.current?.focus()
  }, [inlineLabel, syncToParent])

  // Handle a context item from the # menu (e.g. a spec): insert its mention badge
  const handleInlineContextItemSelect = React.useCallback((item: InlineContextItem) => {
    const { value: newValue, cursorPosition } = inlineLabel.handleSelectContext(item)
    // Caret after the badge BEFORE the state update, so keys typed right after the pick follow it
    richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    setInput(newValue)
    syncToParent(newValue)
    setTimeout(() => {
      if (document.activeElement?.getAttribute('contenteditable') === 'true') return
      // A dialog the command opened (an MCP prompt's arguments, MCP-08) keeps the focus
      if (document.activeElement?.closest('[role="dialog"]')) return
      richInputRef.current?.focus()
      richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    }, 0)
  }, [inlineLabel, syncToParent])

  // Handle inline state selection from # menu (removes #text, changes session state)
  const handleInlineStateSelect = React.useCallback((stateId: string) => {
    const newValue = inlineLabel.handleSelect('')
    setInput(newValue)
    syncToParent(newValue)
    if (sessionId) {
      onSessionStatusChange?.(sessionId, stateId)
    }
    richInputRef.current?.focus()
  }, [inlineLabel, syncToParent, sessionId, onSessionStatusChange])

  // `#code`, `#current`, `#codebase`… context providers offered at the top of the # menu
  const contextProviderItems = React.useMemo(
    () => contextMenuItems(listContextProviders(), contextProviderStatuses, (key, values) => t(key, values)),
    [t, contextProviderStatuses],
  )
  const handleInlineContextSelect = React.useCallback(async (providerId: string) => {
    const provider = listContextProviders().find(p => p.id === providerId)
    // A provider with a picker (#folder) asks for its argument first; cancelling inserts the bare token.
    let argument: string | null = null
    if (provider?.pickArgument) {
      try {
        argument = await provider.pickArgument()
      } catch {
        argument = null
      }
    }
    const token = `#${provider?.insertText ?? providerId}`
    const quoted = argument ? (/\s/.test(argument) ? ` "${argument}"` : ` ${argument}`) : ''
    const { value, cursorPosition } = inlineLabel.replaceTrigger(`${token}${quoted} `)
    setInput(value)
    syncToParent(value)
    // Set the caret before the value syncs into the editor (same event), not a tick later:
    // keys typed right after picking the item then land after the token, not inside it
    richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    richInputRef.current?.focus()
  }, [inlineLabel, syncToParent, richInputRef])

  // A suggestion picked in the argument picker replaces what was typed after the token
  const handleContextArgumentSelect = React.useCallback((argument: string) => {
    const { value, cursorPosition } = contextArgument.handleSelect(argument)
    // Caret after the argument BEFORE the state update, so keys typed right after the pick follow it
    richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    setInput(value)
    syncToParent(value)
    setTimeout(() => {
      if (document.activeElement?.getAttribute('contenteditable') === 'true') return
      // A dialog the command opened (an MCP prompt's arguments, MCP-08) keeps the focus
      if (document.activeElement?.closest('[role="dialog"]')) return
      richInputRef.current?.focus()
      richInputRef.current?.setSelectionRange(cursorPosition, cursorPosition)
    }, 0)
  }, [contextArgument, syncToParent, richInputRef])

  const followUpLayoutKey = React.useMemo(
    () => followUpItems.map(item => [
      item.id,
      item.index ?? '',
      item.noteLabel,
      item.selectedText,
      item.color ?? '',
    ].join('::')).join('|'),
    [followUpItems]
  )
  const previousFollowUpLayoutKeyRef = React.useRef<string | null>(null)
  const [animateFollowUpLayout, setAnimateFollowUpLayout] = React.useState(false)

  React.useEffect(() => {
    const previous = previousFollowUpLayoutKeyRef.current
    previousFollowUpLayoutKeyRef.current = followUpLayoutKey

    if (previous == null || previous === followUpLayoutKey) return

    setAnimateFollowUpLayout(true)
    const timer = window.setTimeout(() => {
      setAnimateFollowUpLayout(false)
    }, 220)

    return () => window.clearTimeout(timer)
  }, [followUpLayoutKey])

  const hasContent = input.trim() || attachments.length > 0 || followUpItems.length > 0

  // Pre-flight image-support check: warn when staged images would be silently
  // stripped by Pi SDK because the active custom-endpoint model is text-only.
  // Gate on pi_compat — built-in catalogs (anthropic/pi) are owned by the SDK
  // and we can't repair them from the UI here.
  const hasStagedImages = attachments.some(a => a.type === 'image' || a.mimeType?.startsWith('image/'))
  const showVisionWarning =
    hasStagedImages
    && !!effectiveConnectionDetails
    && isCompatProvider(effectiveConnectionDetails.providerType)
    // Auto sends a message with images to a model that reads them, when the connection has one
    && !(isAuto
      ? availableModels.some(m => modelSupportsImages(effectiveConnectionDetails, typeof m === 'string' ? m : m.id))
      : modelSupportsImages(effectiveConnectionDetails, currentModel))
  const contextDisplay = getContextDisplay(contextStatus, getModelContextWindow(capabilityModel))
  const contextLabels = getContextDisplayLabels(contextDisplay, t)

  React.useLayoutEffect(() => {
    if (contentScrollRef.current) scrollFocusedCaretIntoView(contentScrollRef.current)
  }, [composerMaxHeight, attachments, followUpItems, showVisionWarning, isCollapsedInCompact])

  // EVR-6: the form of a hint, below what was written; the caret goes to its first line
  const handleHintInsert = (text: string, caret: number) => {
    // At once and not with a timer: the button is gone by then, and on a slow computer what is typed next comes before the timer and is lost
    flushSync(() => {
      setInput(text)
      syncToParent(text)
    })
    richInputRef.current?.focus()
    richInputRef.current?.setSelectionRange(caret, caret)
  }
  /** Opens the choice of the folder, which the chip in the row below keeps. */
  const folderToChoose = React.useMemo(() => ({
    kind: 'folder' as const,
    choose: () => containerRef.current?.querySelector<HTMLElement>('[data-composer-folder] button')?.click(),
  }), [])

  const handleToggleSourceSlug = (slug: string) => {
    const isEnabled = optimisticSourceSlugs.includes(slug)
    const newSlugs = isEnabled
      ? optimisticSourceSlugs.filter(currentSlug => currentSlug !== slug)
      : [...optimisticSourceSlugs, slug]
    setOptimisticSourceSlugs(newSlugs)
    onSourcesChange?.(newSlugs)
  }

  // Desktop composer: the card holds "+", the draft and Send; the controls (sources, folder,
  // coding, model, mode, context) sit on a row below it, outside the card. Compact keeps the
  // controls inside the card.
  const detachedToolbar = unstyled && (!compactMode || !!hostComposer)

  const attachButton = (
    <IconButton
      aria-label={attachments.length > 0
        ? `${t("chat.attachFiles")}, ${t("chat.filesCount", { count: attachments.length })}`
        : t("chat.attachFiles")
      }
      tooltip={t("chat.attachFilesTooltip")}
      icon={detachedToolbar ? <Plus /> : <Paperclip />}
      onClick={handleAttachClick}
      disabled={disabled}
      className="input-toolbar-btn"
    />
  )

  // Voice input: the transcript joins what is already typed, then the caret goes to its end. Words whose chat was
  // left while they were transcribed go into that chat's draft, never into the box of the chat that is open now.
  const handleVoiceText = (spoken: string) => {
    if (openSessionRef.current !== (sessionId ?? null)) {
      if (!sessionId || !appShellCtx) return
      const draft = withDictation(coerceInputText(appShellCtx.getDraft(sessionId)), spoken)
      appShellCtx.onInputChange(sessionId, draft)
      window.dispatchEvent(new CustomEvent('craft:restore-input', { detail: { sessionId, text: draft } }))
      return
    }
    const text = withDictation(inputRef.current, spoken)
    setInput(text)
    syncToParent(text)
    setTimeout(() => {
      richInputRef.current?.focus()
      richInputRef.current?.setSelectionRange(text.length, text.length)
    }, 0)
  }

  const submitRef = React.useRef(submitMessage)
  submitRef.current = submitMessage
  const dictationHost = useDictationHost(hostComposer?.dictation)
  const dictation = useComposerDictation({
    host: dictationHost,
    chatId: sessionId,
    folder: workingDirectory,
    box: richInputRef,
    text: input,
    textRef: inputRef,
    isOpenOn: (chatId) => openSessionRef.current === (chatId ?? null),
    onText: (text) => {
      inputRef.current = text
      setInput(text)
      syncToParent(text)
    },
    changeDraft: (chatId, change) => {
      if (!appShellCtx) return
      const draft = change(coerceInputText(appShellCtx.getDraft(chatId)))
      appShellCtx.onInputChange(chatId, draft)
      window.dispatchEvent(new CustomEvent('craft:restore-input', { detail: { sessionId: chatId, text: draft } }))
    },
    onSend: () => submitRef.current(inputRef.current),
    disabled,
  })
  dictationRef.current = dictation
  // What the microphone opens stands under the words: in a chat that scrolls as a whole that is below the window, and nobody would see that it asks
  const dictationRowRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (room.scrolls) dictationRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [dictation.phase, room])

  const sendButton = (
    <div className={cn('flex items-center gap-1', compactMode && 'pointer-coarse:gap-0', isCollapsedInCompact && 'pointer-coarse:[&>[data-voice=idle]]:hidden')}>
      {dictation.mic ?? <VoiceInputButton key={sessionId ?? 'none'} onText={handleVoiceText} disabled={disabled} isFocusedPanel={isFocusedPanel} sessionId={sessionId} />}
      <SendButton
        isProcessing={isProcessing}
        disabled={!hasContent || disabled || disableSend}
        onStop={() => handleStop(false)}
      />
    </div>
  )

  return (
    // The chat's agent as a data attribute: the composer has no agent picker that shows it
    <form onSubmit={handleSubmit} data-composer-agent={agentId || 'default'} data-composer-mode={sessionModeSlug}>
      <div
        ref={containerRef}
        data-own-dictation={dictationHost ? '' : undefined}
        className={cn(
          // Own the panel query boundary: standalone/playground composers must collapse chips
          // at the input's width too, not depend on an AppShell ancestor being present.
          '@container/panel flex flex-col min-h-0 transition-colors',
          // Clipped and not hidden where the chat scrolls as a whole: what is sticky in the box keeps to the window then
          onlyTextIsLimited ? 'overflow-clip' : 'overflow-hidden',
          detachedToolbar && 'px-0.5 pt-0.5',
          // Container styling - only when not wrapped by InputContainer
          !unstyled && cn('rounded-2xl', COMPOSER_SURFACE, COMPOSER_LIFT),
          // Drop target: inset focus ring + accent tint (never clipped by the card)
          isDraggingOver && 'ring-2 ring-inset ring-focus bg-accent-tint'
        )}
        style={onlyTextIsLimited ? undefined : { maxHeight: composerMaxHeight }}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {/* Inline Slash Command Autocomplete */}
        <InlineSlashCommand
          open={inlineSlash.isOpen}
          onOpenChange={(open) => !open && inlineSlash.close()}
          sections={inlineSlash.sections}
          activeCommands={activeCommands}
          onSelectCommand={handleInlineSlashCommandSelect}
          filter={inlineSlash.filter}
          position={inlineSlash.position}
        />

        {/* Inline Mention Autocomplete (skills, sources, files) */}
        <InlineMentionMenu
          open={inlineMention.isOpen}
          onOpenChange={(open) => !open && inlineMention.close()}
          sections={inlineMention.sections}
          onSelect={handleInlineMentionSelect}
          filter={inlineMention.filter}
          position={inlineMention.position}
          workspaceId={workspaceId}
          isSearching={inlineMention.isSearching}
          withSpecs={!!coworkSpecs.find}
          withMap={!!findInMap}
        />

        {/* Inline Label & State Autocomplete (#labels / #states) */}
        <InlineLabelMenu
          open={inlineLabel.isOpen}
          onOpenChange={(open) => !open && inlineLabel.close()}
          items={inlineLabel.items}
          onSelect={handleInlineLabelSelect}
          onAddLabel={handleAddLabel}
          filter={inlineLabel.filter}
          position={inlineLabel.position}
          states={inlineLabel.states}
          activeStateId={inlineLabel.activeStateId}
          onSelectState={handleInlineStateSelect}
          contextProviders={contextProviderItems}
          contextItems={contextItems}
          onSelectContextItem={handleInlineContextItemSelect}
          onSelectContext={handleInlineContextSelect}
        />

        {/* Suggestions while typing after a token, e.g. symbols for `#codebase parseMen` */}
        <InlineContextArgumentMenu
          open={contextArgument.isOpen}
          providerId={contextArgument.providerId}
          items={contextArgument.items}
          position={contextArgument.position}
          onSelect={handleContextArgumentSelect}
          onClose={contextArgument.close}
        />

        {/* Controlled EditPopover for "Add New Label" — opens when user selects
            the option from the # menu with no matches.
            Spread the full config so optional fields like `inlineExecution`,
            `displayLabel`, and `displayLabelKey` reach the popover. The previous
            cherry-pick dropped `inlineExecution: true`, which made the popover
            fall back to the same-window deep-link path; that worked inside
            Electron but launched the desktop app from the WebUI via `nexgilecode://`.
            Match the AppShell pattern (which already uses spread). */}
        {addLabelEditConfig && (
          <EditPopover
            trigger={<span aria-hidden="true" className="absolute top-0 left-0 w-0 h-0 overflow-hidden" />}
            open={addLabelPopoverOpen}
            onOpenChange={setAddLabelPopoverOpen}
            {...addLabelEditConfig}
            defaultValue={addLabelPrefill}
            secondaryAction={workspaceRootPath ? {
              label: t('appShell.editFile'),
              filePath: `${workspaceRootPath}/labels/config.json`,
            } : undefined}
            side="top"
            align="start"
          />
        )}

        {/* Notices the person acts on (trust this folder, review its hooks) sit just above the
            message box, outside it, as in the project chat (on desktop; compact keeps them at the
            top of its box) */}
        {showsFolderNotices && hasWorkingFolder && workingDirectory && !folderTrusted && (
          <FolderTrustBanner
            folder={workingDirectory}
            onTrust={folder => void trustFolder(folder)}
            chatId={sessionId}
            workspaceId={workspaceId}
            onTrusted={() => setFolderTrusted(true)}
            onAnswered={() => requestAnimationFrame(() => richInputRef.current?.focus())}
            busy={trustingFolder}
            className={detachedToolbar ? 'mb-2' : 'mx-1.5 mt-1.5'}
          />
        )}
        {/* A cloud workspace without an AI connection: a chat needs one (WEB-06) */}
        {!hostComposer && <NoConnectionNotice className={detachedToolbar ? 'mb-2' : 'mx-1.5 mt-1.5'} />}
        {/* Project hooks run only once approved (MSH-15) */}
        {showsFolderNotices && workspaceId && folderTrusted && (
          <HookReviewBanner
            workspaceId={workspaceId}
            workingDirectory={workingDirectory}
            className={detachedToolbar ? 'mb-2' : 'mx-1.5 mt-1.5'}
          />
        )}

        {showsFolderNotices && workspaceId && (
          <CoworkSpecsLine specs={coworkSpecs.specs} workspaceId={workspaceId} onSwitch={coworkSpecs.switchOn} className={detachedToolbar ? 'mb-2' : 'mx-1.5 mt-1.5'} />
        )}

        {/* Desktop: one raised card — "+" · draft · Send (attach and Send keep to the last line) */}
        <div
          className={detachedToolbar
            ? cn(COMPOSER_CARD, isFocusedPanel && COMPOSER_LIFT, dictation.bar && 'grid grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_minmax(0,auto)]')
            : 'contents'}
          data-message-box={detachedToolbar ? '' : undefined}
        >
        {detachedToolbar && <div className={COMPOSER_CARD_EDGE}>{attachButton}</div>}
        {/* The desktop scroller spans through the action column to the card edge. */}
        <div ref={contentScrollRef} className={cn("min-h-0 overflow-y-auto overscroll-contain", detachedToolbar && "min-w-0 flex-1 rounded-r-2xl")} data-composer-content
          style={onlyTextIsLimited ? { maxHeight: composerTextMaxHeight(composerMaxHeight) } : undefined}>
        <div className={detachedToolbar ? "flex items-end gap-1" : "contents"}>
        <div className={detachedToolbar ? "min-w-0 flex-1" : "contents"}>
        {/* Pre-flight image-support warning — only for pi_compat connections
            where the renderer can both detect text-only models and offer to
            flip the per-model supportsImages override on the spot. */}
        {showVisionWarning && effectiveConnectionDetails && (
          <ImageSupportWarningBanner
            modelName={isAuto ? stripPiPrefixForDisplay(capabilityModel) : currentModelDisplayName}
            onEnable={mayToggleVision(effectiveConnectionDetails) ? () => handleToggleModelVision(effectiveConnectionDetails.slug, capabilityModel, true) : undefined}
          />
        )}

        {/* Messages queued with Ctrl+Enter for after the running turn */}
        <QueuedMessages items={queuedMessages} onSendNow={handleQueuedSendNow} onEdit={handleQueuedEdit} onRemove={handleQueuedRemove} />

        {/* Attachment Preview */}
        <AttachmentPreview
          attachments={attachments}
          onRemove={handleRemoveAttachment}
          disabled={disabled}
          loadingCount={loadingCount}
        />

        {/* Replying to a message: who, its words on one line, X to cancel */}
        {replyDraft && (
          <div className="px-2.5 pt-2.5">
            <ReplyComposerBar replyTo={replyDraft} onCancel={cancelReply} />
          </div>
        )}

        {/* Follow-up context chips */}
        <FollowUpChips
          items={followUpItems}
          animateLayout={animateFollowUpLayout}
          onItemClick={onFollowUpClick}
          onIndexClick={onFollowUpIndexClick}
        />

        {/* The chat's own agent; editor selections and other context attached with Cmd/Ctrl+L */}
        <ChatContextChips
          sessionId={sessionId}
          agent={slashAgents.find(agent => agent.id === agentId)}
          onRemoveAgent={onAgentChange ? () => onAgentChange(null) : undefined}
        />

        {/* Rich Text Input with inline mention badges */}
        {/* In compact mode, hide input while the agent is processing — until the
            user clicks / hovers the collapsed bar to expand it back. */}
        {!isCollapsedInCompact && (
        <RichTextInput
          ref={richInputRef}
          value={input}
          onChange={handleInputChange}
          onInput={handleRichInput}
          onKeyDown={handleKeyDown}
          enterKeyHint={sendMessageKey === 'enter' ? 'send' : 'enter'}
          onPaste={handlePaste}
          onLongTextPaste={handleLongTextPaste}
          onTextPaste={handleTextPaste}
          onFocus={() => { setIsFocused(true); onFocusChange?.(true) }}
          onBlur={() => {
            // Save caret position before losing focus (for restoration via craft:focus-input)
            lastCaretPositionRef.current = richInputRef.current?.selectionStart ?? null
            setIsFocused(false)
            onFocusChange?.(false)
          }}
          pending={dictation.pending}
          placeholder={dictation.placeholder ?? workingPlaceholder ?? shownSuggestion ?? effectivePlaceholder}
          disabled={disabled}
          skills={skills}
          sources={sources}
          // For the icons in its badges, which the server reads by the workspace's id (not by its slug)
          workspaceId={workspaceId}
          // Copy type (15/24; 16/26 in compact so iOS never zooms), placeholder in tertiary.
          // Desktop: one line at every width; a rotating tip longer than the box ends in "…"
          // (it used to reserve two lines below 640px, so opening the plan panel made the box grow).
          className={cn(
            detachedToolbar ? 'px-1.5 pt-3.5 pb-3.5' : 'px-3.5 pt-3.5 pb-3.5',
            compactMode ? 'text-copy-lg min-h-[80px]' : 'text-copy',
          )}
          placeholderClassName={compactMode ? undefined : 'truncate'}
          style={{ lineHeight: compactMode ? 'var(--lh-copy-lg)' : 'var(--lh-copy)' }}
          data-tutorial="chat-input"
          spellCheck={spellCheck}
        />
        )}

        </div>
        {/* While somebody dictates, Stop and Send stand in the bar under the words */}
        {detachedToolbar && !dictation.isOn && <div className={cn(COMPOSER_CARD_EDGE, "sticky bottom-0 pr-1.5")}>{sendButton}</div>}
        </div>
        </div>
        {/* In a low window it scrolls, or the whole chat does: what it asks is higher than the box may be, and its buttons stay in sight */}
        {dictation.bar && <div ref={dictationRowRef} className={cn('col-span-2 min-h-0 min-w-0 shrink', !onlyTextIsLimited && 'overflow-y-auto overscroll-contain')} data-composer-dictation="">{dictation.bar}</div>}
        </div>

        {/* EVR-6: what a first message leaves out. Not in the box that edits a setting (compact, without its
            own model picker), and not for an agent of its own, which may do something else than code. */}
        {isEmptySession && (hostComposer || workspaceId) && (
          <ChatPromptHint
            key={sessionId ?? 'none'}
            text={input}
            isWanted={!isProcessing && !disabled && (!compactMode || enableCompactModelPicker) && (!agentId || agentId === 'default')}
            isOn={hostComposer ? !!hostComposer.promptHints?.isOn : undefined}
            code={hostComposer ? hostComposer.promptHints?.code : onWorkingDirectoryChange && !hasWorkingFolder ? folderToChoose : undefined}
            files={attachments.length + (hostComposer?.promptHints?.files ?? 0)}
            box={containerRef}
            onInsert={handleHintInsert}
            onFocusBox={() => richInputRef.current?.focus()}
            className={detachedToolbar ? 'px-1.5' : 'px-3.5'}
          />
        )}
        {/* WIS-6: what this person wants to say in a first message */}
        {isEmptySession && !hostComposer && <OwnAsks workspaceId={workspaceId} isWanted={!isProcessing && !disabled && (!compactMode || enableCompactModelPicker)} className={detachedToolbar ? 'px-1.5' : 'px-3.5'} />}

        {/* Bottom Row: Controls - never shrinks into the scrolling draft region. */}
        <div className={cn("relative shrink-0", dictation.isOn && !detachedToolbar && "hidden")} data-composer-actions data-composer-detached={detachedToolbar ? "" : undefined}>
          {/* Status slot overlay - escape interrupt (highest priority), browser status, etc. */}
          <ToolbarStatusSlot
            showEscapeOverlay={isProcessing && showEscapeOverlay}
            sessionId={sessionId}
          />

          {/* Toolbar (mockup `.cx-bar`): attach · sources · folder · spacer · mode · model · context · send */}
          {/* The first icon's glyph lines up with the draft text (card-pad, 14px): 28px desktop
              buttons pad 6px, 36px compact ones 10px, so the row insets 8px / 4px. */}
          {/* Under the card the row ends at the edge of the box that grows with the draft and cuts off what reaches out
              of it: pb-1 keeps the focus rings whole (ChatInputZone has that much less below the box). */}
          {/* A finger's buttons are 44px: seven of them fill the box of a phone 360px wide without gaps. While the agent
              works and the text is folded away, the folder, the sources and the microphone wait with it (EVR-2). */}
          <div className={cn("@container/composer-toolbar", detachedToolbar ? cn(COMPOSER_TOOLBAR_ROW, "pb-1") : "flex items-center gap-1 pb-1.5", !detachedToolbar && (compactMode ? "px-1 pointer-coarse:gap-0" : "px-2"), isCollapsedInCompact && "pt-1.5")}>
          {/* Hidden file input for attach button (shared by compact and desktop) */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleFileInputChange}
          />

          {hostComposer ? hostComposer.toolbar : <>
          {/* Left: attach, sources (always icon-only), working folder. Compact, and desktop boxes
              under 26rem, show the chips icon-only (their names stay in tooltips/aria-labels) so the
              model keeps its name; side panes (a thread's chat, ~28-32rem) keep the names as the main
              chat does, a long folder name truncating. Desktop keeps the three icons (96px) while the
              row still leaves 11rem for mode · model · context · Send; in a narrower row that floor
              gives way so Send is never pushed out. A toolbar under 28rem drops the placeholder first
              ("Work in a folder": nothing chosen yet), so the chips that carry a choice keep their
              names. When the row is short of room the folder's name gives way first (shrink-[10])
              and the model keeps its name. overflow-hidden is safe — popovers/drawers portal, and the
              4px inset keeps focus rings visible inside it. On a phone with letters of twice the size they have a row of their own. */}
          <div className={cn(
            "flex items-center gap-1",
            compactMode
              ? cn("shrink-0 pointer-coarse:gap-0 [&_[data-badge-label]]:hidden", isCollapsedInCompact && "pointer-coarse:[&>[data-composer-folder],&>[data-composer-sources]]:hidden")
              : "-m-1 min-w-[clamp(0px,calc(100%-10.5rem),6.5rem)] max-[16rem]:w-full shrink-[10] overflow-hidden p-1 @max-[28rem]/composer-toolbar:[&_[data-badge-placeholder]]:hidden @max-[26rem]/panel:[&_[data-badge-label]]:hidden"
          )}>
          {!detachedToolbar && attachButton}

          {/* Source selector chip - only show if onSourcesChange is provided */}
          {onSourcesChange && (
            <span className="contents" data-composer-sources=""><ComposerSourcesChip
              compact={compactMode}
              sources={sources}
              selectedSlugs={optimisticSourceSlugs}
              onToggleSlug={handleToggleSourceSlug}
              open={sourceDropdownOpen}
              setOpen={setSourceDropdownOpen}
              isEmptySession={isEmptySession}
              disabled={disabled}
              buttonRef={sourceButtonRef}
            /></span>
          )}

          {/* Working directory chip */}
          {onWorkingDirectoryChange && <span className="contents" data-composer-folder="">{compactMode ? (
            <CompactWorkingDirectorySelector
              workingDirectory={workingDirectory}
              onWorkingDirectoryChange={onWorkingDirectoryChange}
              sessionFolderPath={sessionFolderPath}
              isEmptySession={false}
              workspaceId={workspaceId}
            />
          ) : (
            <WorkingDirectoryBadge
              workingDirectory={workingDirectory}
              onWorkingDirectoryChange={onWorkingDirectoryChange}
              sessionFolderPath={sessionFolderPath}
              isEmptySession={isEmptySession}
              workspaceId={workspaceId}
              sessionId={sessionId}
            />
          )}</span>}

          {/* No Coding chip here: Coding mode is chosen for new chats in Settings → Workspace
              ("Start new sessions in Coding mode"), since a chat's instructions and tools are fixed
              once it starts. */}

          {/* No mode button here either: modes are chosen with `/` (its "Modes" section) or the
              Next / Previous Mode shortcuts, the chat header shows the current one, and Settings →
              Modes lists mode files with problems. The form carries the mode as data-composer-mode. */}

          {/* No agent picker here: Spec, Bug Fix and Quick Spec are the modes of the same names
              (/spec, /bugfix, /quick-spec), custom agents are /agent-name commands, and agents are
              made and the default for new chats chosen in Settings → Agents. */}
          <McpPromptArgumentsDialog
            request={mcpArgsRequest}
            onCancel={() => {
              setMcpArgsRequest(null)
              requestAnimationFrame(() => richInputRef.current?.focus())
            }}
            onRun={runMcpPromptWithArguments}
          />
          {workspaceId && (
            <ScheduleTaskDialog
              draft={scheduleDraft}
              onClose={() => setScheduleDraft(null)}
              workspaceId={workspaceId}
              project={scheduleProject}
              mayUseAuto={enabledModes.includes('guarded')}
            />
          )}

          {/* Crafty chip — only in the session Crafty sends to (macOS) */}
          <CraftyComposerChip sessionId={sessionId} workspaceId={workspaceId} />
          </div>

          {/* Spacer — doubles as a tap / hover target while the input is
              collapsed during processing in compact mode, so the user can
              type a follow-up without waiting for the agent to finish. */}
          {isCollapsedInCompact ? (
            <button
              type="button"
              onClick={onRequestExpand}
              onMouseEnter={onRequestExpand}
              aria-label={t('chat.tapToType')}
              className="motion-press mx-1 flex h-control min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md text-tertiary hover:bg-fill-hover hover:text-secondary"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
          ) : (
            <div className="flex-1" />
          )}

          {/* Right: permissions (Execute…) then the model, in every layout; they absorb the squeeze —
              the model label truncates, and in narrow panels the mode chip folds to its icon. Context
              and Send sit outside this group and never shrink, so Send stays inside the card
              (craft-agents-oss#798). The 4px inset keeps focus rings visible inside the clipping group. */}
          <div className={cn("-m-1 flex min-w-0 shrink items-center gap-1 overflow-hidden p-1", compactMode && "pointer-coarse:gap-0")}>
          {compactMode
            ? onPermissionModeChange && (
              <CompactPermissionModeSelector
                permissionMode={permissionMode}
                onPermissionModeChange={onPermissionModeChange}
              />
            )
            : showPermissionModeChip && (
              <ComposerModeChip
                permissionMode={permissionMode}
                onPermissionModeChange={onPermissionModeChange}
                sessionId={sessionId}
              />
            )}

          {/* Model/Connection selector — drawer in compact (when enabled), dropdown on desktop */}
          {compactMode ? (
            enableCompactModelPicker && (
              <CompactModelSelector
                currentModel={currentModel}
                currentConnection={currentConnection}
                onModelChange={onModelChange}
                onConnectionChange={onConnectionChange}
                thinkingLevel={thinkingLevel}
                onThinkingLevelChange={onThinkingLevelChange}
                isEmptySession={isEmptySession}
                connectionUnavailable={connectionUnavailable}
                disableAccountSwitch={isProcessing}
                contextStatus={contextStatus}
              />
            )
          ) : (
            <ComposerModelMenu
              state={modelPicker}
              open={modelDropdownOpen}
              onOpenChange={setModelDropdownOpen}
              connectionUnavailable={connectionUnavailable}
              disableAccountSwitch={isProcessing}
              currentModel={currentModel}
              isEmptySession={isEmptySession}
              onModelChange={onModelChange}
              onConnectionChange={onConnectionChange}
              onToggleVision={handleToggleModelVision}
              thinkingLevel={thinkingLevel}
              onThinkingLevelChange={onThinkingLevelChange}
              contextDisplay={contextDisplay}
              contextLabels={contextLabels}
              isCompacting={contextStatus?.isCompacting}
              isProcessing={isProcessing}
            />
          )}

          </div>

          {/* The session's goal while one is in force (Claude Code's "◎ /goal active"); opens its status */}
          <GoalChip sessionId={sessionId} isProcessing={isProcessing} />

          {/* How much is left of the person's budget, from its warning on (CTL-12) */}
          {OwnUseSign && <OwnUseSign work="chat" isCompact={!!compactMode} isWorking={isProcessing} />}

          {/* Context usage meter, right of the permission chip: a quiet ring that opens the /context card
              (as Claude Code's), and from 80% the chip with the percent that compacts. Percent text is
              truthful and may exceed 100%; compacting requires explicit canCompact. */}
          <ContextUsageChip
            display={contextDisplay}
            labels={contextLabels}
            isProcessing={isProcessing}
            showMeter={!compactMode}
            onCompact={() => onSubmit('/compact', [])}
            onOpenDetails={sessionId ? () => {
              const command = parseEditorCommand('/context')
              if (command) dispatchEditorCommand({ sessionId, command })
            } : undefined}
          />

          {/* Send/Stop Button - Always show stop when processing (desktop: in the card) */}
          {!detachedToolbar && sendButton}
          </>}
          </div>
        </div>
      </div>
    </form>
  )
}

/**
 * WorkingDirectoryBadge - chat-input trigger for the shared WorkingDirectorySelector.
 *
 * Renders the context-badge trigger; the picker popover + folder state machine
 * live in {@link WorkingDirectorySelector} so the Tasks editor reuses the same
 * picker (and can supply its own trigger).
 */
function WorkingDirectoryBadge({
  workingDirectory,
  onWorkingDirectoryChange,
  sessionFolderPath,
  isEmptySession = false,
  workspaceId,
  sessionId,
}: {
  workingDirectory?: string
  onWorkingDirectoryChange: (path: string) => void
  sessionFolderPath?: string
  isEmptySession?: boolean
  workspaceId?: string
  /** Multi-root (E2-10): offers "Add Folder to Session…" for this session */
  sessionId?: string
}) {
  const { t } = useTranslation()
  return (
    <WorkingDirectorySelector
      workingDirectory={workingDirectory}
      onWorkingDirectoryChange={onWorkingDirectoryChange}
      sessionFolderPath={sessionFolderPath}
      workspaceId={workspaceId}
      sessionId={sessionId}
      renderTrigger={({ open, hasFolder, folderName, workingDirectory: wd, homeDir, gitBranch, extraFolderCount }) => (
        <FreeFormInputContextBadge
          className="min-w-0 overflow-hidden"
          // A folder icon and the folder's name (or "Work in a folder"), in every chat
          icon={<Icon_Folder className="h-4 w-4" />}
          label={`${folderName ?? t('chat.workInFolder')}${extraFolderCount > 0 ? ` +${extraFolderCount}` : ''}`}
          isExpanded={true}
          hasSelection={hasFolder}
          showChevron={true}
          isOpen={open}
          tooltip={
            hasFolder ? (
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{t("chat.workingDirectory")}</span>
                <span className="text-label-sm text-secondary">{formatPathForDisplay(wd, homeDir)}</span>
                {gitBranch && <span className="text-label-sm text-secondary">{t("chat.onBranch", { branch: gitBranch })}</span>}
              </span>
            ) : t("chat.chooseWorkingDirectory")
          }
        />
      )}
    />
  )
}
