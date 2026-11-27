import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BookmarkPlus, Check, Copy, FileText, MoreHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '../../ui/StyledDropdown'
import { cn } from '../../../lib/utils'
import { MessageTime } from '../MessageTime'
import { TurnIconButton } from './TurnIconButton'
import { HOVER_REVEAL } from './turn-classes'
import { ReplyButton } from '../reply'

export interface ResponseFooterProps {
  /** Whether the copy action just succeeded (shows ✓ for 2s) */
  copied: boolean
  onCopy: () => void
  /** When the reply was given, beside Copy */
  timestamp?: number
  /**
   * A plan's "Open preview": given only while its preview is closed (a plan's preview opens by
   * itself beside the chat, so the button is there to bring it back once closed)
   */
  onOpenPreview?: () => void
  /**
   * 'answer': quiet row under the answer, revealed on hover/focus of the answer.
   * 'plan': bottom bar of the plan card, always visible (it holds the plan's choices).
   */
  variant: 'answer' | 'plan'
  /** Right-aligned content (the plan's choices, Accept plan) */
  trailing?: React.ReactNode
  /** Save as artifact (ART-31): in the answer's menu; no menu without it */
  onSaveAsArtifact?: () => void
  /** Before Copy: the app's own action (the emoji React button) */
  leading?: React.ReactNode
  /** Reply to this answer: the Reply button before Copy; none without it */
  onReply?: () => void
}

/** Response footer (spec §7.4 "Turn footer"): Reply, Copy and the time, and a closed plan's Open preview. */
export function ResponseFooter({
  copied,
  onCopy,
  timestamp,
  onOpenPreview,
  variant,
  trailing,
  onSaveAsArtifact,
  leading,
  onReply,
}: ResponseFooterProps) {
  const { t } = useTranslation()
  const copyLabel = copied ? t('common.copied') : t('common.copy')

  return (
    <div
      data-touch-reveal={variant === 'answer' ? 'true' : undefined}
      data-response-footer
      className={cn(
        'flex min-w-0 items-center gap-0.5',
        variant === 'answer'
          ? cn(HOVER_REVEAL, '-ml-1 group-hover/answer:opacity-100 group-hover/answer:duration-instant group-focus-within/answer:opacity-100')
          : 'border-t border-subtle px-2 py-1.5'
      )}
    >
      {leading}
      {onReply && <ReplyButton onReply={onReply} />}
      <TurnIconButton
        aria-label={copyLabel}
        tooltip
        icon={copied ? <Check className="size-3.5 text-success" /> : <Copy />}
        onClick={onCopy}
        className="turn-action-btn select-none"
      />
      {onSaveAsArtifact && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <TurnIconButton
              aria-label={t('chat.messageActions')}
              icon={<MoreHorizontal />}
              data-testid="message-actions"
              className="turn-action-btn select-none"
            />
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="start" style={{ zIndex: 'var(--z-floating-menu, 400)' }}>
            <StyledDropdownMenuItem onSelect={onSaveAsArtifact}>
              <BookmarkPlus className="size-3.5" aria-hidden />
              <span>{t('artifacts.save.action')}</span>
            </StyledDropdownMenuItem>
          </StyledDropdownMenuContent>
        </DropdownMenu>
      )}
      {timestamp !== undefined && (
        <MessageTime at={timestamp} className="select-none px-1 text-caption text-tertiary" />
      )}
      {onOpenPreview && (
        <button
          type="button"
          data-plan-preview
          onClick={onOpenPreview}
          className="motion-press state-overlay ml-1 inline-flex h-control items-center gap-1.5 rounded-md px-2 text-label text-secondary focus-visible:ring-2 focus-visible:ring-accent"
        >
          <FileText aria-hidden className="size-3.5" />
          {t('overlay.openPreview')}
        </button>
      )}
      {trailing && <div className="ml-auto flex shrink-0 items-center">{trailing}</div>}
    </div>
  )
}
