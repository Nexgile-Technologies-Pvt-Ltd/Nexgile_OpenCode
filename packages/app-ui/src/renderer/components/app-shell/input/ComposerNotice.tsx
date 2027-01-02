import * as React from 'react'
import { cn } from '@/lib/utils'

export interface ComposerNoticeProps {
  /** A lucide icon element; drawn 14px in the info color */
  icon: React.ReactNode
  /** What the notice says, on one line beside the icon */
  children: React.ReactNode
  /** The action at the end of the line ("Trust folder", "Review hooks"); none for who may not do it */
  actionLabel: string
  onAction?: () => void
  actionDisabled?: boolean
  /** Tooltip for the whole notice (e.g. the folder's full path) */
  title?: string
  /** Spacing from where it is placed */
  className?: string
  'data-testid'?: string
}

/**
 * A notice just above the message box that the person acts on (trust this folder, review its
 * hooks): an info-tinted line with an icon, the words and an underlined action. The same in every
 * chat: the chat and a thread's chat (FreeFormInput) and the project chat.
 */
export function ComposerNotice({ icon, children, actionLabel, onAction, actionDisabled, title, className, ...rest }: ComposerNoticeProps) {
  return (
    <div
      className={cn('flex shrink-0 flex-wrap items-center gap-2 rounded-lg bg-info-tint px-3 py-2 text-label-sm text-secondary', className)}
      title={title}
      data-testid={rest['data-testid']}
      data-composer-notice
    >
      <span aria-hidden className="flex shrink-0 text-info [&_svg]:size-3.5">{icon}</span>
      {/* With large letters on a phone the action goes below: beside it the text had one word in each line */}
      <span className="min-w-0 flex-[1_1_min(9rem,calc(100%-2rem))]">{children}</span>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          disabled={actionDisabled}
          className="min-h-control-sm shrink-0 font-medium text-foreground underline underline-offset-2 disabled:opacity-50"
        >
          {actionLabel}
        </button>
      )}
    </div>
  )
}
