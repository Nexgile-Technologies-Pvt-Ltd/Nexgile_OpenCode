/**
 * ContentFrame - Shared terminal-style card frame for all preview overlays
 *
 * Provides the "app window" look: rounded card with a title bar (icon, title, a status or
 * count, actions on the right), centered on a bg-foreground-3 background. Supports optional left and right sidebars
 * rendered outside the card (e.g., file navigation in MultiDiffPreviewOverlay).
 *
 * The card is always centered in the viewport. Sidebars are positioned absolutely
 * so they hang off the card edges without shifting its center position.
 *
 * The card grows to fit its content — no internal scrolling. When the card is taller
 * than the viewport, the parent scroll container (provided by FullscreenOverlayBase or
 * PreviewOverlay's contentArea) scrolls the entire card ("paper scrolling").
 * Uses margin:auto for centering which gracefully handles overflow (unlike items-center
 * which can clip the top of overflowing content).
 *
 * Width: the card takes the overlay's whole width (less its 24px gutters), so wide output
 * (commands, JSON, code) has the room; content wider still scrolls inside it. `maxWidth`
 * caps it, for a frame with sidebars (they hang outside the card).
 *
 * Layout (flow-based — lives inside the parent's scroll container):
 *   flex, px-6, min-h-full
 *     └── relative wrapper (full width, or maxWidth and centered; grows to content)
 *          ├── leftSidebar?  (absolute, right-full — hangs left of card)
 *          ├── Card (rounded-2xl, bg-background, shadow-strong, grows to content)
 *          │    ├── Title bar (centered title label)
 *          │    └── children (grows naturally)
 *          └── rightSidebar? (absolute, left-full — hangs right of card)
 *
 * Used by: TerminalPreviewOverlay, CodePreviewOverlay, GenericOverlay,
 *          JSONPreviewOverlay, MultiDiffPreviewOverlay
 */

import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export interface ContentFrameProps {
  /** Title bar label, at the bar's left */
  title: string
  /** Icon before the title */
  icon?: LucideIcon
  /** Beside the title: a status or a count (e.g. "Failed", "2 fields") */
  meta?: ReactNode
  /** At the title bar's right end (e.g. a copy button) */
  actions?: ReactNode
  /** Least height of the card: 320 by default (a window), 0 to fit its content */
  minHeight?: number
  /** Most the card may take (default: the overlay's whole width). Sidebars are outside it. */
  maxWidth?: number
  /** Optional content rendered to the left of the card (e.g., sidebar navigation) */
  leftSidebar?: ReactNode
  /** Optional content rendered to the right of the card */
  rightSidebar?: ReactNode
  /** Content rendered inside the card, below the title bar */
  children: ReactNode
}

export function ContentFrame({
  title,
  icon: Icon,
  meta,
  actions,
  minHeight = 320,
  maxWidth,
  leftSidebar,
  rightSidebar,
  children,
}: ContentFrameProps) {
  return (
    <div className="flex px-6">
      {/* Relative wrapper — horizontally centered via mx-auto. Vertical centering is handled
          by parent (FullscreenOverlayBase's centering wrapper). Card grows to fit content. */}
      <div
        className="relative mx-auto w-full"
        style={maxWidth ? { maxWidth } : undefined}
      >
        {/* Left sidebar — absolutely positioned to the left of the card */}
        {leftSidebar && (
          <div className="absolute right-full top-0 h-full mr-4 overflow-y-auto">
            {leftSidebar}
          </div>
        )}

        {/* Main card — grows to fit content, no internal scrolling */}
        <div
          data-content-frame=""
          className="flex flex-col rounded-xl overflow-hidden backdrop-blur-sm shadow-strong bg-background ring-1 ring-foreground/[0.06]"
          style={{ minHeight }}
        >
          {/* Title bar: icon, title and its status on the left, actions on the right */}
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-foreground/[0.07] bg-foreground/[0.018] pl-4 pr-2 select-none">
            {Icon && <Icon className="size-4 shrink-0 text-tertiary" aria-hidden="true" />}
            <div data-content-frame-title="" className="truncate text-[0.8125rem] font-semibold text-foreground/80">
              {title}
            </div>
            {meta}
            {actions && <div className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</div>}
          </div>

          {/* Content area — grows naturally with content, no scroll constraint */}
          <div>
            {children}
          </div>
        </div>

        {/* Right sidebar — absolutely positioned to the right of the card */}
        {rightSidebar && (
          <div className="absolute left-full top-0 h-full ml-4 overflow-y-auto">
            {rightSidebar}
          </div>
        )}
      </div>
    </div>
  )
}
