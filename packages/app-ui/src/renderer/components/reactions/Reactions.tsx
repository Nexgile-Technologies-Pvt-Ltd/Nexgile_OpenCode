/**
 * Emoji reactions under a message, as a messaging app has them:
 * - `ReactButton`: the smiley-plus in a message's hover actions; it opens the quick reactions and
 *   the emoji picker.
 * - `ReactionBar`: the reactions given, one chip per emoji with its count. A click on a chip adds
 *   the person's own reaction, or takes it back; it names everybody who gave it. More are added from the message's React button.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { SmilePlus } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import type { MessageReaction } from '@nexgile/core/types'
import { summarizeReactions } from '@nexgile/shared/reactions'
import { useMemberId } from '@/host'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { EmojiPicker, noteEmojiPicked, readRecentEmoji } from './EmojiPicker'
import { quickReactions } from './emoji-catalog'

/** Same look as the transcript's other small icon buttons (Copy). */
const ICON_BUTTON = 'motion-press inline-grid size-control-sm flex-none place-items-center rounded-sm text-secondary hover:bg-fill-hover hover:text-foreground active:bg-fill-pressed data-[state=open]:bg-fill-hover data-[state=open]:text-foreground [&_svg]:size-3.5'

export interface ReactButtonProps {
  /**
   * The person picked `emoji` for the message. It becomes a recent pick only once it is on the
   * message: when this resolves true (false: refused), or returns nothing (already there).
   */
  onPick: (emoji: string) => Promise<boolean> | void
  /** Where the picker opens from the button */
  align?: 'start' | 'end'
  className?: string
}

export function ReactButton({ onPick, align = 'start', className }: ReactButtonProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const quick = React.useMemo(() => (open ? quickReactions(readRecentEmoji()) : []), [open])
  // The popover hands focus back to this button when it closes, and focus opens a tooltip. After a pick that
  // tooltip covered the chip the pick had just added (with a font wider than Inter, as DejaVu Sans on Linux), so
  // focus that comes back from the popover opens none, until the pointer comes back or the focus moves on.
  const [tooltip, setTooltip] = React.useState(false)
  const focusFromPopover = React.useRef(false)

  const pick = (emoji: string) => {
    setOpen(false)
    const added = onPick(emoji)
    if (!added) noteEmojiPicked(emoji)
    else void added.then(ok => { if (ok) noteEmojiPicked(emoji) })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip open={tooltip} onOpenChange={next => setTooltip(next && !focusFromPopover.current)}>
        {/* The popover's trigger outside: it is a plain function component, so inside the tooltip's
            trigger (which hands its child a ref) React 18 drops the tooltip's anchor and warns */}
        <PopoverTrigger asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('reactions.add')}
              data-slot="icon-button"
              data-testid="react-button"
              className={cn(ICON_BUTTON, 'select-none', className)}
              onPointerEnter={() => { focusFromPopover.current = false }}
              onBlur={() => { focusFromPopover.current = false }}
            >
              <SmilePlus aria-hidden />
            </button>
          </TooltipTrigger>
        </PopoverTrigger>
        {!open && <TooltipContent>{t('reactions.add')}</TooltipContent>}
      </Tooltip>
      {/* No taller than the room on the side it opens (a short or zoomed-in window): the emoji grid
          gives up height, the search and the section buttons stay */}
      <PopoverContent
        align={align}
        side="top"
        className="flex max-h-(--radix-popover-content-available-height) w-auto flex-col overflow-hidden p-0"
        onClick={e => e.stopPropagation()}
        onCloseAutoFocus={() => { focusFromPopover.current = true }}
        data-testid="react-popover"
      >
        <div className="flex shrink-0 items-center gap-0.5 border-b border-subtle px-2 py-1.5" role="group" aria-label={t('reactions.recent')}>
          {quick.map(emoji => (
            <button
              key={emoji}
              type="button"
              aria-label={emoji}
              onClick={() => pick(emoji)}
              className="motion-press grid size-8 place-items-center rounded-md text-[1.25rem] leading-none hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              data-testid="quick-reaction"
            >
              {emoji}
            </button>
          ))}
        </div>
        <EmojiPicker onPick={pick} />
      </PopoverContent>
    </Popover>
  )
}

export interface ReactionBarProps {
  reactions: readonly MessageReaction[] | undefined
  /** The person adds or takes back their own `emoji`; chips are read-only without it */
  onToggle?: (emoji: string) => void
  /** Who the non-person reactions are from, as the chat names them ("Agent", "Coordinator") */
  otherName: string
  /** Right-align the chips (under the person's own bubble) */
  align?: 'start' | 'end'
  className?: string
}

export function ReactionBar({ reactions, onToggle, otherName, align = 'start', className }: ReactionBarProps) {
  const { t, i18n } = useTranslation()
  const memberId = useMemberId()
  const summaries = React.useMemo(() => summarizeReactions(reactions, memberId), [reactions, memberId])
  if (summaries.length === 0) return null

  return (
    <div
      role="group"
      aria-label={t('reactions.label')}
      data-testid="reaction-bar"
      className={cn('flex flex-wrap items-center gap-1', align === 'end' && 'justify-end', className)}
    >
      {summaries.map(summary => {
        const names = [
          ...(summary.byPerson ? [t('reactions.you')] : []),
          ...summary.others,
          ...(summary.byAgent ? [otherName] : []),
        ]
        const who = t('reactions.by', { names: new Intl.ListFormat(i18n.language || 'en', { type: 'conjunction' }).format(names), emoji: summary.emoji })
        return (
          <Tooltip key={summary.emoji}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-pressed={summary.byPerson}
                aria-label={who}
                disabled={!onToggle}
                onClick={() => onToggle?.(summary.emoji)}
                data-testid="reaction-chip"
                data-emoji={summary.emoji}
                data-by-person={summary.byPerson ? 'true' : undefined}
                data-by-agent={summary.byAgent ? 'true' : undefined}
                className={cn(
                  'motion-press inline-flex h-6 select-none items-center gap-1 rounded-full border px-2 text-label-sm tabular-nums transition-colors duration-micro',
                  summary.byPerson
                    ? 'border-accent/40 bg-accent/10 text-foreground hover:bg-accent/15'
                    : 'border-subtle bg-transparent text-secondary hover:bg-fill-hover',
                  'disabled:cursor-default disabled:hover:bg-transparent'
                )}
              >
                <span aria-hidden className="text-[0.875rem] leading-none">{summary.emoji}</span>
                {summary.count > 1 && <span aria-hidden>{summary.count}</span>}
              </button>
            </TooltipTrigger>
            <TooltipContent>{who}</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
