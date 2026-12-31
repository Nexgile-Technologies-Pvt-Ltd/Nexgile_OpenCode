/** A pane with a title and a cross beside the transcript, over it on a narrow chat page: "Go on in the cloud" (CLI-5) and "Share this chat" (SHW-4). */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { hasOpenOverlay } from '@/lib/overlay-detection'
import { cn } from '@/lib/utils'
import { SidePaneEdge, useSidePaneWidth } from './SidePaneEdge'

const DEFAULT_WIDTH = 460
const MIN_WIDTH = 320
const MAX_WIDTH = 800

/** The menu that opened the panel gives the focus back to its button while it closes: the panel takes it from there, until the person does something. */
function holdFocus(panel: HTMLElement | null): (() => void) | undefined {
  if (!panel) return undefined
  const take = () => panel.focus({ preventScroll: true })
  const onFocus = ({ target }: FocusEvent) => { if (!(target instanceof Node && panel.contains(target))) queueMicrotask(take) }
  const end = () => {
    clearTimeout(timer)
    document.removeEventListener('focusin', onFocus)
    document.removeEventListener('keydown', end, true)
    document.removeEventListener('pointerdown', end, true)
  }
  const timer = setTimeout(end, 600)
  take()
  document.addEventListener('focusin', onFocus)
  document.addEventListener('keydown', end, true)
  document.addEventListener('pointerdown', end, true)
  return end
}

interface ChatSidePaneProps {
  /** Of the chat that it belongs to: with another one it takes the focus again. */
  sessionId: string
  title: string
  /** What the edge is called for a screen reader. */
  resizeLabel: string
  /** Where the width is kept on this device. */
  widthKey: string
  testId: string
  onClose: () => void
  children: React.ReactNode
}

export function ChatSidePane({ sessionId, title, resizeLabel, widthKey, testId, onClose, children }: ChatSidePaneProps) {
  const { t } = useTranslation()
  const { width, setWidth, keep } = useSidePaneWidth(widthKey, MIN_WIDTH, MAX_WIDTH)
  const panelRef = React.useRef<HTMLElement>(null)
  const titleId = React.useId()
  React.useEffect(() => holdFocus(panelRef.current), [sessionId])

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || hasOpenOverlay()) return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <aside
      ref={panelRef}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid={testId}
      style={{ '--chat-side-pane-width': `${width ?? DEFAULT_WIDTH}px` } as React.CSSProperties}
      className={cn(
        'relative flex h-full w-[var(--chat-side-pane-width)] min-w-0 shrink-0 flex-col border-l border-subtle bg-background outline-none',
        // A narrow chat page: a sheet over the transcript, as the creation panel; all of it on a phone
        '@max-[899px]/chatpage:absolute @max-[899px]/chatpage:inset-y-0 @max-[899px]/chatpage:right-0 @max-[899px]/chatpage:z-20',
        '@max-[899px]/chatpage:w-[min(92%,var(--chat-side-pane-width))] @max-[899px]/chatpage:shadow-modal-small',
        '@max-[479px]/chatpage:w-full @max-[479px]/chatpage:border-l-0',
      )}
    >
      <SidePaneEdge label={resizeLabel} min={MIN_WIDTH} max={MAX_WIDTH} onResize={setWidth} onResized={keep} className="@max-[899px]/chatpage:hidden" />
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-subtle pl-4 pr-2">
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-label font-medium text-foreground">{title}</h2>
        <IconButton tooltipSide="bottom" size="md" aria-label={t('common.close')} tooltip icon={<X className="size-4" />} onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">{children}</div>
    </aside>
  )
}
