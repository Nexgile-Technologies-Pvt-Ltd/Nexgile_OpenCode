/**
 * UserMessageBubble - Shared user message component
 *
 * Displays user messages with right-aligned styling (spec §7.4 "User bubble"):
 * - bubble fill (5.5% foreground), radius 16, copy 15/24, 9/14px padding
 * - Max width 82% (90% in compact layouts)
 * - Markdown rendering for links and code; HTML the person typed shows as text, never as elements
 *   (`rawHtml={false}`, WEB-05: in the cloud others read the same chat). Pasted code keeps its
 *   indentation and its stars (`AS_TYPED`)
 * - Optional file attachments with thumbnails
 * - Content badges for @mentions (sources, skills)
 * - Pending/queued states (Electron only)
 * - The time above the bubble ("edited ·" before it once the message was edited)
 * - A reply shows the message it answers at the top of the bubble (`replyQuote`)
 * - Action row under the bubble: Reply (when the chat can reply), Copy, Edit (when the host can take an edit), then the host's own
 *   actions (the chat's Restore, the project chat's Delete), revealed on hover/focus like the
 *   answer footer (not in compact mode)
 * - Edit opens the words in a box in place of the bubble: Enter sends (the host's `edit.onSubmit`),
 *   Shift+Enter is a new line, Esc or Cancel leaves the message as it was
 *
 * One component for every chat that shows the person's messages (the chat, a thread's chat, the
 * project chat), so they all read and act the same.
 */

import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ArrowUp, Check, Clock, Copy, Pencil, X } from 'lucide-react'
import type { StoredAttachment, ContentBadge, MessageUnderRules } from '@nexgile/core'
import { normalizePath } from '@nexgile/core/utils'
import { EMOJI_ICON_PREFIX } from '@nexgile/shared/utils/icon-constants'
import { cn } from '../../lib/utils'
import { sendsMessage } from '../../lib/send-key'
import { useCopyToClipboard } from '../../lib/use-copy-to-clipboard'
import { Markdown, type FileOpenHandler } from '../markdown'
import { AS_TYPED } from '../markdown/remarkAsTyped'
import { FileTypeIcon, getFileTypeLabel } from './attachment-helpers'
import { formatMessageTime, MessageTime } from './MessageTime'
import { ImageContextMenu } from '../overlay/ImageContextMenu'
import { usePlatform } from '../../context/PlatformContext'
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '../tooltip'
import { TurnIconButton } from './turn/TurnIconButton'
import { HOVER_REVEAL } from './turn/turn-classes'
import { CHAT_LAYOUT } from '../../lib/layout'
import { useTranslation } from 'react-i18next'
import { UserMessageContent } from './UserMessageContent'
import { ReplyButton } from './reply'
import { UnderRulesNote } from './UnderRulesNote'

// Fallback text icons for badges without iconDataUrl
// Using simple characters since SVG rendering may not work in all contexts
const SKILL_ICON_TEXT = '✦'
const SOURCE_ICON_TEXT = '⊕'
const CONTEXT_ICON_TEXT = '⚙'
const COMMAND_ICON_TEXT = '/'

/**
 * A labelled action in the row under a user message (Edit, Restore, Delete): a small ghost button,
 * revealed with Copy on hover or focus of the message, always shown on devices without hover.
 */
export const USER_MESSAGE_ACTION =
  "motion-press inline-flex h-control-sm shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm px-2 text-label-sm font-medium text-secondary select-none hover:bg-fill-hover hover:text-foreground active:bg-fill-pressed data-[state=open]:bg-fill-hover disabled:pointer-events-none disabled:text-disabled [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5 opacity-0 transition-opacity duration-micro ease-out-subtle group-hover/user-message:opacity-100 group-hover/user-message:duration-instant focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"

export interface UserMessageActionProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: ReactNode
  label: ReactNode
}

/** One labelled action under a user message: the chat's Restore, the project chat's Delete, Edit. */
export const UserMessageAction = forwardRef<HTMLButtonElement, UserMessageActionProps>(
  ({ icon, label, className, type = 'button', ...props }, ref) => (
    <button ref={ref} type={type} data-touch-reveal="true" className={cn(USER_MESSAGE_ACTION, className)} {...props}>
      {icon}
      {label}
    </button>
  ),
)
UserMessageAction.displayName = 'UserMessageAction'

/** Editing a user message in place: what the host does with the edited words. */
export interface UserMessageEdit {
  /**
   * Send the edited words. Throw to keep the box open: the error's message is shown under it (an
   * empty message shows nothing, e.g. when the person backed out of a confirmation).
   */
  onSubmit: (text: string) => Promise<void>
  /** Edit is shown but cannot be used (the chat is busy) */
  disabled?: boolean
  /** Editing starts: the host resets what it shows in `extra` */
  onStart?: () => void
  /** Under the box: files that go with the message, notes */
  extra?: ReactNode
}

/** Markdown inside the bubble: copy rhythm from the bubble, stronger inline-code fill on the bubble fill. */
const BUBBLE_MARKDOWN = '[&_p]:whitespace-pre-wrap [&_p]:leading-[inherit] [&_.inline-code]:bg-fill-pressed'

/**
 * Check if a badge is an edit_request badge (identified by XML tag in rawText)
 */
function isEditRequestBadge(badge: ContentBadge): boolean {
  return badge.type === 'context' && !!badge.rawText?.includes('<edit_request>')
}

/**
 * EditRequestBadge - Standalone badge rendered above the user message bubble
 * Taller and with larger corner radius than inline badges for visual distinction
 */
function EditRequestBadge({ badge }: { badge: ContentBadge }) {
  const displayLabel = badge.collapsedLabel || badge.label
  return (
    <span className="inline-flex items-center h-control px-2.5 rounded-md bg-raised shadow-elev-1 text-label text-tertiary">
      {displayLabel}
    </span>
  )
}

/**
 * InlineBadge - Renders a single content badge inline with text
 * Styled to match the input field badges (raised chip)
 */
function InlineBadge({ badge }: { badge: ContentBadge }) {
  return (
    <span
      className="inline-flex items-center gap-1 h-[22px] px-1.5 mx-0.5 rounded-sm bg-raised shadow-elev-1 text-label-sm align-middle"
      style={{ verticalAlign: 'middle', transform: 'translateY(-1px)' }}
    >
      {badge.iconDataUrl?.startsWith(EMOJI_ICON_PREFIX) ? (
        <span className="flex size-3 shrink-0 items-center justify-center text-caption leading-none">{badge.iconDataUrl.slice(EMOJI_ICON_PREFIX.length)}</span>
      ) : badge.iconDataUrl ? (
        <img
          src={badge.iconDataUrl}
          alt=""
          className="size-3 rounded-xs shrink-0"
        />
      ) : (
        <span className="size-3 rounded-xs bg-fill-hover flex items-center justify-center text-tertiary shrink-0 text-caption leading-none">
          {badge.type === 'skill' ? SKILL_ICON_TEXT : badge.type === 'context' ? CONTEXT_ICON_TEXT : SOURCE_ICON_TEXT}
        </span>
      )}
      <span className="truncate max-w-[200px]">{badge.label}</span>
    </span>
  )
}

/**
 * CommandBadge - Renders a slash command badge inline with text
 * Styled similarly to InlineBadge but indicates a SDK command (e.g., /compact)
 */
function CommandBadge({ badge }: { badge: ContentBadge }) {
  return (
    <span
      className="inline-flex items-center gap-1 h-[22px] px-1.5 mx-0.5 rounded-sm bg-raised shadow-elev-1 text-label-sm align-middle"
      style={{ verticalAlign: 'middle', transform: 'translateY(-1px)' }}
    >
      <span className="size-3 rounded-xs bg-fill-hover flex items-center justify-center text-tertiary shrink-0 text-caption leading-none font-medium">
        {COMMAND_ICON_TEXT}
      </span>
      <span className="truncate max-w-[200px]">{badge.label}</span>
    </span>
  )
}

/**
 * ContextBadge - Renders a context badge that collapses hidden content
 * Shows collapsed label and hides the raw content from display; the tooltip has the label in full (the badge cuts a
 * long one) and what there is to say about it, such as why a context was not added
 * Note: edit_request badges are handled separately by EditRequestBadge
 */
function ContextBadge({ badge }: { badge: ContentBadge }) {
  const displayLabel = badge.collapsedLabel || badge.label

  return (
    <span
      className="inline-flex items-center gap-1 h-[22px] px-1.5 mr-1 rounded-sm bg-raised shadow-elev-1 text-label-sm align-middle"
      style={{ verticalAlign: 'middle', transform: 'translateY(-1px)' }}
      title={badge.detail ? `${displayLabel}\n${badge.detail}` : displayLabel}
    >
      <span className="size-3 rounded-xs bg-fill-hover flex items-center justify-center text-tertiary shrink-0 text-caption leading-none">
        {CONTEXT_ICON_TEXT}
      </span>
      <span className="truncate max-w-[200px] text-tertiary">{displayLabel}</span>
    </span>
  )
}

/** Known code file extensions for picking the code file icon */
const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'py', 'rs', 'go', 'java', 'rb', 'swift', 'kt',
  'c', 'cpp', 'h', 'hpp', 'cs',
  'css', 'scss', 'less', 'html', 'vue', 'svelte',
  'json', 'yaml', 'yml', 'toml', 'xml',
  'sh', 'bash', 'zsh', 'fish',
  'md', 'mdx',
  'sql', 'graphql', 'proto',
])

/** Returns the appropriate file/folder SVG icon based on badge type and file extension */
function FileBadgeIcon({ badge }: { badge: ContentBadge }) {
  if (badge.type === 'folder') {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" className="shrink-0 text-tertiary">
        <path d="M20.5 10C20.5 9.07003 20.5 8.60504 20.3978 8.22354C20.1204 7.18827 19.3117 6.37962 18.2765 6.10222C17.895 6 17.43 6 16.5 6H13.1008C12.4742 6 12.1609 6 11.8739 5.91181C11.6824 5.85298 11.5009 5.76572 11.3353 5.65295C11.0871 5.48389 10.8914 5.23926 10.5 4.75L10.4095 4.63693C10.107 4.25881 9.9558 4.06975 9.7736 3.92674C9.54464 3.74703 9.27921 3.61946 8.99585 3.55294C8.77037 3.5 8.52825 3.5 8.04402 3.5C6.60485 3.5 5.88527 3.5 5.32008 3.74178C4.61056 4.0453 4.0453 4.61056 3.74178 5.32008C3.5 5.88527 3.5 6.60485 3.5 8.04402V10M9.46502 20.5H14.535C16.9102 20.5 18.0978 20.5 18.9301 19.8113C19.7624 19.1226 19.9846 17.9559 20.429 15.6227L20.8217 13.5613C21.1358 11.9121 21.2929 11.0874 20.843 10.5437C20.393 10 19.5536 10 17.8746 10H6.12537C4.44643 10 3.60696 10 3.15704 10.5437C2.70713 11.0874 2.8642 11.9121 3.17835 13.5613L3.57099 15.6227C4.01541 17.9559 4.23763 19.1226 5.06992 19.8113C5.90221 20.5 7.08981 20.5 9.46502 20.5Z"/>
      </svg>
    )
  }

  // Check if it's a code file
  const ext = badge.label.split('.').pop()?.toLowerCase()
  const isCode = ext ? CODE_EXTENSIONS.has(ext) : false

  if (isCode) {
    // Code file icon (document with < > brackets)
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-tertiary">
        <path d="M10.5 2.5C12.1569 2.5 13.5 3.84315 13.5 5.5V6.1C13.5 6.4716 13.5 6.6574 13.5246 6.81287C13.6602 7.66865 14.3313 8.33983 15.1871 8.47538C15.3426 8.5 15.5284 8.5 15.9 8.5H16.5C18.1569 8.5 19.5 9.84315 19.5 11.5M10.5 12.8799C9.70024 13.2985 9.10807 13.8275 8.64232 14.5478C8.51063 14.7515 8.44479 14.8533 8.44489 15.0011C8.44498 15.1488 8.51099 15.2506 8.643 15.4542C9.1095 16.1736 9.70167 16.7028 10.5 17.1225M13.5 12.8799C14.2998 13.2985 14.8919 13.8275 15.3577 14.5478C15.4894 14.7515 15.5552 14.8533 15.5551 15.0011C15.555 15.1488 15.489 15.2506 15.357 15.4542C14.8905 16.1736 14.2983 16.7028 13.5 17.1225M10.9645 2.5H10.6678C8.64635 2.5 7.63561 2.5 6.84835 2.85692C5.96507 3.25736 5.25736 3.96507 4.85692 4.84835C4.5 5.63561 4.5 6.64635 4.5 8.66781V14C4.5 17.2875 4.5 18.9312 5.40796 20.0376C5.57418 20.2401 5.75989 20.4258 5.96243 20.592C7.06878 21.5 8.71252 21.5 12 21.5C15.2875 21.5 16.9312 21.5 18.0376 20.592C18.2401 20.4258 18.4258 20.2401 18.592 20.0376C19.5 18.9312 19.5 17.2875 19.5 14V11.0355C19.5 10.0027 19.5 9.48628 19.4176 8.99414C19.2671 8.09576 18.9141 7.24342 18.3852 6.50177C18.0955 6.09549 17.7303 5.73032 17 5C16.2697 4.26968 15.9045 3.90451 15.4982 3.6148C14.7566 3.08595 13.9042 2.7329 13.0059 2.58243C12.5137 2.5 11.9973 2.5 10.9645 2.5Z"/>
      </svg>
    )
  }

  // Generic file icon (document with folded corner)
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-tertiary">
      <path d="M10.5 2.5C12.1569 2.5 13.5 3.84315 13.5 5.5V6.1C13.5 6.4716 13.5 6.6574 13.5246 6.81287C13.6602 7.66865 14.3313 8.33983 15.1871 8.47538C15.3426 8.5 15.5284 8.5 15.9 8.5H16.5C18.1569 8.5 19.5 9.84315 19.5 11.5M9 16H15M9 12H10M10.9645 2.5H10.6678C8.64635 2.5 7.63561 2.5 6.84835 2.85692C5.96507 3.25736 5.25736 3.96507 4.85692 4.84835C4.5 5.63561 4.5 6.64635 4.5 8.66781V14C4.5 17.2875 4.5 18.9312 5.40796 20.0376C5.57418 20.2401 5.75989 20.4258 5.96243 20.592C7.06878 21.5 8.71252 21.5 12 21.5C15.2875 21.5 16.9312 21.5 18.0376 20.592C18.2401 20.4258 18.4258 20.2401 18.592 20.0376C19.5 18.9312 19.5 17.2875 19.5 14V11.0355C19.5 10.0027 19.5 9.48628 19.4176 8.99414C19.2671 8.09576 18.9141 7.24342 18.3852 6.50177C18.0955 6.09549 17.7303 5.73032 17 5C16.2697 4.26968 15.9045 3.90451 15.4982 3.6148C14.7566 3.08595 13.9042 2.7329 13.0059 2.58243C12.5137 2.5 11.9973 2.5 10.9645 2.5Z"/>
    </svg>
  )
}

/**
 * InlineFileBadge - File/folder badge for inline display within text.
 * Shows proper icon (folder, code file, or generic file) with Tooltip for full path.
 * Optionally clickable when onFileClick is provided.
 */
function InlineFileBadge({
  badge,
  onFileClick
}: {
  badge: ContentBadge
  onFileClick?: FileOpenHandler
}) {
  // Strip .nexgile workspace/session path prefix for cleaner tooltip display
  // e.g. "/Users/.../workspaces/{id}/sessions/{id}/plans/foo.md" → "plans/foo.md"
  const rawPath = badge.filePath || badge.label
  const tooltipPath = normalizePath(rawPath).replace(/^.*\.nexgile\/workspaces\/[^/]+\/(sessions\/[^/]+\/)?/, '')
  const isClickable = !!badge.filePath && !!onFileClick

  const badgeContent = (
    <span
      role={isClickable ? 'button' : undefined}
      onClick={() => isClickable && onFileClick!(badge.filePath!)}
      className={cn(
        "inline-flex items-center gap-1 h-[22px] px-1.5 mx-0.5 rounded-sm bg-raised shadow-elev-1 text-label-sm align-middle",
        isClickable && "state-overlay cursor-pointer"
      )}
      style={{ verticalAlign: 'middle', transform: 'translateY(-1px)' }}
    >
      <FileBadgeIcon badge={badge} />
      <span className="truncate max-w-[200px]">{badge.label}</span>
    </span>
  )

  // Wrap with Tooltip to show full path on hover
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          {badgeContent}
        </TooltipTrigger>
        <TooltipContent side="top">
          {tooltipPath}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * Render content with badges inserted at their positions.
 * Text segments between badges are rendered as Markdown.
 *
 * Context badges (type='context') are special:
 * - They completely hide the marked content range
 * - They show a collapsed badge with the collapsedLabel
 * - Used for EditPopover metadata that shouldn't be visible to users
 *
 * File badges (type='file') render inline as clickable badges:
 * - Used for plan execution messages where file path appears inline with text
 */
function renderContentWithBadges(
  content: string,
  badges: ContentBadge[],
  onUrlClick?: (url: string) => void,
  onFileClick?: FileOpenHandler
): ReactNode {
  if (badges.length === 0) {
    return (
      <Markdown
        mode="minimal"
        rawHtml={false}
        asTyped={AS_TYPED}
        onUrlClick={onUrlClick}
        onFileClick={onFileClick}
        className={BUBBLE_MARKDOWN}
      >
        {content}
      </Markdown>
    )
  }

  // Sort badges by start position
  const sortedBadges = [...badges].sort((a, b) => a.start - b.start)

  const elements: ReactNode[] = []
  let lastEnd = 0

  sortedBadges.forEach((badge, i) => {
    // Add text before this badge
    if (badge.start > lastEnd) {
      const textBefore = content.slice(lastEnd, badge.start)
      if (textBefore.trim()) {
        elements.push(
          <Markdown
            key={`text-${i}`}
            mode="minimal"
            rawHtml={false}
            asTyped={AS_TYPED}
            onUrlClick={onUrlClick}
            onFileClick={onFileClick}
            className={cn(BUBBLE_MARKDOWN, "inline [&_p]:inline")}
          >
            {textBefore}
          </Markdown>
        )
      }
    }

    // Context badges hide content and show collapsed label
    // Command badges show SDK commands like /compact
    // File badges show clickable file references inline
    // Source/skill badges show inline with the original text
    // Note: edit_request badges are filtered out and rendered above the bubble separately
    if (badge.type === 'context') {
      elements.push(<ContextBadge key={`badge-${i}`} badge={badge} />)
    } else if (badge.type === 'command') {
      elements.push(<CommandBadge key={`badge-${i}`} badge={badge} />)
    } else if (badge.type === 'file' || badge.type === 'folder') {
      elements.push(<InlineFileBadge key={`badge-${i}`} badge={badge} onFileClick={onFileClick} />)
    } else {
      elements.push(<InlineBadge key={`badge-${i}`} badge={badge} />)
    }

    lastEnd = badge.end
  })

  // Add remaining text after last badge
  if (lastEnd < content.length) {
    const textAfter = content.slice(lastEnd)
    if (textAfter.trim()) {
      elements.push(
        <Markdown
          key="text-end"
          mode="minimal"
          rawHtml={false}
          asTyped={AS_TYPED}
          onUrlClick={onUrlClick}
          onFileClick={onFileClick}
          className={cn(BUBBLE_MARKDOWN, "inline [&_p]:inline")}
        >
          {textAfter}
        </Markdown>
      )
    }
  }

  // A block like Markdown's own; a <div>, since each text segment is a Markdown (a <div> holding <p>s), and a <p>
  // may hold neither (React warns, and the HTML is invalid). The bubble's [&_p]:m-0 left the <p> no margin either.
  return <div>{elements}</div>
}

export interface UserMessageBubbleProps {
  /** Message content (markdown supported) */
  content: string
  /** Additional className for the outer container */
  className?: string
  /** Callback when a URL is clicked */
  onUrlClick?: (url: string) => void
  /** Callback when a file path is clicked */
  onFileClick?: FileOpenHandler
  /** Stored attachments (images, documents) */
  attachments?: StoredAttachment[]
  /** Content badges for inline display (sources, skills) */
  badges?: ContentBadge[]
  /** Whether the message is awaiting backend confirmation. User bubbles stay visually stable. */
  isPending?: boolean
  /** Whether the message is queued (badge shown) */
  isQueued?: boolean
  /** Compact mode - reduces padding for popover embedding */
  compactMode?: boolean
  /** More actions in the row under the bubble, after Copy and Edit (the chat's Restore, the project chat's Delete) */
  actions?: ReactNode
  /** When the message was sent (ms or ISO), shown above the bubble */
  timestamp?: number | string
  /** Who wrote it, before the time: another person of a workspace that several share. None for one's own */
  author?: string
  /** The message was edited: "edited" before the time */
  edited?: boolean
  /** The host can take an edit: Edit beside Copy, and the box it opens */
  edit?: UserMessageEdit
  /** Inside the bubble, after the words (the project chat's command and files) */
  bubbleFooter?: ReactNode
  /** What the organisation's rules for messages did with it (CTL-13): a line under the bubble */
  underRules?: MessageUnderRules
  /** Under the bubble, right-aligned: the message's emoji reactions (always shown while it has some) */
  reactions?: ReactNode
  /** In the action row before Copy, revealed with it on hover (the emoji React button) */
  leadingActions?: ReactNode
  /** Inside the bubble, before the words: the message this one replies to (`ReplyQuote`) */
  replyQuote?: ReactNode
  /** Reply to this message: the Reply button before Copy; none without it */
  onReply?: () => void
}

/** Minimum visible duration of the "Queued" chip. Both backends ack
 * mid-stream sends within ~50–150ms, which would otherwise make the chip
 * flash too briefly to register. Hold it long enough for the user to
 * actually read it. */
const QUEUED_MIN_VISIBLE_MS = 2500

export function UserMessageBubble({
  content,
  className,
  onUrlClick,
  onFileClick,
  attachments,
  badges,
  isQueued,
  compactMode,
  actions,
  timestamp,
  author,
  edited,
  edit,
  bubbleFooter,
  underRules,
  reactions,
  leadingActions,
  replyQuote,
  onReply,
}: UserMessageBubbleProps) {
  const { t } = useTranslation()
  const { copied, copy } = useCopyToClipboard()
  const { onOpenImages } = usePlatform()
  const hasAttachments = attachments && attachments.length > 0
  // 'left': the box closed again, so the keyboard goes back to Edit
  const [editing, setEditing] = useState<'no' | 'now' | 'left'>('no')
  /** What stood in the editor when Esc closed it */
  const leftWords = useRef<string | null>(null)

  // Show the queued chip while `isQueued` is true AND for at least
  // QUEUED_MIN_VISIBLE_MS after it first became true — even if the backend
  // acks in <150ms. Pure UI state; `isQueued` remains the persisted source
  // of truth.
  const [showQueued, setShowQueued] = useState(isQueued ?? false)
  const queuedShownAtRef = useRef<number | null>(isQueued ? Date.now() : null)
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (clearTimerRef.current) {
      clearTimeout(clearTimerRef.current)
      clearTimerRef.current = null
    }

    if (isQueued) {
      setShowQueued(true)
      if (queuedShownAtRef.current === null) {
        queuedShownAtRef.current = Date.now()
      }
      return
    }

    // isQueued flipped to false. Keep the chip up for the remainder of
    // the minimum visible window, then clear.
    if (queuedShownAtRef.current === null) return

    const elapsed = Date.now() - queuedShownAtRef.current
    const remaining = Math.max(0, QUEUED_MIN_VISIBLE_MS - elapsed)

    if (remaining === 0) {
      setShowQueued(false)
      queuedShownAtRef.current = null
      return
    }

    clearTimerRef.current = setTimeout(() => {
      setShowQueued(false)
      queuedShownAtRef.current = null
      clearTimerRef.current = null
    }, remaining)
  }, [isQueued])

  // The column less a free side that shrinks with it; the agent's reply uses the same
  const maxWidth = CHAT_LAYOUT.messageMaxWidth

  // Separate edit_request badges (rendered above bubble) from other badges (rendered inline)
  const editRequestBadges = badges?.filter(isEditRequestBadge) ?? []
  const inlineBadges = badges?.filter(b => !isEditRequestBadge(b)) ?? []
  const hasEditRequestBadges = editRequestBadges.length > 0
  const hasInlineBadges = inlineBadges.length > 0

  // Strip edit_request content from the displayed text
  // Each badge has start/end positions marking where to remove content
  let displayContent = content
  if (hasEditRequestBadges) {
    // Sort badges by start position descending so we can remove from end to start
    // (this preserves positions for earlier removals)
    const sortedBadges = [...editRequestBadges].sort((a, b) => b.start - a.start)
    for (const badge of sortedBadges) {
      displayContent = displayContent.slice(0, badge.start) + displayContent.slice(badge.end)
    }
    displayContent = displayContent.trim()
  }

  const sentAt = timestamp !== undefined ? formatMessageTime(timestamp) : ''

  if (editing === 'now' && edit) {
    return (
      <div className={cn("flex w-full flex-col items-end", className)}>
        <UserMessageEditor
          initial={leftWords.current ?? displayContent}
          edit={edit}
          className={maxWidth}
          onDone={() => { leftWords.current = null; setEditing('left') }}
          onLeave={(words) => { leftWords.current = words; setEditing('left') }}
        />
      </div>
    )
  }

  return (
    <div className={cn("group/user-message flex w-full flex-col items-end gap-2", className)}>
      {/* Who wrote it (someone else's) and when it was sent, above the bubble */}
      {(sentAt || edited || author) && (
        <div className={cn("-mb-1 flex min-w-0 items-center gap-1 text-caption text-tertiary", maxWidth)} data-testid="user-message-time">
          {author && <span className="min-w-0 truncate font-medium text-secondary" title={author} dir="auto" data-testid="user-message-author">{author}</span>}
          {edited && <span data-testid="chat-message-edited">{t('chat.userMessage.edited')}{sentAt ? ' ·' : ''}</span>}
          {sentAt && <MessageTime at={timestamp!} />}
        </div>
      )}
      {/* Attachment preview row - stored attachments with thumbnails */}
      {hasAttachments && (
        <div className={cn("flex flex-wrap justify-end gap-2", maxWidth)}>
          {attachments!.map((att, i) => {
            const isImage = att.type === 'image'
            const hasThumbnail = !!att.thumbnailBase64

            return (
              <div
                key={att.id || i}
                className="shrink-0 cursor-pointer transition-opacity duration-micro ease-out-subtle hover:opacity-80 hover:duration-instant"
                onClick={() => {
                  if (isImage && att.storedPath && onOpenImages) {
                    // A scan of several pages is opened with all of them
                    const pages = attachments!.flatMap(item => item.type === 'image' && item.storedPath
                      ? [item.storedPath, ...(item.inside ?? [])].map((src, page, all) => ({ src, label: all.length > 1 ? `${item.name} · ${page + 1}/${all.length}` : item.name, item }))
                      : [])
                    onOpenImages(pages.map(({ src, label }) => ({ src, label })), pages.findIndex(({ item }) => item === att))
                  } else if (att.storedPath) {
                    onFileClick?.(att.storedPath)
                  }
                }}
                title={t('chat.clickToOpen', { name: att.name })}
              >
                {isImage ? (
                  /* IMAGE: Square thumbnail only */
                  <ImageContextMenu image={{ filePath: att.storedPath, originalPath: att.originalPath, name: att.name }}>
                  <div className="size-14 overflow-hidden rounded-md bg-raised shadow-elev-1">
                    {hasThumbnail ? (
                      <img
                        src={`data:image/png;base64,${att.thumbnailBase64}`}
                        alt={att.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center">
                        <FileTypeIcon type={att.type} mimeType={att.mimeType} className="h-5 w-5" />
                      </div>
                    )}
                  </div>
                  </ImageContextMenu>
                ) : (
                  /* DOCUMENT: Bubble with thumbnail/icon + 2-line text */
                  <div className="flex items-center gap-2.5 rounded-lg bg-user-message-bubble py-1.5 pl-1.5 pr-3">
                    <div className="flex h-11 w-8 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-raised shadow-elev-1">
                      {hasThumbnail ? (
                        <img
                          src={`data:image/png;base64,${att.thumbnailBase64}`}
                          alt={att.name}
                          className="h-full w-full object-cover object-top"
                        />
                      ) : (
                        <FileTypeIcon type={att.type} mimeType={att.mimeType} className="h-5 w-5" />
                      )}
                    </div>
                    <div className="flex flex-col min-w-0 max-w-[120px]">
                      <span className="line-clamp-2 break-all text-label-sm font-medium" title={att.name}>
                        {att.name}
                      </span>
                      <span className="text-caption font-normal text-tertiary">
                        {getFileTypeLabel(att.type, att.mimeType, att.name)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Badges row - edit request badges above text bubble */}
      {hasEditRequestBadges && (
        <div className={cn("flex flex-wrap justify-end gap-2", maxWidth)}>
          {editRequestBadges.map((badge, i) => (
            <EditRequestBadge key={`edit-badge-${i}`} badge={badge} />
          ))}
        </div>
      )}

      {/* Text content bubble. Queued messages render an inline header chip
          inside the bubble (Clock icon + 'Queued' italic) instead of a
          separate pill below — keeps the chat to one bubble per message
          while the chip and pulsing icon make the waiting state obvious
          (#616 follow-up). */}
      <div className={cn("min-w-0", maxWidth)}>
        <div className="min-w-0 select-text break-words rounded-xl bg-user-message-bubble px-3.5 py-2.25 text-copy text-foreground [&_p]:m-0">
          {replyQuote}
          {showQueued && (
            <div
              className="mb-1 flex items-center gap-1.5 text-tertiary"
              role="status"
              aria-live="polite"
            >
              <Clock className="size-3 animate-pulse" aria-hidden="true" />
              <span className="text-caption font-normal italic">{t('chat.queuedBadge')}</span>
            </div>
          )}
          <UserMessageContent key={displayContent}>
            {hasInlineBadges
              ? renderContentWithBadges(displayContent, inlineBadges, onUrlClick, onFileClick)
              : (
                <Markdown
                  mode="minimal"
                  rawHtml={false}
                  asTyped={AS_TYPED}
                  onUrlClick={onUrlClick}
                  onFileClick={onFileClick}
                  className={BUBBLE_MARKDOWN}
                >
                  {displayContent}
                </Markdown>
              )
            }
          </UserMessageContent>
          {bubbleFooter}
        </div>
      </div>

      {underRules && <UnderRulesNote underRules={underRules} className={cn('justify-end', maxWidth)} />}

      {reactions && <div className="flex justify-end" data-testid="user-message-reactions">{reactions}</div>}

      {/* Actions under the bubble, right-aligned: Copy, Edit, then the host's own (Restore, Delete).
          -mt-1.5 sits the row 2px under the bubble, as the Restore row did. */}
      {!compactMode && (
        <div className="-mt-1.5 flex items-center justify-end gap-0.5" data-print-hide="">
          <div
            data-touch-reveal="true"
            className={cn(HOVER_REVEAL, "flex items-center gap-0.5 group-hover/user-message:opacity-100 group-hover/user-message:duration-instant")}
          >
            {leadingActions}
            {onReply && <ReplyButton onReply={onReply} />}
            <TurnIconButton
              aria-label={copied ? t('common.copied') : t('common.copy')}
              tooltip
              icon={copied ? <Check className="size-3.5 text-success" /> : <Copy />}
              onClick={() => copy(displayContent)}
              className="select-none"
            />
          </div>
          {edit && (
            <UserMessageAction
              icon={<Pencil aria-hidden />}
              label={t('chat.userMessage.edit')}
              aria-label={t('chat.userMessage.editLabel')}
              title={t('chat.userMessage.editLabel')}
              disabled={edit.disabled}
              autoFocus={editing === 'left'}
              onClick={() => { edit.onStart?.(); setEditing('now') }}
              data-testid="chat-message-edit"
            />
          )}
          {actions}
        </div>
      )}
    </div>
  )
}

/** The box Edit opens in place of the bubble: Enter sends, Shift+Enter is a new line, Esc closes it and keeps the words. */
function UserMessageEditor({ initial, edit, className, onDone, onLeave }: {
  initial: string
  edit: UserMessageEdit
  className?: string
  /** It was sent, or its Cancel was pressed */
  onDone: () => void
  /** Esc closed it: the words are there again when it opens next */
  onLeave: (words: string) => void
}) {
  const { t } = useTranslation()
  const { sendMessageKey } = usePlatform()
  const [text, setText] = useState(initial)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (busy) return
    setBusy(true)
    setRefusal(null)
    try {
      await edit.onSubmit(text)
      onDone()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message) setRefusal(message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={cn("w-full space-y-1.5 rounded-xl bg-user-message-bubble px-3 py-2 text-label", className)} data-editing="true">
      <div className="text-label-sm text-tertiary">{t('chat.userMessage.editTitle')}</div>
      <div className="flex items-end gap-2">
        <textarea
          autoFocus
          enterKeyHint={sendMessageKey === 'cmd-enter' ? 'enter' : 'send'}
          value={text}
          onChange={(event) => { setText(event.target.value); setRefusal(null) }}
          onFocus={(event) => { const end = event.currentTarget.value.length; event.currentTarget.setSelectionRange(end, end) }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onLeave(text)
            } else if (sendsMessage(event, sendMessageKey)) {
              event.preventDefault()
              void send()
            }
          }}
          aria-label={t('chat.userMessage.editTitle')}
          rows={Math.min(8, Math.max(2, text.split('\n').length))}
          className="min-h-11 flex-1 resize-none rounded-md bg-background px-2.5 py-1.5 text-copy text-foreground outline-none inset-ring inset-ring-[var(--border-control)] focus-visible:inset-ring-2 focus-visible:inset-ring-focus"
          data-testid="chat-edit-input"
        />
        <TurnIconButton
          aria-label={t('chat.userMessage.editSend')}
          tooltip
          icon={<ArrowUp />}
          disabled={busy}
          onClick={() => void send()}
          className="bg-accent-solid text-on-accent hover:bg-accent-solid hover:text-on-accent"
          data-testid="chat-edit-send"
        />
        <TurnIconButton
          aria-label={t('chat.userMessage.editCancel')}
          tooltip
          icon={<X />}
          onClick={onDone}
          data-testid="chat-edit-cancel"
        />
      </div>
      {edit.extra}
      {refusal && <div className="text-label-sm text-destructive" role="alert" data-testid="chat-edit-refusal">{refusal}</div>}
    </div>
  )
}
