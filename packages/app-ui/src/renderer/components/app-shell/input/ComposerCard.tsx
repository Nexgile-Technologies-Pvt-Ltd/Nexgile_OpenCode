import * as React from 'react'
import { Plus } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { useFieldSizingFallback } from '@/hooks/useFieldSizingFallback'
import { mergeRefs } from '@/lib/merge-refs'
import { cn } from '@/lib/utils'
import { COMPOSER_CARD, COMPOSER_CARD_EDGE, COMPOSER_LIFT, COMPOSER_TOOLBAR_ROW } from './composer-styles'

/**
 * ComposerCard — the chat's message box, for the app's other boxes (the project chat's box to the
 * coordinator, a thread's box, the `/btw` side question). The chat's box (FreeFormInput) is drawn
 * from the same classes, so every box looks the same:
 *
 *   ┌──────────────────────────────────────────────┐
 *   │ +   the words…                            ⬆  │   leading · children · trailing
 *   └──────────────────────────────────────────────┘
 *     📁 folder ⌄                  model ⌄  effort ⌄    toolbarStart · toolbarEnd
 *
 * "+" and Send keep to the words' last line; the choices sit on a row under the card.
 */
export function ComposerCard({ leading, trailing, children, hint, toolbarStart, toolbarEnd, toolbarOverlay, toolbarTestId, active = true, className }: {
  /** At the card's left (the "+" that attaches files: ComposerAttachButton) */
  leading?: React.ReactNode
  /** At the card's right (SendButton) */
  trailing?: React.ReactNode
  /** The words (ComposerTextarea), with what goes with them above (attached files) */
  children: React.ReactNode
  /** A line right under the card (PromptHintLine) */
  hint?: React.ReactNode
  /** The row under the card: its left end (the folder) and its right end (model, effort) */
  toolbarStart?: React.ReactNode
  toolbarEnd?: React.ReactNode
  /** Laid over the row under the card ("Press Esc again to interrupt") */
  toolbarOverlay?: React.ReactNode
  toolbarTestId?: string
  /** The box of the panel in use: the raised shadow (others sit flatter, as the chat's do) */
  active?: boolean
  className?: string
}) {
  return (
    <div className={className}>
      <div className={cn(COMPOSER_CARD, active && COMPOSER_LIFT)} data-message-box="">
        {leading && <div className={COMPOSER_CARD_EDGE}>{leading}</div>}
        {/* Without "+", the words start where the chat's would (14px in) */}
        <div className={cn('min-w-0 flex-1 overflow-hidden rounded-r-2xl', !leading && 'pl-0.5', trailing && '[&>textarea]:pr-16')}>{children}</div>
        {/* Keep Send inside the input, clear of the native scrollbar on the far right. */}
        {trailing && <div className="absolute right-5 bottom-[11px] pointer-coarse:right-2 pointer-coarse:bottom-1">{trailing}</div>}
      </div>
      {hint}
      {(toolbarStart || toolbarEnd || toolbarOverlay) && (
        // data-composer-detached: the chat's row rules (index.css) — its buttons in regular weight
        <div className={cn('relative', COMPOSER_TOOLBAR_ROW)} data-composer-detached="" data-testid={toolbarTestId}>
          {toolbarOverlay}
          {/* Short of room, the folder's name gives way first and the model keeps its name, as the chat's row.
              The 4px inset keeps focus rings visible inside each clipping group. */}
          {toolbarStart && <div className="-m-1 flex min-w-0 shrink-[10] items-center gap-1 overflow-hidden p-1">{toolbarStart}</div>}
          <div className="flex-1" />
          {toolbarEnd && <div className="-m-1 flex min-w-0 shrink items-center gap-1 overflow-hidden p-1">{toolbarEnd}</div>}
        </div>
      )}
    </div>
  )
}

/**
 * The words in a ComposerCard: the chat's copy type (15/24), one line high while empty, growing
 * with what is typed up to 12rem (also without `field-sizing`: useFieldSizingFallback, WEB-12).
 */
export const ComposerTextarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function ComposerTextarea({ className, style, rows = 1, ...props }, ref) {
    const own = React.useRef<HTMLTextAreaElement | null>(null)
    useFieldSizingFallback(own, props.value === undefined ? undefined : String(props.value))
    const setRef = React.useMemo(() => mergeRefs(own, ref), [ref])
    return (
      <textarea
        ref={setRef}
        rows={rows}
        dir="auto"
        className={cn(
          'field-sizing-content block max-h-48 w-full resize-none bg-transparent px-1.5 py-3.5 text-copy text-foreground outline-none',
          'placeholder:text-tertiary disabled:cursor-not-allowed disabled:text-disabled',
          className,
        )}
        style={{ lineHeight: 'var(--lh-copy)', ...style }}
        {...props}
      />
    )
  },
)

/** The "+" at a ComposerCard's left, as the chat's: attaches files. */
export function ComposerAttachButton({ label, onClick, disabled, testId }: {
  label: string
  onClick: () => void
  disabled?: boolean
  testId?: string
}) {
  return (
    <IconButton
      aria-label={label}
      tooltip={label}
      icon={<Plus />}
      onClick={onClick}
      disabled={disabled}
      className="input-toolbar-btn"
      data-testid={testId}
    />
  )
}
