/**
 * PanelHeaderRow — the 48px row a top-level panel starts with.
 *
 * On desktop the panels' header rows run to the window top and are its title bar. The window's
 * top-right corner belongs to the title-bar controls, which float above the app: TitleBarActions
 * (terminal, editor, …) and, on Windows, the caption buttons − □ × (TitleBar.tsx). AppShell
 * publishes their width as --titlebar-right-inset. The row of the column at the window's right
 * edge (PanelEdgeContext) keeps that corner in its own layout:
 *
 *   [ content: flex-1, min-w-0, clipped ][ corner reserve: shrink-0 ]
 *
 * The content gives way inside its own area and never runs under the corner. A crowded header
 * gives way in this order: its title truncates, button labels drop (PanelHeaderButton), then
 * low-priority actions move into a ⋯ menu (PanelHeaderOverflowMenu). The content area is a size
 * container named `header`, so its controls respond to the room actually left beside the reserve
 * (HEADER_HIDE_BELOW and friends), not to the panel's width.
 *
 * Every row is a header row (data-panel-header): draggable title bar on desktop with its controls
 * opting out, and closed by a hairline (index.css).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { useCompensateForStoplight } from '@/context/StoplightContext'
import { useIsAtRightEdge } from '@/context/PanelEdgeContext'
import { Button, IconButton, type ButtonProps } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'

/** Room the row's last control keeps from the title-bar controls (TitleBar.tsx ROW_EDGE_PADDING) */
export const PANEL_HEADER_CORNER_GAP = 10

/**
 * Width of the corner the row keeps free: the title-bar controls and the gap before them. Without
 * title-bar controls (macOS and Linux with no window actions showing) the inset is 0 and only the
 * gap remains.
 */
const CORNER_RESERVE_WIDTH = `calc(var(--titlebar-right-inset, 0px) + ${PANEL_HEADER_CORNER_GAP}px)`

/** Leading inset past the traffic lights / floating sidebar toggle (AppShell --titlebar-left-inset) */
const STOPLIGHT_INSET = 'var(--titlebar-left-inset, 84px)'

/**
 * The content area clips sideways so nothing can paint under the corner. Its clip edge sits 4px
 * outside the controls, room for a focus ring (2px outline + 2px offset, base.css) and a button's
 * shadow ring: 4px of padding the same negative margin takes back, so the controls keep their room
 * and the container queries their width. (overflow-clip-margin would do this, but Chromium ignores
 * it when only one axis clips.) Upwards and downwards it does not clip: badges may overhang the row.
 */
const CONTENT_STYLE: React.CSSProperties = { overflowX: 'clip', paddingInline: 4, marginInline: -4 }

export interface PanelHeaderRowProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Classes for the content area, a flex row with its items centred: its gap and alignment */
  contentClassName?: string
  /**
   * The row is its panel's title row (default). False for a header under the title row, such as a
   * side panel's: it reserves no corner and takes no leading inset.
   */
  titleRow?: boolean
  /** Inset the leading edge past the traffic lights / floating sidebar toggle (default: StoplightContext) */
  compensateForStoplight?: boolean
  /**
   * Rendered in the row itself, outside the content area, e.g. an absolutely positioned title that
   * centres on the whole row (PanelHeader's compact layout); the content's controls stay above it.
   */
  overlay?: React.ReactNode
}

export const PanelHeaderRow = React.forwardRef<HTMLDivElement, PanelHeaderRowProps>(function PanelHeaderRow(
  { className, contentClassName, titleRow = true, compensateForStoplight, overlay, style, children, ...props },
  ref,
) {
  const atRightEdge = useIsAtRightEdge()
  const contextCompensate = useCompensateForStoplight()
  const reserveCorner = titleRow && atRightEdge
  const insetLeading = titleRow && (compensateForStoplight ?? contextCompensate)
  return (
    <div
      ref={ref}
      data-panel-header=""
      className={cn('flex h-12 shrink-0 items-center', className)}
      style={{
        ...style,
        ...(insetLeading ? { paddingLeft: STOPLIGHT_INSET } : null),
        // The reserve carries the trailing space itself
        ...(reserveCorner ? { paddingRight: 0 } : null),
      }}
      {...props}
    >
      {/* Before the content: the content area (a stacking context, as a size container) paints over it */}
      {overlay}
      <div className={cn('@container/header flex h-full min-w-0 flex-1 items-center', contentClassName)} style={CONTENT_STYLE}>
        {children}
      </div>
      {reserveCorner && (
        <div aria-hidden data-titlebar-reserve="" className="h-full shrink-0" style={{ width: CORNER_RESERVE_WIDTH }} />
      )}
    </div>
  )
})

/**
 * Content widths a header adapts at (Tailwind's container sizes): xs 20rem, sm 24rem, md 28rem,
 * lg 32rem, xl 36rem, 2xl 42rem. A header picks its own from what it holds. `6rem` is for the row of
 * a narrow column at the window's edge, where the title-bar controls leave room for little more
 * than a couple of icon buttons (the code editor's).
 */
export type HeaderBreakpoint = '6rem' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'

/** Hides an element while the header's content area is narrower than the breakpoint. */
export const HEADER_HIDE_BELOW: Record<HeaderBreakpoint, string> = {
  '6rem': '@max-[6rem]/header:hidden',
  xs: '@max-xs/header:hidden',
  sm: '@max-sm/header:hidden',
  md: '@max-md/header:hidden',
  lg: '@max-lg/header:hidden',
  xl: '@max-xl/header:hidden',
  '2xl': '@max-2xl/header:hidden',
}

/** Shows an icon button only while the content area is narrower than the breakpoint (the ⋯ menu). */
const SHOW_BELOW: Record<HeaderBreakpoint, string> = {
  '6rem': 'hidden @max-[6rem]/header:inline-grid',
  xs: 'hidden @max-xs/header:inline-grid',
  sm: 'hidden @max-sm/header:inline-grid',
  md: 'hidden @max-md/header:inline-grid',
  lg: 'hidden @max-lg/header:inline-grid',
  xl: 'hidden @max-xl/header:inline-grid',
  '2xl': 'hidden @max-2xl/header:inline-grid',
}

/**
 * A labelled button turned icon-only: square at whatever height it has (28px, 36px compact), icon
 * centred (a button of its own markup brings `justify-center`).
 */
export const HEADER_ICON_ONLY_BELOW: Record<HeaderBreakpoint, string> = {
  '6rem': '@max-[6rem]/header:aspect-square @max-[6rem]/header:px-0',
  xs: '@max-xs/header:aspect-square @max-xs/header:px-0',
  sm: '@max-sm/header:aspect-square @max-sm/header:px-0',
  md: '@max-md/header:aspect-square @max-md/header:px-0',
  lg: '@max-lg/header:aspect-square @max-lg/header:px-0',
  xl: '@max-xl/header:aspect-square @max-xl/header:px-0',
  '2xl': '@max-2xl/header:aspect-square @max-2xl/header:px-0',
}

/**
 * Takes a label out of sight while the content area is narrower than the breakpoint, and keeps it as
 * its control's accessible name: for a labelled control of its own markup that names itself by its
 * text and shows a `title` on hover (PanelHeaderButton drops its label and names itself instead).
 */
export const HEADER_VISUALLY_HIDE_BELOW: Record<HeaderBreakpoint, string> = {
  '6rem': '@max-[6rem]/header:sr-only',
  xs: '@max-xs/header:sr-only',
  sm: '@max-sm/header:sr-only',
  md: '@max-md/header:sr-only',
  lg: '@max-lg/header:sr-only',
  xl: '@max-xl/header:sr-only',
  '2xl': '@max-2xl/header:sr-only',
}

export interface PanelHeaderButtonProps extends Omit<ButtonProps, 'children' | 'aria-label' | 'asChild'> {
  icon: React.ReactNode
  /** The button's text beside its icon; once it drops, the tooltip and accessible name */
  label: string
  /** Below this content width the label drops and the button is icon-only */
  iconOnlyBelow: HeaderBreakpoint
}

/** True when the label has left the layout (the button is icon-only). */
function labelHidden(label: HTMLElement | null): boolean {
  return !!label && label.getClientRects().length === 0
}

/**
 * A header button with an icon and a text label. When its header is crowded the label drops (a
 * container query, no measuring) and the button turns icon-only, named by an aria-label and a
 * tooltip; the tooltip shows only while the label is hidden.
 */
export const PanelHeaderButton = React.forwardRef<HTMLButtonElement, PanelHeaderButtonProps>(function PanelHeaderButton(
  { icon, label, iconOnlyBelow, className, ...props },
  ref,
) {
  const labelRef = React.useRef<HTMLSpanElement>(null)
  const [tooltipOpen, setTooltipOpen] = React.useState(false)
  return (
    <Tooltip open={tooltipOpen} onOpenChange={open => setTooltipOpen(open && labelHidden(labelRef.current))}>
      <TooltipTrigger asChild>
        <Button ref={ref} type="button" aria-label={label} className={cn(HEADER_ICON_ONLY_BELOW[iconOnlyBelow], className)} {...props}>
          {icon}
          <span ref={labelRef} className={HEADER_HIDE_BELOW[iconOnlyBelow]}>{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
})

export interface PanelHeaderOverflowItem {
  key: string
  icon?: React.ReactNode
  label: string
  onSelect: () => void
  disabled?: boolean
}

interface PanelHeaderOverflowMenuProps {
  /** The actions it takes over; each hides inline with `HEADER_HIDE_BELOW[showBelow]` */
  items: PanelHeaderOverflowItem[]
  /**
   * Menu content after the items, e.g. the entries of a ⋯ menu the row already has (hidden inline
   * at the same width), so a crowded row shows one ⋯ menu, not two. Brings its own separators.
   */
  children?: React.ReactNode
  /** The menu shows below this content width, where those actions leave the row */
  showBelow: HeaderBreakpoint
  className?: string
  /**
   * When the menu closes: e.g. an entry that opened an editor keeps the keyboard there, where the
   * menu would give the focus back to its ⋯ button
   */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * The ⋯ menu a crowded header moves its low-priority actions into. It shows only below
 * `showBelow`; the actions it lists hide inline at the same width, so each is in one place at a time.
 * (Its content opens in a portal, outside the header's container queries: what it lists is fixed,
 * and only its trigger and the inline actions respond to the width.)
 */
export function PanelHeaderOverflowMenu({ items, children, showBelow, className, onCloseAutoFocus }: PanelHeaderOverflowMenuProps) {
  const { t } = useTranslation()
  if (items.length === 0 && !children) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          icon={<MoreHorizontal />}
          aria-label={t('common.more')}
          tooltip
          tooltipSide="bottom"
          className={cn(SHOW_BELOW[showBelow], className)}
          data-panel-header-overflow=""
        />
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" minWidth="min-w-48" onCloseAutoFocus={onCloseAutoFocus}>
        {items.map(item => (
          <StyledDropdownMenuItem key={item.key} disabled={item.disabled} onClick={item.onSelect}>
            {item.icon}
            <span className="flex-1">{item.label}</span>
          </StyledDropdownMenuItem>
        ))}
        {children}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
