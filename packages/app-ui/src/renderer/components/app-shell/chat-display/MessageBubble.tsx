import * as React from "react"
import { useTranslation } from "react-i18next"
import { CheckCircle2, CircleAlert, ExternalLink, Info, Sparkles, TriangleAlert } from "lucide-react"
import { ChatReplyContext, ReplyQuote, Spinner, Tooltip, TooltipContent, TooltipTrigger, UserMessageBubble, type FileOpenHandler } from "@nexgile/ui"
import { personGave } from "@nexgile/shared/reactions"
import { buildReplyRef } from "@nexgile/shared/sessions/reply-to"
import { outsideFilesShown } from "@nexgile/shared/threads/outside-files"
import { getModelById } from "@config/models"
import { stripPiPrefixForDisplay } from "../input/model-picker-helpers"
import { cn } from "@/lib/utils"
import { messageFromOutside } from "@/lib/from-outside"
import { otherAuthor } from "@/lib/message-author"
import { useMemberId } from "@/host"
import { IconButton } from "@/components/ui/button"
import { Markdown, CollapsibleMarkdownProvider, StreamingMarkdown, type RenderMode } from "@/components/markdown"
import type { Message } from "../../../../shared/types"
import { ErrorMessage } from "./ErrorMessage"
import { RestoreCheckpointAction, useCheckpointEdit } from "./Checkpoints"
import { ReactButton, ReactionBar } from "@/components/reactions/Reactions"

/**
 * MessageBubble - Renders a single message based on its role
 *
 * Message Roles & Styles:
 * - user:      Right-aligned bubble (UserMessageBubble)
 * - assistant: Plain copy on the transcript, markdown rendered with clickable links
 * - error:     Inline error marker (destructive tint + 2px rule) with collapsible details
 * - status:    Live-line style row with the working spinner
 * - info:      One-line notice; compaction renders as a labelled divider
 * - warning:   Inline marker on the info tint
 *
 * Note: Tool messages are rendered by TurnCard, not MessageBubble
 */
export interface MessageBubbleProps {
  message: Message
  onOpenFile: FileOpenHandler
  onOpenUrl: (url: string) => void
  sessionId?: string
  /**
   * Markdown render mode for assistant messages
   * @default 'minimal'
   */
  renderMode?: RenderMode
  /**
   * Callback to pop out message into a separate window
   */
  onPopOut?: (message: Message) => void
  /** Compact mode - reduces padding for popover embedding */
  compactMode?: boolean
  /** Callback to resend the user message that preceded an error */
  onRetry?: () => void
  /** The person wrote after this error: its Retry would re-send an old message, so it has none */
  followedUp?: boolean
  /** A user message with a checkpoint: Edit and Restore beside Copy under the bubble */
  restore?: { sessionId: string; messageId: string; disabled?: boolean }
  /** Emoji reactions on the person's message: React beside Copy, the chips under the bubble (by the server's message id) */
  onToggleReaction?: (messageId: string, emoji: string) => Promise<boolean>
}

/** Info-level notices: icon shape + role color per level (status never by color alone). */
const INFO_LEVELS = {
  info: { icon: Info, className: 'text-secondary', iconClassName: 'text-tertiary' },
  warning: { icon: TriangleAlert, className: 'text-info', iconClassName: 'text-info' },
  error: { icon: CircleAlert, className: 'text-destructive', iconClassName: 'text-destructive' },
  success: { icon: CheckCircle2, className: 'text-success', iconClassName: 'text-success' },
} as const

export function MessageBubble({
  message,
  onOpenFile,
  onOpenUrl,
  sessionId,
  renderMode = 'minimal',
  onPopOut,
  compactMode,
  onRetry,
  followedUp,
  restore,
  onToggleReaction,
}: MessageBubbleProps) {
  const { t } = useTranslation()
  // Edit (as in Claude): back to before the message, then the edited words in its place
  const { edit, dialog: editDialog } = useCheckpointEdit(message.role === 'user' ? restore : undefined)
  // Reply (the chat binds it): the person can answer their own earlier message too
  const replier = React.useContext(ChatReplyContext)
  const memberId = useMemberId()

  // === USER MESSAGE: Right-aligned bubble with attachments above, its time above it ===
  if (message.role === 'user') {
    // A message the server has not taken in yet has no id to react to
    const reactionTarget = onToggleReaction && !message.isPending ? (message.serverId ?? message.id) : undefined
    const addReaction = (emoji: string) =>
      (reactionTarget && !personGave(message.reactions, emoji, memberId) ? onToggleReaction!(reactionTarget, emoji) : undefined)
    // One from outside the app says so, also to the person who wrote it
    const fromOutside = message.outside ? messageFromOutside(message.outside, message.author) : undefined
    const bubble = (
      <UserMessageBubble
        content={message.outside ? outsideFilesShown(message.content) : message.content}
        attachments={message.attachments}
        badges={message.badges}
        underRules={message.underRules}
        isPending={message.isPending}
        isQueued={message.isQueued}
        onUrlClick={onOpenUrl}
        onFileClick={onOpenFile}
        compactMode={compactMode}
        timestamp={message.timestamp}
        author={fromOutside ? t(fromOutside.key, fromOutside.values) : otherAuthor(message.author, memberId)}
        edit={edit}
        leadingActions={reactionTarget && !compactMode ? <ReactButton onPick={addReaction} align="end" /> : undefined}
        reactions={message.reactions?.length ? (
          <ReactionBar
            reactions={message.reactions}
            onToggle={reactionTarget ? emoji => onToggleReaction!(reactionTarget, emoji) : undefined}
            otherName={t('reactions.agent')}
            align="end"
          />
        ) : undefined}
        replyQuote={message.replyTo ? <ReplyQuote replyTo={message.replyTo} /> : undefined}
        onReply={replier && !message.isPending && message.content.trim() ? () => {
          // The server's id: it is the one a reload, and the model's note, know the message by
          const ref = buildReplyRef({ messageId: message.serverId ?? message.id, role: 'user', content: message.content })
          if (ref) replier.reply(ref)
        } : undefined}
        actions={restore && (
          <RestoreCheckpointAction sessionId={restore.sessionId} messageId={restore.messageId} disabled={restore.disabled} />
        )}
      />
    )
    if (!message.modelRoute) return <>{bubble}{editDialog}</>
    return (
      <div className="flex flex-col">
        {bubble}
        {editDialog}
        <TurnModelRouteNote route={message.modelRoute} />
      </div>
    )
  }

  // === ASSISTANT MESSAGE: plain copy with markdown rendering ===
  if (message.role === 'assistant') {
    return (
      <div className="group relative min-w-0 select-text break-words text-copy text-foreground">
        {/* Pop-out button - visible on hover */}
        {onPopOut && !message.isStreaming && (
          <IconButton
            aria-label={t("sidebarMenu.openInNewWindow")}
            tooltip
            size="sm"
            icon={<ExternalLink />}
            onClick={() => onPopOut(message)}
            data-touch-reveal="true"
            className="absolute right-0 top-0 opacity-0 transition-opacity duration-micro ease-out-subtle group-hover:opacity-100 group-hover:duration-instant focus-visible:opacity-100"
          />
        )}
        {/* Use StreamingMarkdown for block-level memoization during streaming */}
        {message.isStreaming ? (
          <StreamingMarkdown
            content={message.content}
            isStreaming={true}
            mode={renderMode}
            onUrlClick={onOpenUrl}
            onFileClick={onOpenFile}
          />
        ) : (
          <CollapsibleMarkdownProvider>
            <Markdown
              mode={renderMode}
              onUrlClick={onOpenUrl}
              onFileClick={onOpenFile}
              id={message.id}
              collapsible
              lineBreaks
            >
              {message.content}
            </Markdown>
          </CollapsibleMarkdownProvider>
        )}
      </div>
    )
  }

  // === ERROR MESSAGE: inline error marker with collapsible technical details ===
  if (message.role === 'error') {
    return <ErrorMessage message={message} onOpenUrl={onOpenUrl} sessionId={sessionId} onRetry={onRetry} followedUp={followedUp} />
  }

  // === STATUS MESSAGE: matches the live line (ProcessingIndicator) ===
  if (message.role === 'status') {
    return (
      <div className="flex min-h-7 min-w-0 items-center gap-2 text-label text-secondary">
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Spinner className="text-caption text-accent" />
        </span>
        <span className="min-w-0 truncate">{message.content}</span>
      </div>
    )
  }

  // === INFO MESSAGE: Icon and color based on level ===
  if (message.role === 'info') {
    // Compaction complete message - render as horizontal rule with centered label
    // This persists after reload to show where context was compacted
    if (message.statusType === 'compaction_complete') {
      return (
        <div className="my-4 flex items-center gap-3" data-compaction-marker>
          <div className="h-px flex-1 bg-separator" />
          <span className="select-none text-label-sm text-tertiary" title={message.content}>
            {t('chat.conversationCompacted')}
          </span>
          <div className="h-px flex-1 bg-separator" />
        </div>
      )
    }

    const config = INFO_LEVELS[message.infoLevel || 'info']
    const Icon = config.icon

    return (
      // data-sender: a notice standing for someone else's message (GitHub's news to a thread)
      <div className={cn('flex min-h-7 min-w-0 select-none items-center gap-2 text-label', config.className)} data-sender={message.sender}>
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Icon aria-hidden className={cn('size-3.5', config.iconClassName)} />
        </span>
        <span className="min-w-0">{message.content}</span>
      </div>
    )
  }

  // === WARNING MESSAGE: inline marker on the info tint ===
  if (message.role === 'warning') {
    return (
      <div className="flex min-w-0 select-none gap-2.5 rounded-md border-l-2 border-info bg-info-tint px-3 py-2.5">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-info" />
        <div className="min-w-0 flex-1 break-words">
          <div className="text-label font-semibold text-info">{t('chat.warning')}</div>
          <p className="mt-0.5 whitespace-pre-line text-label leading-5 text-foreground">{message.content}</p>
        </div>
      </div>
    )
  }

  return null
}

const ROUTE_TIER_KEYS = {
  fast: 'chat.autoModel.tierFast',
  balanced: 'chat.autoModel.tierBalanced',
  strong: 'chat.autoModel.tierStrong',
} as const

/** Under a request on an "Auto" session: the model Auto picked for it, with why on hover. */
function TurnModelRouteNote({ route }: { route: NonNullable<Message['modelRoute']> }) {
  const { t } = useTranslation()
  const model = getModelById(route.model)?.name ?? stripPiPrefixForDisplay(route.model)
  const tier = route.source === 'single' ? t('chat.autoModel.tierSingle') : t(ROUTE_TIER_KEYS[route.tier])
  const source = route.source === 'decision' ? t('chat.autoModel.sourceDecision') : route.source === 'heuristic' ? t('chat.autoModel.sourceHeuristic') : null
  return (
    <div className="mt-1 flex justify-end">
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role="note"
            tabIndex={0}
            aria-label={t('chat.autoModel.routedLabel', { model })}
            className="inline-flex select-none items-center gap-1 rounded-sm text-label-sm text-tertiary"
          >
            <Sparkles className="size-3 shrink-0" aria-hidden />
            {t('chat.autoModel.routed', { model })}
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <div>{tier}</div>
          {source && <div className="text-tertiary">{source}</div>}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

/**
 * MemoizedMessageBubble - Prevents re-renders of non-streaming messages
 *
 * During streaming, the entire message list gets updated on each delta.
 * This wrapper skips re-renders for messages that haven't changed,
 * significantly improving performance for long conversations.
 */
type MemoProps = Pick<MessageBubbleProps, 'message' | 'sessionId' | 'compactMode' | 'restore' | 'followedUp' | 'onToggleReaction'>

export function messageBubblePropsEqual(prev: MemoProps, next: MemoProps): boolean {
  // Always re-render streaming messages (content is changing)
  if (prev.message.isStreaming || next.message.isStreaming) {
    return false
  }
  // Skip re-render if key props unchanged. The queued / pending marks count: a message sent
  // mid-run kept its "Queued" chip for good, because its accept (and the turn's end) changed
  // only these and the bubble never re-rendered.
  return (
    prev.message.id === next.message.id &&
    prev.message.content === next.message.content &&
    prev.message.role === next.message.role &&
    prev.message.modelRoute === next.message.modelRoute &&
    // Emoji reactions come and go on a settled message
    prev.message.reactions === next.message.reactions &&
    prev.message.serverId === next.message.serverId &&
    prev.onToggleReaction === next.onToggleReaction &&
    prev.message.replyTo === next.message.replyTo &&
    prev.message.author?.id === next.message.author?.id &&
    prev.message.outside?.door === next.message.outside?.door &&
    prev.message.isQueued === next.message.isQueued &&
    prev.message.isPending === next.message.isPending &&
    prev.sessionId === next.sessionId &&
    prev.compactMode === next.compactMode &&
    // An error's Retry goes once the person writes after it
    !!prev.followedUp === !!next.followedUp &&
    // Edit and Restore appear once the message is in, and wait only for the server to take it
    prev.restore?.sessionId === next.restore?.sessionId &&
    prev.restore?.messageId === next.restore?.messageId &&
    prev.restore?.disabled === next.restore?.disabled
  )
}

export const MemoizedMessageBubble = React.memo(MessageBubble, messageBubblePropsEqual)
