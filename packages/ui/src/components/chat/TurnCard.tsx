import * as React from 'react'
import { createPortal } from 'react-dom'
import { useMemo, useEffect, useRef, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ToolDisplayMeta, AnnotationV1, MessageReaction } from '@nexgile/core'
import { withLeftOutIn } from '@nexgile/shared/databases/left-out-words'
import { isParentTaskTool } from '@nexgile/shared/utils/toolNames'
import { motion, AnimatePresence } from 'motion/react'
import { FileDiff, ListTodo } from 'lucide-react'
import { cn } from '../../lib/utils'
import { htmlPreviewFiles, type HtmlPreviewFile } from './ui-preview-files'
import { HtmlPreviewButtons } from './HtmlPreviewButtons'
import { turnOfficeFiles } from './office-files'
import { OfficeFileCards } from './OfficeFileCards'
import { ScreenFilmCard, turnScreenFilms } from './ScreenFilmCard'
import { copyAnswer } from '../../lib/copy-answer'
import { useCopyToClipboard } from '../../lib/use-copy-to-clipboard'
import { TWEEN } from '../../motion/presets'
import { Markdown, RunCommandProvider, useRunCommand, type FileOpenHandler } from '../markdown'
import { ChatSaveAsArtifactContext, MarkdownAnswerContext, MarkdownBlockSaveContext, type SaveBlockRequest } from '../markdown/save-as-artifact'
import { type IslandTransitionConfig } from '../ui'
import { AnnotationIslandMenu } from '../annotations/AnnotationIslandMenu'
import {
  type PointerSnapshot,
  buildAnnotationChipEntryTransition,
  buildSelectionEntryTransition,
} from '../annotations/island-motion'
import { TurnCardActionsMenu } from './TurnCardActionsMenu'
import { computeLastChildSet, groupActivitiesByParent, splitWorkByCommentary, turnDidSomething } from './turn-utils'
import { extractAnnotationSelectedText } from './follow-up-helpers'
import {
  formatAnnotationFollowUpTooltipText,
  getAnnotationNoteText,
  isAnnotationFollowUpSent,
} from '../annotations/follow-up-state'
import {
  ANNOTATION_PREFIX_SUFFIX_WINDOW,
  SELECTION_POINTER_MAX_AGE_MS,
  clamp,
  hasExistingTextRangeAnnotation,
  createSelectionPreviewAnnotation,
  createTextSelectionAnnotation,
  collectTextSegments,
  getCanonicalText,
  resolveNodeOffset,
  type AnnotationOverlayRect,
} from '../annotations/annotation-core'
import {
  annotationColorToCss,
} from '../annotations/annotation-style-tokens'
import { clearBlockAnnotationMarkers, applyBlockAnnotationMarker } from '../annotations/block-markers'
import { canAnnotateMessage, selectionOffersFollowUp, shouldRenderAnnotationIslandInPortal } from '../annotations/annotation-host-config'
import { clearDomSelection } from '../annotations/selection-restore'
import {
  shouldIgnoreSelectionMouseUpTarget,
} from '../annotations/interaction-policy'
import { computeAnnotationOverlayGeometry, type AnnotationOverlayChip } from '../annotations/annotation-overlay-geometry'
import { AnnotationOverlayLayer } from '../annotations/AnnotationOverlayLayer'
import {
  getAnnotationInteractionAnchor,
  getAnnotationInteractionSourceKey,
  hasAnnotationInteraction,
} from '../annotations/interaction-selectors'
import {
  type AnnotationIslandMode,
  type AnchoredSelection,
} from '../annotations/interaction-state-machine'
import { useAnnotationInteractionController } from '../annotations/use-annotation-interaction-controller'
import { useAnnotationIslandPresentation } from '../annotations/use-annotation-island-presentation'
import { useAnnotationIslandEvents } from '../annotations/use-annotation-island-events'
import { useAnnotationCancelRestore } from '../annotations/use-annotation-cancel-restore'
import { DocumentFormattedMarkdownOverlay } from '../overlay'
import { AcceptPlanDropdown } from './AcceptPlanDropdown'
import { CompactAcceptPlanDrawer } from './CompactAcceptPlanDrawer'
import { PlanDocumentReview, PlanExitChoices, PlanExitDecision, PlanExitReviewEcho, PlanExitReviewPanel, type PlanExitChoice, type PlanExitComment, type PlanExitReview } from './PlanExitChoices'
import { ResponseFooter } from './turn/ResponseFooter'
import { NextSteps, PassageHint } from './next-steps'
import { hostNow } from '../../lib/host-clock'
import { withoutPassages } from '../../lib/passage'
import { ChatReplyContext } from './reply'
import { buildReplyRef } from '@nexgile/shared/sessions/reply-to'
import { WorkLog } from './turn/WorkLog'
import { ShownStepContext, StepPlace } from './turn/shown-step'
import { ANSWER_BLOCK_IN, ANSWER_PROSE, SIZE_CONFIG } from './turn/turn-classes'
import { useStreamReveal } from './turn/use-stream-reveal'
import { CHAT_LAYOUT } from '../../lib/layout'
import { slideThere } from '../../motion/reduced'
import { countFailedActivities, summarizeWorkLog, turnFileChanges } from './turn/work-log-summary'
import { TurnChangesCard } from './turn/TurnChangesCard'
import { AnsweredQuestionCard } from './turn/AnsweredQuestionCard'
import { usePlatform } from '../../context/PlatformContext'
import { answeredByGuest, answeredQuestions } from './turn/answered-questions'

// Presentational pieces live in ./turn/ (work log, tool rows, footer); re-exported here so the
// public surface of TurnCard stays the same.
export { SIZE_CONFIG } from './turn/turn-classes'

/** The desktop chat supplies the same side-panel area used by its browser. */
export const PlanPreviewDockContext = React.createContext<{
  container: HTMLElement | null
  messageId: string | null
  content?: string
  error?: string
  open: (messageId: string) => void
  close: () => void
  busy?: boolean
  edit: (messageId: string, action: 'apply' | 'undo' | 'cancel' | 'status', quote?: string, instruction?: string, annotationId?: string) => Promise<import('@nexgile/shared/protocol').PlanPreviewEditResult>
} | null>(null)
export { ActivityStatusIcon } from './turn/ActivityIcons'

// ============================================================================
// Types
// ============================================================================

export type ActivityStatus = 'pending' | 'running' | 'completed' | 'error' | 'backgrounded'
export type ActivityType = 'tool' | 'thinking' | 'intermediate' | 'status' | 'plan'
export type AnnotationInteractionMode = 'interactive' | 'tooltip-only'

// ============================================================================
// Todo Types (for TodoWrite tool visualization)
// ============================================================================

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'interrupted'

export interface TodoItem {
  /** Task content/description */
  content: string
  /** Current status */
  status: TodoStatus
  /** Present continuous form shown when in_progress (e.g., "Running tests") */
  activeForm?: string
}

export interface ActivityItem {
  id: string
  type: ActivityType
  status: ActivityStatus
  toolName?: string
  toolUseId?: string  // For matching parent-child relationships
  toolInput?: Record<string, unknown>
  content?: string
  intent?: string
  /** Optional backing message id (used by plan activities for branching/annotations) */
  messageId?: string
  /** Optional persisted annotations (used by plan activities) */
  annotations?: AnnotationV1[]
  /** Completion-adjacent prose stays in the work log, not as another visible answer. */
  isCompletionNote?: boolean
  /** Plan activities from plan_exit (MSH-02): the card offers Proceed / Review / Start a new session */
  planExit?: boolean
  /** Latest plan remains actionable when its original card precedes revision turns. */
  isLatestPlan?: boolean
  /** The person wrote after this (latest) plan: accepted or answered, it offers Accept Plan no longer */
  planAnswered?: boolean
  /** The answer to a plan_exit card */
  planDecision?: PlanExitChoice
  /** The feedback and comments sent with that answer */
  planReview?: { feedback: string; comments: Array<{ quote: string; comment: string }> }
  displayName?: string  // LLM-generated human-friendly tool name (for MCP tools)
  /** Lines a Write / MultiEdit really added and removed, from the file's baseline (`activityDiffStats`) */
  diffStats?: { additions: number; deletions: number }
  /** What the organisation's rules for messages did with what it answered (CTL-13) */
  underRules?: import('@nexgile/core').MessageUnderRules
  /** ART-13/ART-21: the artifact a create/update/delete_artifact call wrote (from its result) */
  artifact?: import('@nexgile/core').ArtifactToolRef
  toolDisplayMeta?: ToolDisplayMeta  // Embedded metadata with base64 icon (for viewer compatibility)
  timestamp: number
  error?: string
  // Parent-child nesting for Task subagents
  parentId?: string  // Parent activity's toolUseId
  depth?: number     // Nesting level (0 = root, 1 = child, etc.)
  // Status activities (e.g., compacting)
  statusType?: string  // e.g., 'compacting'
  /** A skill's or command's `!` commands (SKL-07): the "Ran 2 commands for git-context" row */
  skillCommandsRan?: import('@nexgile/core').SkillCommandsRan
  // Background task fields
  taskId?: string         // For background Task tools
  shellId?: string        // For background Bash shells
  elapsedSeconds?: number // Live progress updates
  isBackground?: boolean  // Flag for UI differentiation
}

export interface ResponseContent {
  text: string
  isStreaming: boolean
  streamStartTime?: number
  /** Whether this response is a plan (renders with plan variant) */
  isPlan?: boolean
  /** ID of the underlying message (for branching + annotations) */
  messageId?: string
  /** Persisted annotations attached to the response message */
  annotations?: AnnotationV1[]
  /** When the reply was given (shown beside its Copy) */
  timestamp?: number
  /** Emoji reactions on the reply message */
  reactions?: MessageReaction[]
}

/** What an app shows for a reply's emoji reactions: a React button in its footer, and the reactions under it. */
export interface ResponseReactionsSlot {
  /** In the footer, before Copy (revealed with it on hover) */
  button?: React.ReactNode
  /** Under the reply, always shown while it has reactions */
  bar?: React.ReactNode
}

// ============================================================================
// TurnCard Props
// ============================================================================

export type OpenAnnotationRequest = {
  messageId: string
  annotationId: string
  mode: 'view' | 'edit'
  anchorX?: number
  anchorY?: number
  nonce: number
}

export interface TurnCardProps {
  /** Session ID for state persistence (optional in shared context) */
  sessionId?: string
  /** Turn ID for state persistence */
  turnId: string
  /** All activities in this turn (tools, thinking, intermediate text) */
  activities: ActivityItem[]
  /** Final response content (may be streaming) */
  response?: ResponseContent
  /** Primary intent/goal for this turn (shown in collapsed preview) */
  intent?: string
  /** Whether content is still being received */
  isStreaming: boolean
  /** Whether this turn is fully complete */
  isComplete: boolean
  /** Start in expanded state */
  defaultExpanded?: boolean
  /** Controlled expansion state (overrides internal state) */
  isExpanded?: boolean
  /** Callback when expansion state changes */
  onExpandedChange?: (expanded: boolean) => void
  /** Controlled expansion state for activity groups */
  expandedActivityGroups?: Set<string>
  /** Callback when activity group expansion changes */
  onExpandedActivityGroupsChange?: (groups: Set<string>) => void
  /** Callback when file path is clicked */
  onOpenFile?: FileOpenHandler
  /** Callback when URL is clicked */
  onOpenUrl?: (url: string) => void
  /** Callback to open turn details in a new window */
  onOpenDetails?: () => void
  /** Callback to open individual activity details in Monaco */
  onOpenActivityDetails?: (activity: ActivityItem) => void
  /** Callback to open all edits/writes in multi-file diff view (at this file, when given) */
  onOpenMultiFileDiff?: (focusPath?: string) => void
  /** Undo for the turn's file changes, shown on its changes card (the latest turn only). Kept by the app: a new element draws the card again */
  changesAction?: React.ReactNode
  /** Whether this turn has any Edit or Write activities */
  hasEditOrWriteActivities?: boolean
  /** TodoWrite tool state - shown at bottom of turn */
  todos?: TodoItem[]
  /** Optional render prop for actions menu (Electron provides dropdown) */
  renderActionsMenu?: () => React.ReactNode
  /** Callback when user accepts the plan (plan responses only) */
  /** The plan is accepted; `execution` is how its edits run (Claude Code: auto mode, or manually approved). */
  onAcceptPlan?: (execution?: 'auto' | 'manual') => void
  /** Callback when user accepts the plan with compaction (compact conversation first, then execute) */
  onAcceptPlanWithCompact?: () => void
  /** Answer a plan_exit card (MSH-02) by its plan message id */
  onPlanExitChoice?: (messageId: string, choice: PlanExitChoice, review?: PlanExitReview) => void | Promise<void>
  /** False for a person who may review a plan, but not let it be carried out */
  planMayProceed?: boolean
  /** Open a UI preview file the turn wrote (MSH-03, UI Designer mode), rendered */
  onOpenUiPreview?: (path: string) => void
  /** Open any other page the turn wrote or edited (ART-05 #238), rendered, with the text the turn left it with */
  onOpenHtmlPreview?: (file: HtmlPreviewFile) => void
  /** Whether this is the last response in the session (shows Accept Plan button only for last response) */
  isLastResponse?: boolean
  /** Session folder path for stripping from file paths in tool display */
  sessionFolderPath?: string
  /** Display mode: 'detailed' shows all info, 'informative' hides MCP/API names and params */
  displayMode?: 'informative' | 'detailed'
  /** Animate response appearance (for playground demos) */
  animateResponse?: boolean
  /**
   * Show the model's own words between its steps as paragraphs, with the steps before and after
   * each in collapsed runs of their own (as Claude shows a turn), instead of folding them into one
   * work log. A project thread's chat turns it on.
   */
  showCommentary?: boolean
  /** The step that a link elsewhere on the page points at, by the id of its activity: its run of steps opens and its row is ringed. */
  shownStep?: string
  /** Compact-footer layout. Used by EditPopover (popover embedding) and ChatPage in
   *  auto-compact / WebUI mobile. Hides the Copy / time row; keeps the Accept Plan dropdown
   *  when a plan is the last response. */
  compactMode?: boolean
  /** Callback to add an annotation to a response message */
  onAddAnnotation?: (messageId: string, annotation: AnnotationV1) => void
  /** Callback to remove a persisted annotation from a response message */
  onRemoveAnnotation?: (messageId: string, annotationId: string) => void
  /** Callback to update a persisted annotation */
  onUpdateAnnotation?: (messageId: string, annotationId: string, patch: Partial<AnnotationV1>) => void
  /** Input send key behavior used by follow-up editor */
  sendMessageKey?: 'enter' | 'cmd-enter'
  /** Callback when follow-up is saved via "Save & Send" action */
  onSaveAndSendFollowUp?: (target: { messageId: string; annotationId: string; note: string; selectedText: string }) => void
  /** Whether there are active pending follow-up annotations in the session */
  hasActiveFollowUpAnnotations?: boolean
  /** External request to open a specific annotation in the follow-up island */
  openAnnotationRequest?: OpenAnnotationRequest | null
  /** Annotation interaction mode (viewer uses tooltip-only to suppress the island) */
  annotationInteractionMode?: AnnotationInteractionMode
  /** Emoji reactions on a settled reply (the app's picker and chips); none without it */
  renderReactions?: (messageId: string, reactions: MessageReaction[] | undefined) => ResponseReactionsSlot
}

// ============================================================================
// Buffering Constants & Utilities
// ============================================================================

/**
 * Aggressive buffering configuration.
 * Waits until content is suspected to be meaningful "commentary" before showing.
 */
const BUFFER_CONFIG = {
  MIN_WORDS_STANDARD: 40,      // Base threshold for showing content
  MIN_WORDS_CODE: 15,          // Code blocks show faster
  MIN_WORDS_LIST: 20,          // Lists show faster
  MIN_WORDS_QUESTION: 8,       // Questions from AI show faster
  MIN_WORDS_HEADER: 12,        // Headers indicate structure
  MIN_BUFFER_MS: 500,          // Always wait at least 500ms
  MAX_BUFFER_MS: 2500,         // Never buffer longer than 2.5s
  TIMEOUT_MIN_WORDS: 5,        // Show on timeout if at least this many words
  HIGH_WORD_COUNT: 60,         // Show regardless of structure at this count
} as const

type BufferReason =
  | 'complete'
  | 'min_time'
  | 'timeout'
  | 'code_block'
  | 'list'
  | 'header'
  | 'question'
  | 'threshold_met'
  | 'high_word_count'
  | 'buffering'

/** Count words in text */
function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(w => w.length > 0).length
}

/** Detect code blocks (fenced) */
function hasCodeBlock(text: string): boolean {
  return /```/.test(text)
}

/** Detect markdown lists (bullet or numbered) */
function hasList(text: string): boolean {
  return /^\s*[-*•]\s/m.test(text) || /^\s*\d+\.\s/m.test(text)
}

/** Detect markdown headers */
function hasHeader(text: string): boolean {
  return /^#{1,4}\s/m.test(text)
}

/** Detect structural content (sentences, paragraphs, etc) */
function hasStructure(text: string): boolean {
  // Sentence ending (period, exclamation, question mark, colon)
  if (/[.!?:]\s*$/.test(text.trimEnd())) return true
  // Paragraph breaks
  if (/\n\s*\n/.test(text)) return true
  // Headers anywhere
  if (/\n\s*#{1,4}\s/.test(text)) return true
  // Code blocks
  if (hasCodeBlock(text)) return true
  return false
}

/** Detect if text ends with a question (AI asking for clarification) */
function isQuestion(text: string): boolean {
  return /\?\s*$/.test(text.trim())
}

/**
 * Determine if buffered content should be shown.
 * This is the core buffering decision function.
 *
 * @param text - The accumulated response text
 * @param isStreaming - Whether the response is still streaming
 * @param streamStartTime - When streaming started (for timeout calculation)
 * @returns Decision with reason for debugging
 */
function shouldShowContent(
  text: string,
  isStreaming: boolean,
  streamStartTime?: number
): { shouldShow: boolean; reason: BufferReason; wordCount: number } {
  const wordCount = countWords(text)

  // Always show complete content immediately
  if (!isStreaming) {
    return { shouldShow: true, reason: 'complete', wordCount }
  }

  const elapsed = streamStartTime ? hostNow() - streamStartTime : 0

  // Minimum buffer time - always wait at least 500ms
  if (elapsed < BUFFER_CONFIG.MIN_BUFFER_MS) {
    return { shouldShow: false, reason: 'min_time', wordCount }
  }

  // Maximum buffer time - force show after 2.5s if we have some content
  if (elapsed > BUFFER_CONFIG.MAX_BUFFER_MS && wordCount >= BUFFER_CONFIG.TIMEOUT_MIN_WORDS) {
    return { shouldShow: true, reason: 'timeout', wordCount }
  }

  // High-confidence patterns get expedited treatment

  // Code blocks - developers want to see code early
  if (hasCodeBlock(text) && wordCount >= BUFFER_CONFIG.MIN_WORDS_CODE) {
    return { shouldShow: true, reason: 'code_block', wordCount }
  }

  // Headers indicate structured content
  if (hasHeader(text) && wordCount >= BUFFER_CONFIG.MIN_WORDS_HEADER) {
    return { shouldShow: true, reason: 'header', wordCount }
  }

  // Lists indicate structured content
  if (hasList(text) && wordCount >= BUFFER_CONFIG.MIN_WORDS_LIST) {
    return { shouldShow: true, reason: 'list', wordCount }
  }

  // Questions from AI (clarification) - show quickly
  if (isQuestion(text) && wordCount >= BUFFER_CONFIG.MIN_WORDS_QUESTION) {
    return { shouldShow: true, reason: 'question', wordCount }
  }

  // Standard threshold - 40 words with some structure
  if (wordCount >= BUFFER_CONFIG.MIN_WORDS_STANDARD && hasStructure(text)) {
    return { shouldShow: true, reason: 'threshold_met', wordCount }
  }

  // High word count - show regardless of structure
  if (wordCount >= BUFFER_CONFIG.HIGH_WORD_COUNT) {
    return { shouldShow: true, reason: 'high_word_count', wordCount }
  }

  return { shouldShow: false, reason: 'buffering', wordCount }
}

/**
 * Check if a response is currently in buffering state
 * Used by TurnCard to show subtle indicator instead of big card
 */
function isResponseBuffering(response: ResponseContent | undefined): boolean {
  if (!response) return false
  if (!response.isStreaming) return false
  const decision = shouldShowContent(response.text, response.isStreaming, response.streamStartTime)
  return !decision.shouldShow
}

// ============================================================================
// Streaming Response Preview Component
// ============================================================================

export interface ResponseCardProps {
  /** The content to display (markdown) */
  text: string
  /** Whether the content is still streaming */
  isStreaming: boolean
  /** When streaming started - used for buffering timeout calculation */
  streamStartTime?: number
  /** Callback to open file in editor */
  onOpenFile?: FileOpenHandler
  /** Callback to open URL */
  onOpenUrl?: (url: string) => void
  /** When the reply was given (shown beside its Copy) */
  timestamp?: number
  /** Card variant - 'response' for AI messages, 'plan' for plan messages */
  variant?: 'response' | 'plan'
  /** Parent session ID (used to reset local annotation/island UI state on session switches) */
  sessionId?: string
  /** Underlying message ID for annotation actions */
  messageId?: string
  /** Persisted annotations for this response */
  annotations?: AnnotationV1[]
  /** Callback when user accepts the plan (plan variant only) */
  onAccept?: () => void
  /** Callback when user accepts the plan with compaction (compact first, then execute) */
  onAcceptWithCompact?: () => void
  /** Whether this is the last response in the session (shows Accept Plan button only for last response) */
  isLastResponse?: boolean
  /** Whether to show the Accept Plan button (default: true) */
  showAcceptPlan?: boolean
  /** A plan from plan_exit (MSH-02): the footer offers Proceed / Review / Start a new session instead of Accept */
  planExit?: boolean
  /** The answer to a plan_exit card, when given */
  planDecision?: PlanExitChoice
  /** The feedback and comments sent with that answer */
  planReview?: { feedback: string; comments: Array<{ quote: string; comment: string }> }
  /** Answer a plan_exit card; Review and Proceed carry the comments on the plan */
  onPlanExitChoice?: (choice: PlanExitChoice, review?: PlanExitReview) => void | Promise<void>
  planMayProceed?: boolean
  /** Compact-footer layout. Hides the Copy / time row in the response footer;
   *  keeps the Accept Plan dropdown when a plan is the last response. */
  compactMode?: boolean
  /** Callback to add annotation from selected text */
  onAddAnnotation?: (messageId: string, annotation: AnnotationV1) => void
  /** Callback to remove persisted annotation */
  onRemoveAnnotation?: (messageId: string, annotationId: string) => void
  /** Callback to update persisted annotation */
  onUpdateAnnotation?: (messageId: string, annotationId: string, patch: Partial<AnnotationV1>) => void
  /** Input send key behavior used by follow-up editor */
  sendMessageKey?: 'enter' | 'cmd-enter'
  /** Callback when follow-up is saved via "Save & Send" action */
  onSaveAndSendFollowUp?: (target: { messageId: string; annotationId: string; note: string; selectedText: string }) => void
  /** Whether there are active pending follow-up annotations in the session */
  hasActiveFollowUpAnnotations?: boolean
  /** External request to open a specific annotation in this response */
  openAnnotationRequest?: OpenAnnotationRequest | null
  /** Annotation interaction mode (viewer uses tooltip-only to suppress the island) */
  annotationInteractionMode?: AnnotationInteractionMode
  /** Shown between the answer and its footer (the turn's changed files, as in Claude Code) */
  beforeFooter?: React.ReactNode
  /** Emoji reactions: the React button for the footer and the reactions under the answer */
  reactions?: ResponseReactionsSlot
}

function clearAnnotationMarks(root: HTMLElement): void {
  const annotatedInlineCodeNodes = root.querySelectorAll<HTMLElement>('code[data-ca-annotation-inline-code="true"]')
  annotatedInlineCodeNodes.forEach((codeNode) => {
    codeNode.removeAttribute('data-ca-annotation-inline-code')
    codeNode.style.backgroundColor = ''
    codeNode.style.removeProperty('box-shadow')
  })

  const marks = root.querySelectorAll('span[data-ca-annotation-id]')
  marks.forEach(mark => {
    const parent = mark.parentNode
    if (!parent) return

    const badge = mark.querySelector('[data-ca-annotation-index]')
    if (badge) badge.remove()

    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark)
    parent.normalize()
  })
}

function createAnnotationIndexBadge(index: number): HTMLSpanElement {
  const chip = document.createElement('span')
  chip.setAttribute('data-ca-annotation-index', String(index))
  chip.textContent = String(index)
  chip.style.position = 'absolute'
  chip.style.top = '-7px'
  chip.style.right = '-7px'
  chip.style.minWidth = '16px'
  chip.style.height = '15px'
  chip.style.padding = '0 3px'
  chip.style.borderRadius = '9999px'
  chip.style.backgroundColor = 'var(--info)'
  chip.style.color = 'rgba(15, 23, 42, 0.95)'
  chip.style.fontSize = '10px'
  chip.style.fontWeight = '600'
  chip.style.lineHeight = '15px'
  chip.style.textAlign = 'center'
  chip.classList.add('shadow-tinted')
  chip.style.setProperty('--shadow-color', 'var(--info)')
  chip.style.pointerEvents = 'none'
  chip.style.userSelect = 'none'
  return chip
}

function applyTextHighlightRange(
  root: HTMLElement,
  range: { start: number; end: number },
  annotation: AnnotationV1,
  annotationIndex?: number,
): void {
  if (range.end <= range.start) return

  // Avoid visually highlighting trailing/leading hard newlines.
  // Those can produce extra apparent blank lines at line boundaries.
  const fullText = getCanonicalText(root)
  let displayStart = range.start
  let displayEnd = range.end
  while (displayStart < displayEnd && /[\n\r]/.test(fullText[displayStart] ?? '')) displayStart += 1
  while (displayEnd > displayStart && /[\n\r]/.test(fullText[displayEnd - 1] ?? '')) displayEnd -= 1
  if (displayEnd <= displayStart) return

  const segments = collectTextSegments(root)
  const createdMarks: HTMLSpanElement[] = []

  for (const segment of segments) {
    if (segment.end <= displayStart || segment.start >= displayEnd) continue

    const localStart = Math.max(displayStart, segment.start) - segment.start
    const localEnd = Math.min(displayEnd, segment.end) - segment.start
    if (localEnd <= localStart) continue

    const source = segment.node
    const after = source.splitText(localEnd)
    const selected = source.splitText(localStart)

    const inlineCodeParent = selected.parentElement?.closest<HTMLElement>('code')
    if (inlineCodeParent) {
      inlineCodeParent.setAttribute('data-ca-annotation-inline-code', 'true')
      inlineCodeParent.style.backgroundColor = annotationColorToCss(annotation.style?.color)
      inlineCodeParent.style.boxShadow = 'none'
    }

    const mark = document.createElement('span')
    mark.setAttribute('data-ca-annotation-id', annotation.id)
    mark.style.backgroundColor = annotationColorToCss(annotation.style?.color)
    mark.style.borderRadius = '0'
    mark.style.padding = '0'
    mark.style.margin = '0'
    mark.style.position = 'relative'
    selected.parentNode?.replaceChild(mark, selected)
    mark.appendChild(selected)
    createdMarks.push(mark)

    // Keep reference alive for TS and clarity
    void after
  }

  if (createdMarks.length > 0) {
    type RowBucket = { top: number; marks: HTMLSpanElement[] }
    const rows: RowBucket[] = []

    for (const mark of createdMarks) {
      const rect = mark.getBoundingClientRect()
      const row = rows.find(candidate => Math.abs(candidate.top - rect.top) <= 2)
      if (row) {
        row.marks.push(mark)
      } else {
        rows.push({ top: rect.top, marks: [mark] })
      }
    }

    for (const row of rows) {
      const rowMarks = row.marks
      const first = rowMarks[0]
      const last = rowMarks[rowMarks.length - 1]
      if (!first || !last) continue

      first.style.borderTopLeftRadius = '6px'
      first.style.borderBottomLeftRadius = '6px'
      last.style.borderTopRightRadius = '6px'
      last.style.borderBottomRightRadius = '6px'
    }
  }

  if (annotationIndex != null && createdMarks.length > 0) {
    // Prefer placing the index badge on non-code marks, then choose the top-right-most
    // mark on the first visible row for stable placement.
    const nonCodeMarks = createdMarks.filter(mark => !mark.closest('code'))
    const badgePool = nonCodeMarks.length > 0 ? nonCodeMarks : createdMarks

    const preferredInitial = badgePool[0]
    if (!preferredInitial) return

    let preferredMark = preferredInitial
    let preferredRect = preferredMark.getBoundingClientRect()

    for (const mark of badgePool.slice(1)) {
      const rect = mark.getBoundingClientRect()
      const isHigherRow = rect.top < preferredRect.top - 1
      const sameRow = Math.abs(rect.top - preferredRect.top) <= 2
      const isMoreRight = rect.right > preferredRect.right

      if (isHigherRow || (sameRow && isMoreRight)) {
        preferredMark = mark
        preferredRect = rect
      }
    }

    preferredMark.appendChild(createAnnotationIndexBadge(annotationIndex))
  }
}

/**
 * ResponseCard - Unified component for AI responses and plans
 *
 * Variants:
 * - 'response': the answer as plain copy on the transcript (spec §7.4 "Answer") with a quiet
 *   footer of icon actions revealed on hover/focus
 * - 'plan': raised card with a header and the Accept Plan action
 *
 * Response variant implements smart buffering:
 * - Waits for 40+ words with structure OR
 * - High-confidence patterns (code blocks, headers, lists) with lower threshold OR
 * - Timeout after 2.5 seconds
 *
 * While streaming, the text comes into view a few words per beat (100ms, stream-reveal.ts) and
 * the new words fade in, as in Claude's apps; the markdown is parsed once per beat, never per delta.
 *
 * Streaming and completed states render the same tree, so the markdown stays mounted when the
 * stream ends; blocks inserted while streaming fade in once (CSS @starting-style).
 */
export function ResponseCard({
  text: written,
  isStreaming,
  streamStartTime,
  onOpenFile,
  onOpenUrl,
  timestamp,
  variant = 'response',
  sessionId,
  messageId,
  annotations,
  onAccept,
  onAcceptWithCompact,
  isLastResponse = true,
  showAcceptPlan = true,
  planExit = false,
  planDecision,
  planReview,
  onPlanExitChoice,
  planMayProceed,
  compactMode = false,
  onAddAnnotation,
  onRemoveAnnotation,
  onUpdateAnnotation,
  sendMessageKey = 'enter',
  onSaveAndSendFollowUp,
  hasActiveFollowUpAnnotations = false,
  openAnnotationRequest,
  annotationInteractionMode = 'interactive',
  beforeFooter,
  reactions,
}: ResponseCardProps) {
  const { t } = useTranslation()
  // a workspace on a server writes this sentence in English: only the page knows who reads it
  const text = useMemo(() => withLeftOutIn(written, count => t('dataAnswer.leftOut', { count })), [written, t])
  // Blocks fade in only once the card is on screen: a card that mounts mid-stream (session
  // switch, reload) shows its existing blocks at once (session switch is instant, spec §6.3).
  const hasMountedRef = useRef(false)
  useEffect(() => { hasMountedRef.current = true }, [])
  // Calculate buffering decision based on current text (not displayed text)
  const bufferDecision = useMemo(() => {
    return shouldShowContent(text, isStreaming, streamStartTime)
  }, [text, isStreaming, streamStartTime])
  const isBuffering = isStreaming && !bufferDecision.shouldShow
  // What a streaming answer shows so far: a few words per beat, held while buffering
  const displayedText = useStreamReveal(text, isStreaming, isBuffering)
  const { copied, copy } = useCopyToClipboard()
  // Fullscreen state
  const [isFullscreen, setIsFullscreen] = useState(false)
  const planPreviewDock = React.useContext(PlanPreviewDockContext)
  const { placed = (name: string) => name } = usePlatform()
  const isDockPreviewOpen = variant === 'plan' && !!messageId && planPreviewDock?.messageId === messageId
  const isPreviewOpen = isFullscreen || isDockPreviewOpen
  const previewText = isDockPreviewOpen ? (planPreviewDock?.content ?? text) : text
  const previewChanged = isDockPreviewOpen && (previewText !== text || !!planPreviewDock?.error)
  // plan_exit Review box (open under the plan)
  const [planReviewOpen, setPlanReviewOpen] = useState(false)
  const [planFeedback, setPlanFeedback] = useState('')
  useEffect(() => {
    if (!planDecision) return
    setIsFullscreen(false)
    setPlanReviewOpen(false)
    setPlanFeedback('')
  }, [planDecision])
  // Comments on this plan not sent yet: the plan review's comments (select text, add a note)
  const planComments = useMemo<PlanExitComment[]>(() => {
    if (variant !== 'plan' || !planExit) return []
    const comments: PlanExitComment[] = []
    for (const annotation of annotations ?? []) {
      const comment = getAnnotationNoteText(annotation)
      if (!comment || isAnnotationFollowUpSent(annotation)) continue
      comments.push({ id: annotation.id, quote: extractAnnotationSelectedText(annotation, text), comment })
    }
    return comments
  }, [variant, planExit, annotations, text])
  const documentComments = useMemo<PlanExitComment[]>(() => (annotations ?? []).flatMap(annotation => {
    const comment = getAnnotationNoteText(annotation)
    if (!comment) return []
    return [{ id: annotation.id, comment, quote: typeof annotation.meta?.planPreviewQuote === 'string' ? annotation.meta.planPreviewQuote : extractAnnotationSelectedText(annotation, text), applied: !!annotation.meta?.planPreviewAppliedAt }]
  }), [annotations, text])
  // Pending text selection waiting for explicit follow-up action
  const interaction = useAnnotationInteractionController()
  const {
    state: interactionState,
    setDraft: setFollowUpDraft,
    openFromSelection,
    openFollowUpFromSelection,
    openFromAnnotation,
    requestEdit,
    cancelFollowUp,
    closeAll,
    markSubmitSuccess,
    markDeleteSuccess,
    consumeExternalOpenRequest,
  } = interaction

  const pendingSelection = interactionState.pendingSelection
  const selectionMenuView = interactionState.selectionMenuView
  const followUpDraft = interactionState.followUpDraft
  const followUpMode = interactionState.followUpMode
  const activeAnnotationDetail = interactionState.activeAnnotationDetail

  const [selectionMenuShowNonce, setSelectionMenuShowNonce] = useState(0)
  const [selectionMenuTransitionConfig, setSelectionMenuTransitionConfig] = useState<IslandTransitionConfig>(
    buildAnnotationChipEntryTransition()
  )
  const [annotationOverlay, setAnnotationOverlay] = useState<{ rects: AnnotationOverlayRect[]; chips: AnnotationOverlayChip[] }>({ rects: [], chips: [] })
  const contentRef = useRef<HTMLDivElement>(null)
  const contentLayerRef = useRef<HTMLDivElement>(null)
  const lastPointerRef = useRef<PointerSnapshot | null>(null)
  const dragStartPointerRef = useRef<PointerSnapshot | null>(null)
  const selectionStartedInContentRef = useRef(false)

  const canAnnotate = canAnnotateMessage({
    hasAddAnnotationHandler: !!onAddAnnotation,
    hasMessageId: !!messageId,
    isStreaming,
  })
  const allowAnnotationIsland = annotationInteractionMode === 'interactive'

  const closeSelectionMenu = useCallback(() => {
    closeAll()
  }, [closeAll])

  const isTargetInsideAnnotationIsland = useCallback((target: Node | null): boolean => {
    if (!target) return false
    const element = target instanceof Element ? target : target.parentElement
    if (!element) return false
    return !!element.closest('[data-ca-annotation-island="true"]')
  }, [])

  const triggerSelectionMenuEntryReplay = useCallback(() => {
    setSelectionMenuShowNonce((prev) => prev + 1)
  }, [])

  const activeMenuAnchor = useMemo(() => {
    return getAnnotationInteractionAnchor(interactionState)
  }, [interactionState])

  const selectionMenuSourceKey = useMemo(() => {
    const messageScope = messageId ?? 'no-message'
    return getAnnotationInteractionSourceKey(interactionState, messageScope)
  }, [interactionState, messageId])

  const {
    renderAnchor: selectionMenuRenderAnchor,
    renderSourceKey: selectionMenuRenderSourceKey,
    isVisible: isSelectionMenuVisible,
    openedAtRef: selectionMenuOpenedAtRef,
    handleExitComplete: handleSelectionMenuExitComplete,
    resetPresentation,
  } = useAnnotationIslandPresentation({
    anchor: activeMenuAnchor,
    sourceKey: selectionMenuSourceKey,
  })

  // The links to passages lead into documents of this workspace: a copy keeps their words
  const handleCopy = useCallback(() => copy(() => copyAnswer(withoutPassages(text), contentRef.current)), [copy, text])

  const renderedAnnotations = useMemo(() => {
    const persisted = annotations ?? []

    if (!pendingSelection || selectionMenuView !== 'confirm-follow-up' || !messageId) {
      return persisted
    }

    if (hasExistingTextRangeAnnotation(persisted, pendingSelection.start, pendingSelection.end)) {
      return persisted
    }

    return [
      ...persisted,
      createSelectionPreviewAnnotation(messageId, pendingSelection, sessionId ?? ''),
    ]
  }, [annotations, pendingSelection, selectionMenuView, messageId])

  const activeAnnotation = useMemo(() => {
    if (!activeAnnotationDetail) return null
    return (annotations ?? []).find(annotation => annotation.id === activeAnnotationDetail.annotationId) ?? null
  }, [annotations, activeAnnotationDetail])

  useEffect(() => {
    if (!activeAnnotationDetail) return
    if (!activeAnnotation) {
      closeSelectionMenu()
    }
  }, [activeAnnotationDetail, activeAnnotation, closeSelectionMenu])

  useEffect(() => {
    const root = contentLayerRef.current
    if (!root) {
      setAnnotationOverlay({ rects: [], chips: [] })
      return
    }

    const computeGeometry = () => {
      if (!renderedAnnotations.length) return { rects: [], chips: [] }
      const geometry = computeAnnotationOverlayGeometry({
        root,
        renderedAnnotations,
        persistedAnnotations: annotations,
      })
      if (process.env.NODE_ENV !== 'production' && geometry.unresolved.length > 0) {
        console.debug('[annotations] unresolved annotations', {
          count: geometry.unresolved.length,
          ids: geometry.unresolved.map(item => item.annotation.id),
          reasons: geometry.unresolved.map(item => item.reason),
        })
      }
      return { rects: geometry.rects, chips: geometry.chips }
    }

    // Full recompute: rewrites block-marker DOM. Used for content/annotation changes.
    const recomputeOverlay = () => {
      clearAnnotationMarks(root)
      clearBlockAnnotationMarkers(root)

      if (!renderedAnnotations.length) {
        setAnnotationOverlay({ rects: [], chips: [] })
        return
      }

      const next = computeGeometry()
      for (const annotation of renderedAnnotations) {
        applyBlockAnnotationMarker(root, annotation)
      }
      setAnnotationOverlay(next)
    }

    // Fast path: coordinates only, no DOM mutation. Used by scroll/resize.
    const recomputeOverlayCoords = () => {
      if (!renderedAnnotations.length) return
      setAnnotationOverlay(computeGeometry())
    }

    let rafId: number | null = null
    const scheduleCoordsRecompute = () => {
      if (rafId != null) return
      rafId = requestAnimationFrame(() => {
        rafId = null
        recomputeOverlayCoords()
      })
    }

    recomputeOverlay()
    window.addEventListener('resize', scheduleCoordsRecompute)
    // Capture-phase: scroll events don't bubble, but capture-phase listeners on
    // ancestors fire for descendant scrolls — so this catches the overflow-auto
    // viewport inside MarkdownDocBlock (and any future nested scroll surface).
    root.addEventListener('scroll', scheduleCoordsRecompute, { capture: true, passive: true })
    return () => {
      if (rafId != null) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', scheduleCoordsRecompute)
      root.removeEventListener('scroll', scheduleCoordsRecompute, { capture: true } as EventListenerOptions)
    }
  }, [annotations, renderedAnnotations, text, displayedText, isStreaming])

  useEffect(() => {
    if (!canAnnotate) {
      closeSelectionMenu()
    }
  }, [canAnnotate, closeSelectionMenu])

  useEffect(() => {
    // Session switches should fully reset local island UI state to avoid stale
    // "hot" instances suppressing entry animations in the newly focused session.
    closeSelectionMenu()
    resetPresentation()
    dragStartPointerRef.current = null
    lastPointerRef.current = null
  }, [sessionId, closeSelectionMenu, resetPresentation])

  useEffect(() => {
    if (!hasAnnotationInteraction(interactionState) || !isSelectionMenuVisible) return

    const handleSelectionChange = () => {
      if (Date.now() - selectionMenuOpenedAtRef.current < 180) {
        return
      }

      const root = contentLayerRef.current
      if (!root) {
        closeSelectionMenu()
        return
      }

      const selection = window.getSelection()
      // Keep the island open if selection was programmatically cleared by a render update.
      // This happens during streaming/DOM reconciliation and should not dismiss follow-up UI.
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return
      }

      const range = selection.getRangeAt(0)
      const common = range.commonAncestorContainer
      const commonElement = common.nodeType === Node.ELEMENT_NODE
        ? common as Element
        : common.parentElement

      // Selecting text inside the island (e.g. follow-up textarea) should not close it.
      if (commonElement && isTargetInsideAnnotationIsland(commonElement)) {
        return
      }

      if (!root.contains(common)) {
        closeSelectionMenu()
      }
    }

    document.addEventListener('selectionchange', handleSelectionChange)
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange)
    }
  }, [interactionState, isSelectionMenuVisible, closeSelectionMenu, isTargetInsideAnnotationIsland, selectionMenuOpenedAtRef])

  const handleOpenFollowUpView = useCallback(() => {
    if (!pendingSelection) return

    // Native browser selection steals typing focus from the follow-up textarea.
    // Keep semantic selection in pendingSelection and clear only the DOM selection.
    clearDomSelection()
    openFollowUpFromSelection()
  }, [pendingSelection, openFollowUpFromSelection])

  // Reply to the selected part of the answer (the chat binds ChatReplyContext)
  const selectionReplier = React.useContext(ChatReplyContext)
  const handleReplyToSelection = useMemo(() => {
    if (!selectionReplier || !messageId || isStreaming) return undefined
    return () => {
      const selected = pendingSelection?.selectedText
      if (!selected?.trim()) return
      const ref = buildReplyRef({ messageId, role: 'assistant', content: text, selection: selected })
      clearDomSelection()
      closeSelectionMenu()
      if (ref) selectionReplier.reply(ref)
    }
  }, [selectionReplier, messageId, isStreaming, pendingSelection, text, closeSelectionMenu])

  // One action on selected words, as in Claude: Reply (plans keep Follow-up). Notes made before stay
  // shown and open as they did.
  const selectionFollowUp = selectionOffersFollowUp({ isPlan: variant === 'plan', canReply: !!handleReplyToSelection })

  const handleRequestFollowUpEdit = useCallback(() => {
    requestEdit()
  }, [requestEdit])

  const saveFollowUp = useCallback(async (note: string): Promise<{
    messageId: string
    annotationId: string
    note: string
    selectedText: string
  } | null> => {
    const normalizedNote = note.trim()

    if (!messageId) return null

    if (activeAnnotationDetail) {
      if (!onUpdateAnnotation || !activeAnnotation) {
        closeSelectionMenu()
        return null
      }

      const existingOtherBodies = activeAnnotation.body.filter(body => body.type !== 'highlight' && body.type !== 'note')
      const nextBody: AnnotationV1['body'] = [
        { type: 'highlight' },
        ...(normalizedNote.length > 0 ? [{ type: 'note', text: normalizedNote, format: 'plain' } as const] : []),
        ...existingOtherBodies,
      ]

      const nextMeta = { ...(activeAnnotation.meta ?? {}) }
      delete nextMeta.followUp

      try {
        await Promise.resolve(onUpdateAnnotation(messageId, activeAnnotationDetail.annotationId, {
          body: nextBody,
          intent: normalizedNote.length > 0 ? 'comment' : 'highlight',
          updatedAt: Date.now(),
          meta: normalizedNote.length > 0
            ? {
                ...nextMeta,
                followUp: {
                  text: normalizedNote,
                  updatedAt: Date.now(),
                },
              }
            : (Object.keys(nextMeta).length > 0 ? nextMeta : undefined),
        }))
      } catch {
        return null
      }

      markSubmitSuccess()

      if (normalizedNote.length === 0) return null

      return {
        messageId,
        annotationId: activeAnnotationDetail.annotationId,
        note: normalizedNote,
        selectedText: extractAnnotationSelectedText(activeAnnotation, text),
      }
    }

    if (!onAddAnnotation || !pendingSelection) return null

    if (hasExistingTextRangeAnnotation(annotations, pendingSelection.start, pendingSelection.end)) {
      closeSelectionMenu()
      return null
    }

    const annotation = createTextSelectionAnnotation(messageId, pendingSelection, normalizedNote, sessionId ?? '')

    try {
      await Promise.resolve(onAddAnnotation(messageId, annotation))
    } catch {
      return null
    }

    markSubmitSuccess()
    clearDomSelection()

    if (normalizedNote.length === 0) return null

    return {
      messageId,
      annotationId: annotation.id,
      note: normalizedNote,
      selectedText: pendingSelection.selectedText,
    }
  }, [
    messageId,
    activeAnnotationDetail,
    activeAnnotation,
    onUpdateAnnotation,
    onAddAnnotation,
    pendingSelection,
    annotations,
    closeSelectionMenu,
    sessionId,
    markSubmitSuccess,
    text,
  ])

  const handleSubmitFollowUp = useCallback((note: string) => {
    void saveFollowUp(note)
  }, [saveFollowUp])

  const handleSubmitAndSendFollowUp = useCallback((note: string) => {
    void saveFollowUp(note).then((savedFollowUp) => {
      if (!savedFollowUp) return
      onSaveAndSendFollowUp?.(savedFollowUp)
    })
  }, [saveFollowUp, onSaveAndSendFollowUp])

  const handleCancelFollowUp = useAnnotationCancelRestore({
    contentRootRef: contentLayerRef,
    cancelFollowUp,
  })

  const handleOpenAnnotationDetail = useCallback((
    annotationId: string,
    index: number,
    anchorX: number,
    anchorY: number,
    mode: AnnotationIslandMode = 'view'
  ) => {
    if (!allowAnnotationIsland) return

    const annotation = (annotations ?? []).find(item => item.id === annotationId)
    const noteText = annotation ? getAnnotationNoteText(annotation) : ''

    const transition = buildAnnotationChipEntryTransition()

    setSelectionMenuTransitionConfig(transition)
    triggerSelectionMenuEntryReplay()
    openFromAnnotation({ annotationId, index, anchorX, anchorY }, noteText, mode)
  }, [allowAnnotationIsland, annotations, triggerSelectionMenuEntryReplay, openFromAnnotation])

  useEffect(() => {
    if (!allowAnnotationIsland) return

    const contentRect = contentLayerRef.current?.getBoundingClientRect()
    const fallbackAnchor = {
      x: contentRect ? contentRect.left + contentRect.width / 2 : window.innerWidth / 2,
      y: contentRect ? contentRect.top + 20 : Math.max(24, window.innerHeight * 0.2),
    }

    const consumed = consumeExternalOpenRequest(openAnnotationRequest, {
      messageId,
      annotations,
      getNoteText: getAnnotationNoteText,
      fallbackAnchor,
    })

    if (!consumed) return

    setSelectionMenuTransitionConfig(buildAnnotationChipEntryTransition())
    triggerSelectionMenuEntryReplay()
  }, [
    allowAnnotationIsland,
    openAnnotationRequest,
    messageId,
    annotations,
    consumeExternalOpenRequest,
    triggerSelectionMenuEntryReplay,
  ])

  const handleDeleteActiveAnnotation = useCallback(() => {
    if (!onRemoveAnnotation || !messageId || !activeAnnotationDetail) return

    onRemoveAnnotation(messageId, activeAnnotationDetail.annotationId)
    markDeleteSuccess()
  }, [onRemoveAnnotation, messageId, activeAnnotationDetail, markDeleteSuccess])

  const handleSelectionPointerDown = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    selectionStartedInContentRef.current = true
    const snapshot = {
      x: event.clientX,
      y: event.clientY,
      ts: Date.now(),
    }

    dragStartPointerRef.current = snapshot
    lastPointerRef.current = snapshot
  }, [])

  const showSelectionMenuFromCurrentSelection = useCallback(() => {
    const root = contentLayerRef.current
    if (!root) return

    requestAnimationFrame(() => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        closeSelectionMenu()
        return
      }

      const range = selection.getRangeAt(0)
      if (!root.contains(range.commonAncestorContainer)) {
        closeSelectionMenu()
        return
      }

      const start = resolveNodeOffset(root, range.startContainer, range.startOffset)
      const end = resolveNodeOffset(root, range.endContainer, range.endOffset)
      if (start == null || end == null || end <= start) {
        closeSelectionMenu()
        return
      }

      const selectedText = range.toString()
      if (!selectedText || !/\S/.test(selectedText)) {
        closeSelectionMenu()
        return
      }

      if (hasExistingTextRangeAnnotation(annotations, start, end)) {
        closeSelectionMenu()
        return
      }

      const fullText = getCanonicalText(root)
      const prefix = fullText.slice(Math.max(0, start - ANNOTATION_PREFIX_SUFFIX_WINDOW), start)
      const suffix = fullText.slice(end, end + ANNOTATION_PREFIX_SUFFIX_WINDOW)

      // Prefer fragmented client rects over union bounds for wrapped selections.
      // The union rect often produces an x-axis anchor that feels detached.
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0)
      const pointer = lastPointerRef.current
      const hasRecentPointer = Boolean(pointer && (Date.now() - pointer.ts) <= SELECTION_POINTER_MAX_AGE_MS)
      const pointerX = hasRecentPointer && pointer ? pointer.x : null
      const pointerY = hasRecentPointer && pointer ? pointer.y : null

      let anchorRect: DOMRect
      if (rects.length > 0) {
        if (pointerY != null) {
          const rowCandidates = rects.filter(rect => pointerY >= rect.top && pointerY <= rect.bottom)

          if (rowCandidates.length > 0) {
            if (pointerX != null) {
              const xContaining = rowCandidates.filter(rect => pointerX >= rect.left && pointerX <= rect.right)
              if (xContaining.length > 0) {
                anchorRect = xContaining.reduce((best, rect) => (rect.width > best.width ? rect : best))
              } else {
                anchorRect = rowCandidates.reduce((best, rect) => {
                  const bestDistance = Math.min(Math.abs(pointerX - best.left), Math.abs(pointerX - best.right))
                  const rectDistance = Math.min(Math.abs(pointerX - rect.left), Math.abs(pointerX - rect.right))
                  return rectDistance < bestDistance ? rect : best
                })
              }
            } else {
              anchorRect = rowCandidates.reduce((best, rect) => (rect.width > best.width ? rect : best))
            }
          } else {
            anchorRect = rects.reduce((best, rect) => {
              const bestDistance = Math.abs((best.top + best.bottom) / 2 - pointerY)
              const rectDistance = Math.abs((rect.top + rect.bottom) / 2 - pointerY)
              return rectDistance < bestDistance ? rect : best
            })
          }
        } else {
          anchorRect = rects.reduce((best, rect) => (rect.top < best.top ? rect : best))
        }
      } else {
        anchorRect = range.getBoundingClientRect()
      }

      const anchorRowRects = rects.length > 0
        ? rects.filter(rect => Math.abs(rect.top - anchorRect.top) <= 2)
        : []
      const clampRects = anchorRowRects.length > 0 ? anchorRowRects : (rects.length > 0 ? rects : [anchorRect])

      const selectionMinX = Math.min(...clampRects.map(rect => rect.left))
      const selectionMaxX = Math.max(...clampRects.map(rect => rect.right))

      // Prefer mouse-release position, but clamp to the chosen anchor row so
      // multiline selections stay attached to actual text on that line.
      const anchorX = pointerX != null
        ? clamp(pointerX, selectionMinX, selectionMaxX)
        : (anchorRect.left + (anchorRect.width / 2))
      const anchorY = anchorRect.top - 8

      const transition = buildSelectionEntryTransition(dragStartPointerRef.current, pointer)

      setSelectionMenuTransitionConfig(transition)
      triggerSelectionMenuEntryReplay()
      openFromSelection({
        start,
        end,
        selectedText,
        prefix,
        suffix,
        anchorX,
        anchorY,
      })
      dragStartPointerRef.current = null
    })
  }, [annotations, closeSelectionMenu, triggerSelectionMenuEntryReplay, openFromSelection])

  const handleTextSelection = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (!canAnnotate || !onAddAnnotation || !messageId) return
    const root = contentLayerRef.current
    if (!root) return

    if (shouldIgnoreSelectionMouseUpTarget(event.target)) {
      selectionStartedInContentRef.current = false
      return
    }

    // Mouseup location reflects the user's final intent for popup anchoring.
    lastPointerRef.current = {
      x: event.clientX,
      y: event.clientY,
      ts: Date.now(),
    }

    // Block annotation gesture: Shift+click on a block wrapper
    if (event.shiftKey) {
      const targetElement = event.target instanceof Element ? event.target : null
      const blockElement = targetElement?.closest<HTMLElement>('[data-ca-block-path]')
      if (blockElement) {
        const blockPath = blockElement.getAttribute('data-ca-block-path') || ''
        const blockType = blockElement.getAttribute('data-ca-block-type') || 'paragraph'
        const blockId = blockElement.getAttribute('data-ca-block-id') || undefined

        if (blockPath) {
          const alreadyExists = (annotations ?? []).some(annotation => {
            const blockSelector = annotation.target.selectors.find(s => s.type === 'block') as Extract<
              AnnotationV1['target']['selectors'][number],
              { type: 'block' }
            > | undefined
            if (!blockSelector) return false
            if (blockId && blockSelector.blockId) return blockSelector.blockId === blockId
            return blockSelector.path === blockPath
          })

          if (!alreadyExists) {
            const annotation: AnnotationV1 = {
              id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              schemaVersion: 1,
              createdAt: Date.now(),
              intent: 'highlight',
              body: [{ type: 'highlight' }],
              target: {
                source: {
                  sessionId: '',
                  messageId,
                },
                selectors: [
                  {
                    type: 'block',
                    blockType: blockType as Extract<AnnotationV1['target']['selectors'][number], { type: 'block' }>['blockType'],
                    path: blockPath,
                    ...(blockId ? { blockId } : {}),
                  },
                ],
              },
              style: { color: 'yellow' },
            }
            onAddAnnotation(messageId, annotation)
          }
        }
      }
      selectionStartedInContentRef.current = false
      closeSelectionMenu()
      return
    }

    selectionStartedInContentRef.current = false
    showSelectionMenuFromCurrentSelection()
  }, [canAnnotate, onAddAnnotation, messageId, annotations, showSelectionMenuFromCurrentSelection, closeSelectionMenu])

  useEffect(() => {
    if (!canAnnotate || !onAddAnnotation || !messageId) return

    const handleDocumentMouseUp = (event: MouseEvent) => {
      if (!selectionStartedInContentRef.current) return
      selectionStartedInContentRef.current = false

      // Mouseup location reflects the user's final intent for popup anchoring.
      lastPointerRef.current = {
        x: event.clientX,
        y: event.clientY,
        ts: Date.now(),
      }

      const root = contentLayerRef.current
      if (!root) return

      const target = event.target as Node | null
      if (target && root.contains(target)) {
        // In-bounds mouseup is already handled by onMouseUp on the content container.
        return
      }

      showSelectionMenuFromCurrentSelection()
    }

    document.addEventListener('mouseup', handleDocumentMouseUp)
    return () => {
      document.removeEventListener('mouseup', handleDocumentMouseUp)
    }
  }, [canAnnotate, onAddAnnotation, messageId, showSelectionMenuFromCurrentSelection])

  const handleSelectionMenuRequestBack = useCallback((): boolean => {
    if (selectionMenuView !== 'compact') {
      handleCancelFollowUp()
      return true
    }

    // Esc on the menu itself (Reply / Follow-up) closes it: its cancel only went back to it
    closeSelectionMenu()
    return true
  }, [selectionMenuView, handleCancelFollowUp, closeSelectionMenu])

  useAnnotationIslandEvents({
    enabled: allowAnnotationIsland && hasAnnotationInteraction(interactionState) && isSelectionMenuVisible,
    openedAtRef: selectionMenuOpenedAtRef,
    isCompactView: selectionMenuView === 'compact',
    isTargetInsideAnnotationIsland,
    onBack: handleSelectionMenuRequestBack,
    onClose: closeSelectionMenu,
  })

  const selectionMenu = allowAnnotationIsland ? (
    <AnnotationIslandMenu
      anchor={selectionMenuRenderAnchor}
      sourceKey={selectionMenuRenderSourceKey}
      replayNonce={selectionMenuShowNonce}
      isVisible={isSelectionMenuVisible}
      activeView={selectionMenuView}
      mode={followUpMode}
      draft={followUpDraft}
      onDraftChange={setFollowUpDraft}
      onOpenFollowUp={selectionFollowUp ? handleOpenFollowUpView : undefined}
      onReply={handleReplyToSelection}
      onCancel={handleCancelFollowUp}
      onRequestBack={handleSelectionMenuRequestBack}
      onRequestEdit={handleRequestFollowUpEdit}
      onSubmit={handleSubmitFollowUp}
      onSubmitAndSend={handleSubmitAndSendFollowUp}
      onDelete={activeAnnotationDetail ? handleDeleteActiveAnnotation : undefined}
      sendMessageKey={sendMessageKey}
      transitionConfig={selectionMenuTransitionConfig}
      onExitComplete={handleSelectionMenuExitComplete}
      usePortal={shouldRenderAnnotationIslandInPortal('turncard')}
    />
  ) : null

  const annotationOverlayLayer = (
    <AnnotationOverlayLayer
      rects={annotationOverlay.rects}
      chips={annotationOverlay.chips}
      annotations={renderedAnnotations}
      getTooltipText={(annotation) => formatAnnotationFollowUpTooltipText(annotation)}
      allowChipOpen={allowAnnotationIsland}
      onChipOpen={({ annotationId, index, anchorX, anchorY, mode }) => {
        handleOpenAnnotationDetail(annotationId, index, anchorX, anchorY, mode)
      }}
    />
  )

  const isCompleted = !isStreaming
  const runCommand = useRunCommand()

  // Save as artifact (ART-31): the answer's menu and its blocks' toolbars, once the answer is settled
  const saver = React.useContext(ChatSaveAsArtifactContext)
  const saveTarget = saver && (isCompleted || variant === 'plan') && sessionId && messageId && text.trim() ? { sessionId, messageId, text: withoutPassages(text) } : null
  const saveAnswer = saveTarget ? () => saver!.saveAnswer(saveTarget) : undefined
  const saveBlock = React.useMemo(
    () => (saver && saveTarget ? (request: SaveBlockRequest) => saver.saveBlock(saveTarget, request) : null),
    // The target's fields, not the object, which is new on every render
    [saver, saveTarget?.sessionId, saveTarget?.messageId, saveTarget?.text],
  )

  // The card of an answer to a question about data says where it stands (WIS-5)
  const isReady = isCompleted || variant === 'plan'
  const answerAt = React.useMemo(() => (isReady && sessionId && messageId ? { sessionId, messageId } : null), [isReady, sessionId, messageId])

  // Reply: the footer's button quotes the whole answer once it is settled
  const replier = React.useContext(ChatReplyContext)
  const replyToAnswer = replier && isCompleted && messageId && text.trim()
    ? () => {
      const ref = buildReplyRef({ messageId, role: 'assistant', content: text })
      if (ref) replier.reply(ref)
    }
    : undefined

  // While buffering, return null - TurnCard will show a subtle indicator instead
  if (isBuffering) {
    return null
  }

  const isPlan = variant === 'plan'
  // Completed responses and plans get the full text, the footer actions and the fullscreen
  // reader; a streaming response shows the throttled text only.
  const isSettled = isCompleted || isPlan

  const acceptLabel = hasActiveFollowUpAnnotations ? t('plan.acceptAndSendFollowups') : t('plan.acceptPlan')
  const acceptOptionLabel = hasActiveFollowUpAnnotations ? t('plan.acceptAndSendFollowups') : t('plan.accept')
  const canAcceptPlan = isPlan && !planExit && showAcceptPlan && !!onAccept && !!onAcceptWithCompact
  // plan_exit (MSH-02): Proceed / Review / Start a new session, or the answer given
  const planExitActive = isPlan && planExit && !planDecision && isLastResponse && !!onPlanExitChoice
  const planExitFooter = isPlan && planExit ? (
    planDecision ? <PlanExitDecision decision={planDecision} review={planReview} /> : (
      <PlanExitChoices
        busy={planPreviewDock?.busy}
        active={isLastResponse}
        comments={planPreviewDock ? documentComments.filter(comment => !comment.applied) : planComments}
        feedback={planFeedback}
        reviewOpen={planReviewOpen}
        onToggleReview={() => {
          if (planPreviewDock && messageId) {
            planPreviewDock.open(messageId)
            setPlanReviewOpen(open => isDockPreviewOpen ? !open : true)
          } else setPlanReviewOpen(open => !open)
        }}
        onChoose={onPlanExitChoice}
        mayProceed={planMayProceed}
      />
    )
  ) : undefined
  // Below the plan: the Review box while it is open, the words sent once answered
  const planExitBelow = isPlan && planExit && !planPreviewDock ? (
    planDecision ? <PlanExitReviewEcho review={planReview} />
      : planExitActive && planReviewOpen ? (
        <PlanExitReviewPanel
          comments={planComments}
          feedback={planFeedback}
          onFeedbackChange={setPlanFeedback}
          onRemoveComment={onRemoveAnnotation && messageId ? id => onRemoveAnnotation(messageId, id) : undefined}
          commentHint={isPreviewOpen ? t('markdownReview.commentLabel') : undefined}
          onSubmit={review => onPlanExitChoice!('refine', review)}
        />
      ) : null
  ) : null

  // Answer body: plain copy on the transcript (no card, no inner scroll cap). The fullscreen
  // action moved into the footer, so the first mermaid block keeps its own expand button.
  const body = (
    <div
      ref={contentRef}
      data-search-root="response"
      onMouseDown={handleSelectionPointerDown}
      onMouseUp={handleTextSelection}
      className={cn(ANSWER_PROSE, isPlan && 'px-4 py-3', !isSettled && hasMountedRef.current && ANSWER_BLOCK_IN)}
    >
      <div ref={contentLayerRef} className="relative">
        <MarkdownAnswerContext.Provider value={answerAt}>
          <MarkdownBlockSaveContext.Provider value={saveBlock}>
            <Markdown
              mode="minimal"
              onUrlClick={onOpenUrl}
              onFileClick={onOpenFile}
              hideFirstMermaidExpand={false}
              lineBreaks={!isPlan}
              streamingFade={!isSettled && hasMountedRef.current}
            >
              {isSettled ? text : displayedText}
            </Markdown>
          </MarkdownBlockSaveContext.Provider>
        </MarkdownAnswerContext.Provider>
        {annotationOverlayLayer}
      </div>
    </div>
  )

  // Desktop footer: Copy and the time (+ a closed plan's Open preview, its choices or Accept Plan).
  // A plan's preview opens by itself beside the chat; Open preview brings it back once closed.
  // Compact mode keeps message chrome minimal: only the Accept-Plan drawer below.
  const footer = isSettled && !compactMode ? (
    <ResponseFooter
      variant={isPlan ? 'plan' : 'answer'}
      copied={copied}
      onCopy={handleCopy}
      timestamp={timestamp}
      onSaveAsArtifact={saveAnswer}
      leading={reactions?.button}
      onReply={replyToAnswer}
      onOpenPreview={isPlan && !isPreviewOpen ? () => {
        if (planExitActive && !planPreviewDock) setPlanReviewOpen(true)
        if (messageId && planPreviewDock) planPreviewDock.open(messageId)
        else setIsFullscreen(true)
      } : undefined}
      trailing={(isDockPreviewOpen ? undefined : planExitFooter) ?? (canAcceptPlan ? (
        <div
          className={cn(
            'transition-[opacity,visibility] duration-fast ease-out',
            isLastResponse ? 'visible opacity-100' : 'invisible pointer-events-none opacity-0'
          )}
        >
          <AcceptPlanDropdown
            onAccept={onAccept!}
            onAcceptWithCompact={onAcceptWithCompact!}
            acceptLabel={acceptLabel}
            acceptOptionLabel={acceptOptionLabel}
          />
        </div>
      ) : undefined)}
    />
  ) : null

  // Compact footer — Accept Plan only (mobile / auto-compact / popover).
  // Uses a bottom-sheet drawer to match the CompactPermissionModeSelector
  // / CompactModelSelector pattern. Guarded by isLastResponse so older
  // plans don't render an empty strip with a hidden-but-focusable button.
  const compactFooter = isSettled && compactMode && planExitFooter && !isDockPreviewOpen ? (
    <div className="flex items-center justify-end border-t border-subtle px-2 py-1.5">{planExitFooter}</div>
  ) : isSettled && compactMode && canAcceptPlan && isLastResponse ? (
    <div className="flex items-center justify-end border-t border-subtle px-2 py-1.5">
      <CompactAcceptPlanDrawer
        onAccept={onAccept!}
        onAcceptWithCompact={onAcceptWithCompact!}
        acceptLabel={acceptLabel}
        acceptOptionLabel={acceptOptionLabel}
      />
    </div>
  ) : null

  // The plan's preview (beside the chat, or full screen where there is no side panel)
  const preview = isSettled && isPlan ? (
    <DocumentFormattedMarkdownOverlay
      content={previewText}
      isOpen={isPreviewOpen}
      inline={isDockPreviewOpen}
      onClose={() => isDockPreviewOpen ? planPreviewDock?.close() : setIsFullscreen(false)}
      variant={isPlan ? 'plan' : undefined}
      reviewPanel={isPlan && planExit ? (
        <>
          {planPreviewDock && messageId ? (
            <>
              {previewChanged && <p role="status" className="px-4 pb-3 text-label-sm">{planPreviewDock.error ?? t('turnCard.plan.refreshingThePlan')}</p>}
              <div hidden={previewChanged}><PlanDocumentReview key={messageId} storageKey={`nexgile:plan-review:${placed(`${sessionId}:${messageId}`)}`}
                open={planReviewOpen} onClose={() => setPlanReviewOpen(false)}
                toolbar={<>{planExitFooter}{planDecision && <button type="button" data-plan-exit-choice="refine" aria-expanded={planReviewOpen} onClick={() => setPlanReviewOpen(open => !open)} className="rounded-md bg-fill-hover px-2.5 py-1.5 text-label">{t('plan.exit.review')}</button>}</>}
                comments={documentComments} externalBusy={planPreviewDock.busy}
                onFeedbackChange={setPlanFeedback}
                onEdit={(action, entry) => planPreviewDock.edit(messageId, action, entry?.quote, entry?.instruction, entry?.id)}
                onRemoveComment={onRemoveAnnotation ? id => onRemoveAnnotation(messageId, id) : undefined} /></div>
            </>
          ) : previewChanged ? (
            <p role="status" className="px-4 pb-3 text-label-sm text-secondary">
              {planPreviewDock?.error ?? t('turnCard.plan.thePlanHasChangedReviewControls')}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap justify-end gap-2 px-3 pb-3">{planExitFooter}</div>
              {planExitBelow}
            </>
          )}
        </>
      ) : undefined}
      onOpenUrl={onOpenUrl}
      onOpenFile={onOpenFile}
      sessionId={sessionId}
      messageId={messageId}
      annotations={annotations}
      onAddAnnotation={previewChanged || planPreviewDock?.busy ? undefined : onAddAnnotation && ((id, annotation) => {
        onAddAnnotation(id, annotation)
        if (isPlan && planExit && planPreviewDock) setPlanReviewOpen(true)
      })}
      onRemoveAnnotation={onRemoveAnnotation}
      onUpdateAnnotation={onUpdateAnnotation}
      sendMessageKey={sendMessageKey}
      openAnnotationRequest={openAnnotationRequest}
      isStreaming={isStreaming}
    />
  ) : null

  return (
    // A streaming answer's code blocks offer no "Run in background": half a command must never run
    <RunCommandProvider value={isStreaming ? null : runCommand}>
      {isPlan ? (
        // Plan: raised card with a header; the footer holds the primary Accept action
        <div className="group/answer overflow-hidden rounded-lg bg-raised shadow-elev-1">
          <div className="flex h-9 select-none items-center gap-2 border-b border-subtle px-4 text-label">
            <ListTodo aria-hidden className={cn(SIZE_CONFIG.iconSize, 'text-secondary')} />
            <span className="font-medium text-foreground">{t('turnCard.plan')}</span>
          </div>
          {body}
          {isSettled && reactions?.bar && <div className="px-4 pb-2">{reactions.bar}</div>}
          {footer}
          {compactFooter}
          {!isPreviewOpen && planExitBelow}
        </div>
      ) : (
        <div className="group/answer flex min-w-0 flex-col gap-2">
          {body}
          {isSettled && <PassageHint text={text} />}
          {isSettled && beforeFooter}
          {isSettled && reactions?.bar}
          {isSettled && isLastResponse && <NextSteps text={text} onSave={saveAnswer} />}
          {footer}
        </div>
      )}

      {isDockPreviewOpen
        ? planPreviewDock?.container && createPortal(preview, planPreviewDock.container)
        : preview}
      {selectionMenu}
    </RunCommandProvider>
  )
}

// ============================================================================
// Main Component
// ============================================================================

/**
 * TurnCard - Email-like display for one assistant turn
 *
 * Batches all activities (tools, thinking) into a collapsible section
 * with the final response displayed separately below.
 *
 * Memoized to prevent re-renders of completed turns during session switches.
 * Only complete, non-streaming turns are memoized - active turns always re-render.
 */
/**
 * The model's words between its steps. A reply streams here until it is known to be the answer,
 * so words still streaming come into view as an answer's do (a few per beat, fading in).
 */
function TurnCommentary({ text, streaming, onOpenUrl, onOpenFile }: {
  text: string
  streaming: boolean
  onOpenUrl?: (url: string) => void
  onOpenFile?: (path: string) => void
}) {
  // Text there when it mounts (a session switch mid-stream) shows at once, without the fade
  const mountedRef = useRef(false)
  useEffect(() => { mountedRef.current = true }, [])
  const shown = useStreamReveal(text, streaming)
  return (
    <div className={cn(ANSWER_PROSE, 'select-text')} data-turn-commentary="true">
      <Markdown mode="minimal" onUrlClick={onOpenUrl} onFileClick={onOpenFile} hideFirstMermaidExpand={false} lineBreaks streamingFade={streaming && mountedRef.current}>
        {shown}
      </Markdown>
    </div>
  )
}

export const TurnCard = React.memo(function TurnCard({
  sessionId,
  turnId,
  activities,
  response,
  intent,
  isStreaming,
  isComplete,
  defaultExpanded = false,
  isExpanded: externalIsExpanded,
  onExpandedChange,
  expandedActivityGroups: externalExpandedActivityGroups,
  onExpandedActivityGroupsChange,
  onOpenFile,
  onOpenUrl,
  onOpenDetails,
  onOpenActivityDetails,
  onOpenMultiFileDiff,
  changesAction,
  hasEditOrWriteActivities,
  todos,
  renderActionsMenu,
  onAcceptPlan,
  onAcceptPlanWithCompact,
  onPlanExitChoice,
  planMayProceed,
  onOpenUiPreview,
  onOpenHtmlPreview,
  isLastResponse,
  sessionFolderPath,
  displayMode = 'detailed',
  animateResponse = false,
  showCommentary = false,
  shownStep,
  compactMode = false,
  onAddAnnotation,
  onRemoveAnnotation,
  onUpdateAnnotation,
  sendMessageKey = 'enter',
  onSaveAndSendFollowUp,
  hasActiveFollowUpAnnotations = false,
  openAnnotationRequest,
  annotationInteractionMode = 'interactive',
  renderReactions,
}: TurnCardProps) {
  const { t } = useTranslation()
  // Use local state if no controlled state provided
  const [localExpandedTurns, setLocalExpandedTurns] = useState<Set<string>>(() => defaultExpanded ? new Set([turnId]) : new Set())
  const isExpanded = externalIsExpanded ?? localExpandedTurns.has(turnId)

  // Track if user has toggled expansion (skip animation on initial mount)
  const hasUserToggled = useRef(false)

  // Ref for scrollable activities container (to scroll to bottom on expand)
  const activitiesContainerRef = useRef<HTMLDivElement>(null)

  // Track if component has mounted (enable fade-in for new activities after mount)
  const hasMounted = useRef(false)
  useEffect(() => {
    hasMounted.current = true
  }, [])

  const toggleExpanded = useCallback(() => {
    hasUserToggled.current = true
    const newExpanded = !isExpanded
    if (onExpandedChange) {
      onExpandedChange(newExpanded)
    } else {
      setLocalExpandedTurns(prev => {
        const next = new Set(prev)
        if (next.has(turnId)) {
          next.delete(turnId)
        } else {
          next.add(turnId)
        }
        return next
      })
    }
  }, [turnId, isExpanded, onExpandedChange])

  // Scroll to bottom of activities list when user manually expands
  // This shows the most recent step instead of the oldest
  useEffect(() => {
    if (isExpanded && hasUserToggled.current && activitiesContainerRef.current) {
      // Let the row reveal settle before scrolling
      const timer = setTimeout(() => {
        activitiesContainerRef.current?.scrollTo({
          top: activitiesContainerRef.current.scrollHeight,
          behavior: slideThere()
        })
      }, 260)
      return () => clearTimeout(timer)
    }
  }, [isExpanded])

  // Use local state for activity groups if no controlled state provided
  const [localExpandedActivityGroups, setLocalExpandedActivityGroups] = useState<Set<string>>(new Set())
  const expandedActivityGroups = externalExpandedActivityGroups ?? localExpandedActivityGroups
  const handleExpandedActivityGroupsChange = onExpandedActivityGroupsChange ?? setLocalExpandedActivityGroups

  // Check if response is in buffering state
  // No polling needed - parent updates trigger re-evaluation naturally
  const isBuffering = useMemo(
    () => isResponseBuffering(response),
    [response]
  )


  // Summary of the collapsed work log, what its steps did (text swaps in place — no per-update
  // animation). Not the turn's `intent`: that is its first step's, so a turn writing files read
  // "Check current contents".
  const workLogSummary = useMemo(() => summarizeWorkLog(activities), [activities])
  const failedCount = useMemo(() => countFailedActivities(activities), [activities])

  // Sort activities by timestamp for correct chronological order
  // This handles the live streaming case (turn-utils sorts on flush for completed turns)
  const allSortedActivities = useMemo(
    () => [...activities].sort((a, b) => a.timestamp - b.timestamp),
    [activities]
  )

  // Separate plan activities from regular activities
  // Plans are rendered as full ResponseCards, not in the collapsible activities section
  const planActivities = useMemo(
    () => allSortedActivities.filter(a => a.type === 'plan'),
    [allSortedActivities]
  )
  const sortedActivities = useMemo(
    () => allSortedActivities.filter(a => a.type !== 'plan'),
    [allSortedActivities]
  )

  // Group when the turn has subagent work: a Task/Agent call, or rows of a subagent launched in an
  // earlier turn (they would otherwise interleave with this turn's rows)
  const hasTaskSubagents = useMemo(
    () => sortedActivities.some(a => isParentTaskTool(a.toolName ?? '') || a.parentId),
    [sortedActivities]
  )

  // Group activities by parent Task for better visualization
  // Only group if there are Task subagents, otherwise keep flat for simpler view
  const groupedActivities = useMemo(
    () => hasTaskSubagents ? groupActivitiesByParent(sortedActivities) : null,
    [sortedActivities, hasTaskSubagents]
  )

  // Pre-compute which activities are last children - O(n) instead of O(n²) per-render check
  // Only used for flat view (non-grouped)
  const lastChildSet = useMemo(
    () => !hasTaskSubagents ? computeLastChildSet(sortedActivities) : new Set<string>(),
    [sortedActivities, hasTaskSubagents]
  )

  // With commentary shown: the model's words between runs of steps (null: one work log, as before).
  // Subagent work keeps the single grouped log, since its rows interleave with the parent's.
  const workParts = useMemo(() => {
    if (!showCommentary || hasTaskSubagents) return null
    const parts = splitWorkByCommentary(sortedActivities, response?.messageId)
    return parts.some(part => part.kind !== 'steps') ? parts : null
  }, [showCommentary, hasTaskSubagents, sortedActivities, response?.messageId])
  // Which runs of steps are open (by run), when commentary splits the work
  const [openParts, setOpenParts] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    if (!shownStep) return
    const part = workParts?.find(part => part.kind === 'steps' && part.activities.some(({ id }) => id === shownStep))
    if (part) setOpenParts(open => new Set(open).add(part.key))
    else if (!workParts && onExpandedChange) onExpandedChange(true)
    else if (!workParts) setLocalExpandedTurns(open => new Set(open).add(turnId))
    // Once for each link: closed again, it stays closed
  }, [shownStep])

  // Don't render if nothing to show and turn is complete
  if (activities.length === 0 && !response && isComplete) {
    return null
  }

  // A turn cut off before the agent did or wrote anything: the "Response interrupted" line under it says enough
  if (activities.length > 0 && !response && !turnDidSomething(activities)) {
    return null
  }

  // Only count non-plan activities for the collapsible section
  const hasActivities = sortedActivities.length > 0

  // No "Thinking..." row of the turn's own: the chat's live line under the last turn says
  // "Thinking…" with its twinkling star while the agent works, outside the steps box.

  const renderResponse = (resp: ResponseContent, beforeFooter?: React.ReactNode) => (
    <ResponseCard
      beforeFooter={beforeFooter}
      reactions={renderReactions && resp.messageId && !resp.isStreaming ? renderReactions(resp.messageId, resp.reactions) : undefined}
      text={resp.text}
      isStreaming={resp.isStreaming}
      streamStartTime={resp.streamStartTime}
      sessionId={sessionId}
      onOpenFile={onOpenFile}
      onOpenUrl={onOpenUrl}
      timestamp={resp.timestamp}
      variant={resp.isPlan ? 'plan' : 'response'}
      messageId={resp.messageId}
      annotations={resp.annotations}
      onAddAnnotation={onAddAnnotation}
      onRemoveAnnotation={onRemoveAnnotation}
      onUpdateAnnotation={onUpdateAnnotation}
      onSaveAndSendFollowUp={onSaveAndSendFollowUp}
      onAccept={onAcceptPlan}
      onAcceptWithCompact={onAcceptPlanWithCompact}
      isLastResponse={isLastResponse}
      compactMode={compactMode}
      sendMessageKey={sendMessageKey}
      hasActiveFollowUpAnnotations={hasActiveFollowUpAnnotations}
      openAnnotationRequest={openAnnotationRequest}
      annotationInteractionMode={annotationInteractionMode}
    />
  )

  // The files the finished turn changed: a card under its answer, as in Claude Code ("Edited 2
  // files", Undo, a row per file, See all). It replaced a "Review changes" button above the answer.
  const fileChanges = isComplete ? turnFileChanges(activities) : []
  const changesCard = fileChanges.length > 0 ? (
    <TurnChangesCard files={fileChanges} onOpenChanges={onOpenMultiFileDiff} action={changesAction} />
  ) : null

  // The pages the turn wrote or edited, each with a Preview button once the turn is done: UI
  // Designer's preview files (MSH-03) open as they always have, any other page as ART-05 (#238)
  // shows it. A UI Designer file is one page, so it gets one button.
  const previewFiles = isComplete
    ? htmlPreviewFiles(activities).filter(file => file.uiDesigner ? !!onOpenUiPreview : !!onOpenHtmlPreview)
    : []
  const openPreview = (file: HtmlPreviewFile) => {
    if (file.uiDesigner) onOpenUiPreview?.(file.path)
    else onOpenHtmlPreview?.(file)
  }

  // The Word, PowerPoint and Excel files the finished turn wrote, each as a card (ART-44)
  const officeFiles = isComplete ? turnOfficeFiles(activities) : []
  // The films of programs on the workspace's screen (MCH-7)
  const screenFilms = isComplete ? turnScreenFilms(activities) : []

  // A turn is a quiet work log + the answer, 10px apart (spec §7.4, mockup `.turn`), on the left of
  // the column with the right side free, as the person's bubble leaves the left side free
  return (
    <ShownStepContext.Provider value={shownStep}>
    <div className={cn('flex min-w-0 flex-col gap-2.5', CHAT_LAYOUT.messageMaxWidth)}>
      {/* With commentary shown: the model's words, and its steps in runs between them */}
      {workParts && workParts.map((part, index) => {
        if (part.kind === 'question') {
          return <StepPlace key={part.key} id={part.activity.id}><AnsweredQuestionCard entries={answeredQuestions(part.activity) ?? []} by={answeredByGuest(part.activity)} /></StepPlace>
        }
        if (part.kind === 'text') {
          return (
            <StepPlace key={part.key} id={part.activity.id}>
              <TurnCommentary
                text={part.activity.content ?? ''}
                streaming={part.activity.status === 'running'}
                onOpenUrl={onOpenUrl}
                onOpenFile={onOpenFile}
              />
            </StepPlace>
          )
        }
        const lastSteps = !workParts.slice(index + 1).some(p => p.kind === 'steps')
        return (
          <WorkLog
            key={part.key}
            summary={summarizeWorkLog(part.activities)}
            failedCount={countFailedActivities(part.activities)}
            isExpanded={openParts.has(part.key)}
            onToggle={() => setOpenParts(prev => {
              const next = new Set(prev)
              if (next.has(part.key)) next.delete(part.key)
              else next.add(part.key)
              return next
            })}
            actionsMenu={lastSteps ? (renderActionsMenu ? renderActionsMenu() : (
              <TurnCardActionsMenu
                onOpenDetails={onOpenDetails}
                onOpenMultiFileDiff={onOpenMultiFileDiff}
                hasEditOrWriteActivities={hasEditOrWriteActivities}
              />
            )) : undefined}
            activities={part.activities}
            groupedActivities={null}
            lastChildSet={computeLastChildSet(part.activities)}
            expandedActivityGroups={expandedActivityGroups}
            onExpandedActivityGroupsChange={handleExpandedActivityGroupsChange}
            onOpenActivityDetails={onOpenActivityDetails}
            sessionFolderPath={sessionFolderPath}
            displayMode={displayMode}
            todos={lastSteps ? todos : undefined}
            animateInserts={hasMounted.current}
          />
        )
      })}

      {/* Activity Section - excluded from search highlighting (matches ripgrep behavior) */}
      {hasActivities && !workParts && (
        <WorkLog
          summary={workLogSummary}
          failedCount={failedCount}
          isExpanded={isExpanded}
          onToggle={toggleExpanded}
          actionsMenu={renderActionsMenu ? renderActionsMenu() : (
            <TurnCardActionsMenu
              onOpenDetails={onOpenDetails}
              onOpenMultiFileDiff={onOpenMultiFileDiff}
              hasEditOrWriteActivities={hasEditOrWriteActivities}
            />
          )}
          activities={sortedActivities}
          groupedActivities={groupedActivities}
          lastChildSet={lastChildSet}
          expandedActivityGroups={expandedActivityGroups}
          onExpandedActivityGroupsChange={handleExpandedActivityGroupsChange}
          onOpenActivityDetails={onOpenActivityDetails}
          sessionFolderPath={sessionFolderPath}
          displayMode={displayMode}
          todos={todos}
          animateInserts={hasMounted.current}
          listRef={activitiesContainerRef}
        />
      )}

      {/* No answer to hold it: the changes card goes under the steps (See all reviews them, #34) */}
      {changesCard && !(response && !isBuffering) && changesCard}


      {/* Plan Activities - rendered as full ResponseCards, time-sorted with other activities */}
      {planActivities.map((planActivity, index) => (
        <div key={planActivity.id} className="select-text" data-plan-card={planActivity.id}>
          <ResponseCard
            text={planActivity.content || ''}
            isStreaming={false}
            sessionId={sessionId}
            onOpenFile={onOpenFile}
            onOpenUrl={onOpenUrl}
            timestamp={planActivity.timestamp}
            variant="plan"
            messageId={planActivity.messageId}
            annotations={planActivity.annotations}
            onAddAnnotation={onAddAnnotation}
            onRemoveAnnotation={onRemoveAnnotation}
            onUpdateAnnotation={onUpdateAnnotation}
            onSaveAndSendFollowUp={onSaveAndSendFollowUp}
            onAccept={onAcceptPlan}
            onAcceptWithCompact={onAcceptPlanWithCompact}
            showAcceptPlan={!planActivity.planAnswered}
            planExit={planActivity.planExit}
            planDecision={planActivity.planDecision}
            planReview={planActivity.planReview}
            onPlanExitChoice={onPlanExitChoice && (planActivity.messageId ?? planActivity.id)
              ? (choice, review) => onPlanExitChoice(planActivity.messageId ?? planActivity.id, choice, review)
              : undefined}
            planMayProceed={planMayProceed}
            isLastResponse={planActivity.isLatestPlan ?? (isLastResponse && index === planActivities.length - 1)}
            compactMode={compactMode}
            sendMessageKey={sendMessageKey}
            hasActiveFollowUpAnnotations={hasActiveFollowUpAnnotations}
            openAnnotationRequest={openAnnotationRequest}
            annotationInteractionMode={annotationInteractionMode}
          />
        </div>
      ))}

      {/* Response Section - only shown when not buffering */}
      {/* Animated version for playground demos */}
      {animateResponse && (
        <AnimatePresence>
          {response && !isBuffering && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={TWEEN.base}
              className="select-text"
            >
              {renderResponse(response, changesCard)}
            </motion.div>
          )}
        </AnimatePresence>
      )}
      {/* Non-animated version for regular app use */}
      {!animateResponse && response && !isBuffering && (
        <div className="select-text">{renderResponse(response, changesCard)}</div>
      )}

      {screenFilms.map((film, index) => <ScreenFilmCard key={film.video ?? index} film={film} />)}

      {officeFiles.length > 0 && <OfficeFileCards paths={officeFiles} />}

      {previewFiles.length > 0 && <HtmlPreviewButtons files={previewFiles} onOpen={openPreview} />}
    </div>
    </ShownStepContext.Provider>
  )
}, turnCardPropsEqual)

/** Whether a turn may stay as it is drawn. */
export function turnCardPropsEqual(prev: TurnCardProps, next: TurnCardProps): boolean {
  // Conservative memoization: only skip re-render for completed, non-streaming turns
  // Active turns (streaming or incomplete) always re-render to show updates

  // Always re-render streaming turns
  if (prev.isStreaming || next.isStreaming) return false

  // Always re-render incomplete turns
  if (!prev.isComplete || !next.isComplete) return false

  // Re-render if expansion state changed
  if (prev.isExpanded !== next.isExpanded) return false
  // The changes card's Undo (latest turn only) comes and goes, and it changes: right after the turn it still
  // holds the turn before, and a card that is not drawn again keeps that one for good
  if (prev.changesAction !== next.changesAction) return false
  if (prev.expandedActivityGroups !== next.expandedActivityGroups) return false
  if (prev.shownStep !== next.shownStep) return false

  // Re-render if isLastResponse changed (for Accept Plan button visibility)
  if (prev.isLastResponse !== next.isLastResponse) return false

  // Re-render if displayMode changed
  if (prev.displayMode !== next.displayMode) return false
  if (prev.showCommentary !== next.showCommentary) return false

  // Re-render if compactMode changed (affects ResponseCard footer rendering)
  if (prev.compactMode !== next.compactMode) return false

  // Re-render if annotation interaction mode changed (interactive vs tooltip-only)
  if (prev.annotationInteractionMode !== next.annotationInteractionMode) return false

  // Re-render if activities changed (important for playground/testing scenarios)
  if (prev.activities !== next.activities) return false

  // Re-render when response object changes (e.g., annotation updates)
  if (prev.response !== next.response) return false

  // The app's reactions renderer (stable per chat; a new one re-renders the chips)
  if (prev.renderReactions !== next.renderReactions) return false

  // Re-render when external annotation-open requests change
  if (prev.openAnnotationRequest !== next.openAnnotationRequest) return false

  // Re-render when active follow-up annotation state changes (plan CTA label)
  if (prev.hasActiveFollowUpAnnotations !== next.hasActiveFollowUpAnnotations) return false

  // For complete, non-streaming turns: skip re-render only when both
  // session and turn identities match. Prevents stale local UI state from
  // leaking across session switches that may reuse turn IDs/components.
  return prev.sessionId === next.sessionId && prev.turnId === next.turnId
}
