/**
 * PanelStackContainer
 *
 * Horizontal layout container for ALL panels:
 * Sidebar → Navigator → Content Panel(s) with resize sashes, and the code editor beside them.
 *
 * The arrangement is movable (shell-layout.ts): the sidebar and the list sit on the left or the
 * right window edge, and the editor on either side of the content panels. Columns are placed with
 * CSS flex `order` — the DOM order is fixed, so flipping a side never remounts anything.
 *
 * Content panels use CSS flex-grow with their proportions as weights:
 * - Each panel gets `flex: <proportion> 1 0px` with `min-width: PANEL_MIN_WIDTH`
 * - Flex distributes available space proportionally — panels fill the viewport
 * - When panels hit min-width, overflow-x: auto kicks in naturally
 *
 * Sidebar and Navigator are NOT part of the proportional layout —
 * they have their own fixed/user-resizable widths managed by AppShell.
 * They just reduce the available width for content panels and scroll with everything else.
 *
 * Materials (design spec §7.1): the sidebar sits flush on the navigator canvas; the navigator (list)
 * and the first content panel share ONE paper card — they are joined edge to edge and the list's
 * hairline is the divider. Additional panels get their own card.
 *
 * Motion (spec §6.3): collapsing/expanding the sidebar or the list commits the layout ONCE and FLIPs
 * the cards from where they were (transform only — no width/margin/padding animation, so no layout
 * per frame). The card material scales while the content translates, so text never stretches.
 * Keyboard toggles (⌘B, ⌘.) are instant, as are drags and the compact layout.
 *
 * Compact mode (mobile / narrow window):
 * The flex layout is replaced with an absolute-positioned, transform-animated
 * stack — navigator and the focused content panel both stay mounted and slide
 * in/out via CompactPanelTransition. This produces an iOS UINavigationController
 * feel rather than a CSS reflow.
 */

import { useRef, useEffect, useLayoutEffect, useState, useCallback } from 'react'
import { flushSync } from 'react-dom'
import { useAtomValue } from 'jotai'
import { FlipOnChange, cancelFlip, cancelSlideOut, playSlideX, SPRING, type FlipTarget } from '@nexgile/ui/motion'
import { slideThere } from '@nexgile/ui/reduced-motion'
import { cn } from '@/lib/utils'
import { useToastAnchor } from '@/components/ui/sonner'
import { PanelRightEdgeProvider } from '@/context/PanelEdgeContext'
import { panelStackAtom, focusedPanelIdAtom, focusedPanelRouteAtom } from '@/atoms/panel-stack'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import { isDetailNavState } from '@/lib/nav-helpers'
import { peekAppHost } from '@/host'
import { PanelSlot, type PanelSlotElements } from './PanelSlot'
import { PanelResizeSash } from './PanelResizeSash'
import { CompactPanelTransition } from './CompactPanelTransition'
import type { ShellLayout } from './shell-layout'
import {
  PANEL_GAP,
  PANEL_EDGE_INSET,
  PANEL_STACK_VERTICAL_OVERFLOW,
  PANEL_SCROLL_END_PADDING,
  RADIUS_INNER,
} from './panel-constants'

/** Visual breathing room between the fixed compact TopBar and the first panel. */
const COMPACT_PANEL_TOP_GAP = 8

interface PanelStackContainerProps {
  sidebarSlot: React.ReactNode
  sidebarWidth: number
  navigatorSlot: React.ReactNode
  navigatorWidth: number
  isSidebarAndNavigatorHidden: boolean
  /** Where each column goes and which ones touch the window edges (computeShellLayout) */
  layout: ShellLayout
  /**
   * Whether the leftmost header insets past the title-bar controls there (the floating sidebar
   * toggle, the macOS traffic lights) — AppShell publishes the width as --titlebar-left-inset.
   */
  leadingInset: boolean
  /** The code editor pane (desktop), placed beside the content panels by `layout` */
  editorSlot?: React.ReactNode
  /** The editor pane's width while open (toast placement) */
  editorWidth?: number
  /** Compact mode: single-panel, list/content toggle (mobile or narrow window) */
  isCompact?: boolean
  isResizing?: boolean
  /**
   * Whether showing/hiding the sidebar or the list animates. AppShell passes false for keyboard
   * toggles (⌘B, ⌘.): keyboard and high-frequency actions are instant (spec §6.1).
   */
  animateLayout?: boolean
}

export function PanelStackContainer({
  sidebarSlot,
  sidebarWidth,
  navigatorSlot,
  navigatorWidth,
  isSidebarAndNavigatorHidden,
  layout,
  leadingInset,
  editorSlot,
  editorWidth = 0,
  isCompact = false,
  isResizing,
  animateLayout = true,
}: PanelStackContainerProps) {
  const panelStack = useAtomValue(panelStackAtom)
  const focusedPanelId = useAtomValue(focusedPanelIdAtom)
  const focusedRoute = useAtomValue(focusedPanelRouteAtom)

  const contentPanels = panelStack

  // Compact mode: drill-in is "detail focused", not just "session selected".
  // For sessions: a session is selected. For settings: a subpage is selected.
  // For sources/skills/automations: a detail entity is selected.
  const focusedNavState = focusedRoute ? parseRouteToNavigationState(focusedRoute) : null
  const isDetailFocused = isDetailNavState(focusedNavState)
  // The web host can supply the first message box before there are any
  // sessions. On phones it belongs in front of the empty history list.
  const showComposer = isCompact && !!peekAppHost()?.workspaceMenu?.Composer &&
    (!focusedNavState || focusedNavState.navigator === 'sessions')
  const hasSelectedContent = isCompact && (isDetailFocused || showComposer)

  const visiblePanels = isCompact
    ? contentPanels.filter(e => e.id === focusedPanelId).slice(0, 1)
    : contentPanels

  const scrollRef = useRef<HTMLDivElement>(null)
  const sidebarElRef = useRef<HTMLDivElement>(null)
  const navigatorElRef = useRef<HTMLDivElement>(null)
  const panelEls = useRef(new Map<string, PanelSlotElements>())
  const prevCountRef = useRef(contentPanels.length)

  const hasSidebar = sidebarWidth > 0
  const hasNavigator = navigatorWidth > 0
  const isMultiPanel = visiblePanels.length > 1
  const isLeftEdge = !hasSidebar && !hasNavigator
  const sidebarOnRight = layout.sidebarPosition === 'right'
  // Width the sidebar paints at: while it is hidden (and exiting) that is its last shown width
  const lastSidebarWidthRef = useRef(sidebarWidth)
  if (hasSidebar) lastSidebarWidthRef.current = sidebarWidth
  const paintedSidebarWidth = hasSidebar ? sidebarWidth : lastSidebarWidthRef.current
  // The sidebar slides in from (and out to) its own window edge
  const sidebarSlideOffset = (sidebarOnRight ? 1 : -1) * (paintedSidebarWidth + PANEL_GAP)
  const editorOnLeft = layout.sequence.includes('editor') && layout.editorPosition === 'left'

  // Toasts sit inside the content card's first pane, bottom-left — never over the sidebar (spec D10).
  // With the sidebar on the right the content starts at the window's left edge (after a left editor).
  const toastLeft = sidebarOnRight
    ? (editorOnLeft ? editorWidth + PANEL_GAP : 0)
    : (hasSidebar ? sidebarWidth + PANEL_GAP : PANEL_EDGE_INSET) + (!hasNavigator && editorOnLeft ? editorWidth + PANEL_GAP : 0)
  useToastAnchor(
    isCompact ? null : toastLeft,
    hasNavigator && !sidebarOnRight ? navigatorWidth : null,
  )

  // Auto-scroll to newly pushed content panel (desktop multi-panel only).
  // Compact mode is single-panel so there's nothing to scroll into view.
  useEffect(() => {
    if (contentPanels.length > prevCountRef.current && scrollRef.current && !isCompact) {
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({
          left: scrollRef.current.scrollWidth,
          behavior: slideThere(),
        })
      })
    }
    prevCountRef.current = contentPanels.length
  }, [contentPanels.length, isCompact])

  // When the columns overflow the window, the stack scrolls from the sidebar's edge: from the left
  // as before, or — sidebar on the right — anchored at the right end, so the sidebar stays in view
  // as columns open, close or resize. Moving the sidebar back to the left returns to the start.
  const lastScrollWidthRef = useRef(0)
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || isCompact) return
    const scrollWidth = scroller.scrollWidth
    if (scrollWidth === lastScrollWidthRef.current) return
    lastScrollWidthRef.current = scrollWidth
    if (sidebarOnRight) scroller.scrollLeft = scrollWidth
  })
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || isCompact) return
    scroller.scrollLeft = sidebarOnRight ? scroller.scrollWidth : 0
  }, [sidebarOnRight, isCompact])
  // The stack never scrolls vertically (overflowY hidden), but a focus or scrollIntoView inside a
  // panel still moves it when something there runs past the window for a moment (a project's
  // thread pane opening its chat did): nothing scrolled it back, and every panel stayed shifted up
  // over an empty band. It goes straight back to the top.
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || isCompact) return
    const keepTop = () => { if (scroller.scrollTop !== 0) scroller.scrollTop = 0 }
    keepTop()
    scroller.addEventListener('scroll', keepTop, { passive: true })
    return () => scroller.removeEventListener('scroll', keepTop)
  }, [isCompact])
  // When the columns overflow the window (a small window, several chat panels and the editor), the
  // sidebar stays pinned on its edge like the editor and the chat panels scroll between them.
  // Before, the sidebar scrolled with the panels and a new panel could push it out of the window
  // (QA 2026-11-10 item 15). It only gets an opaque background while something can pass beneath.
  const rowRef = useRef<HTMLDivElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  useEffect(() => {
    const scroller = scrollRef.current
    const row = rowRef.current
    if (!scroller || !row || isCompact || typeof ResizeObserver === 'undefined') return
    const check = () => {
      setOverflowing(scroller.scrollWidth > scroller.clientWidth + 1)
      // With the sidebar on the right the stack stays anchored at the right end as columns resize
      // without this component rendering (the editor pane opening or being dragged wider).
      const scrollWidth = scroller.scrollWidth
      if (sidebarOnRight && scrollWidth !== lastScrollWidthRef.current) {
        lastScrollWidthRef.current = scrollWidth
        scroller.scrollLeft = scrollWidth
      }
    }
    const resizes = new ResizeObserver(check)
    const observeColumns = () => { for (const column of columnsOf(row)) resizes.observe(column) }
    resizes.observe(scroller)
    observeColumns()
    const columns = new MutationObserver(() => { observeColumns(); check() })
    columns.observe(row, { childList: true })
    check()
    return () => { resizes.disconnect(); columns.disconnect() }
  }, [sidebarOnRight, isCompact])

  // After Move Panel Left/Right, bring the moved panel into view between the pinned columns, so the
  // move is seen even when the panels overflow the window.
  const panelOrderKey = contentPanels.map(e => e.id).join('|')
  const prevPanelOrderRef = useRef(panelOrderKey)
  useEffect(() => {
    const prev = prevPanelOrderRef.current
    prevPanelOrderRef.current = panelOrderKey
    const sameMembers = prev !== panelOrderKey && [...prev.split('|')].sort().join('|') === [...panelOrderKey.split('|')].sort().join('|')
    if (!sameMembers || isCompact || !focusedPanelId) return
    const frame = requestAnimationFrame(() => {
      const scroller = scrollRef.current
      const el = panelEls.current.get(focusedPanelId)?.panel
      if (scroller && el) scrollPanelIntoView(scroller, el)
    })
    return () => cancelAnimationFrame(frame)
  }, [panelOrderKey, focusedPanelId, isCompact])

  // --- Sidebar exit: the sidebar leaves the flow at once but stays painted, sliding out under the
  // cards that FLIP over it (mockup `toggleSidebar`). It's an absolute overlay while it exits.
  const [sidebarExiting, setSidebarExiting] = useState(false)
  const pendingExitRef = useRef(false)
  const showSidebarOverlay = sidebarExiting && !hasSidebar

  // While cards are translated past the stack's right edge the scroller must not grow a scrollbar:
  // hold overflow-x hidden (scroll position is kept) until the last running animation settles.
  const overflowHoldRef = useRef<{ count: number; saved: string }>({ count: 0, saved: '' })
  const holdOverflow = useCallback((animations: Animation[]) => {
    const scroller = scrollRef.current
    if (!scroller || animations.length === 0) return
    const hold = overflowHoldRef.current
    if (hold.count === 0) {
      hold.saved = scroller.style.overflowX
      scroller.style.overflowX = 'hidden'
    }
    hold.count += 1
    const release = () => {
      hold.count -= 1
      if (hold.count === 0 && scrollRef.current) scrollRef.current.style.overflowX = hold.saved
    }
    Promise.allSettled(animations.map((a) => a.finished)).then(release)
  }, [])

  const getFlipTargets = useCallback((): FlipTarget[] => {
    const targets: FlipTarget[] = []
    if (navigatorElRef.current) targets.push({ el: navigatorElRef.current })
    const editor = scrollRef.current?.querySelector<HTMLElement>('[data-panel-role="editor"]')
    if (editor) targets.push({ el: editor })
    for (const { panel, material } of panelEls.current.values()) {
      if (panel) targets.push({ el: panel })
      if (material) targets.push({ el: material, mode: 'scale' })
    }
    return targets
  }, [])

  const handleFlipPlayed = useCallback((animations: Animation[], change: { from: unknown; to: unknown }) => {
    holdOverflow(animations)
    const [hadSidebar] = String(change.from).split(':')
    const [nowSidebar] = String(change.to).split(':')
    const sidebarEl = sidebarElRef.current
    if (!sidebarEl || hadSidebar === nowSidebar) return
    cancelFlip([sidebarEl])
    if (nowSidebar === '1') {
      // Opening: the sidebar slides in from its edge while the cards glide away from it.
      const slide = playSlideX(sidebarEl, sidebarSlideOffset, 0, SPRING.panel)
      if (slide) holdOverflow([slide])
    } else if (animations.length > 0) {
      pendingExitRef.current = true
      setSidebarExiting(true)
    }
  }, [holdOverflow, sidebarSlideOffset])

  // Slide the exiting overlay out, then drop it.
  useLayoutEffect(() => {
    if (!showSidebarOverlay || !pendingExitRef.current) return
    pendingExitRef.current = false
    const el = sidebarElRef.current
    const slide = el ? playSlideX(el, 0, sidebarSlideOffset, SPRING.panel) : null
    if (!slide) {
      setSidebarExiting(false)
      return
    }
    holdOverflow([slide])
    // The exit slide holds its end state; hide the overlay in the same frame the hold is released.
    slide.finished.then(
      () => {
        flushSync(() => setSidebarExiting(false))
        slide.cancel()
      },
      () => setSidebarExiting(false),
    )
  }, [showSidebarOverlay, sidebarSlideOffset, holdOverflow])

  // Shown again mid-exit (e.g. ⌘B twice): drop the exit slide so the sidebar shows in place.
  useLayoutEffect(() => {
    if (hasSidebar && sidebarExiting) {
      cancelSlideOut([sidebarElRef.current])
      setSidebarExiting(false)
    }
  }, [hasSidebar, sidebarExiting])

  const registerPanel = useCallback((id: string, els: PanelSlotElements | null) => {
    if (els) panelEls.current.set(id, els)
    else panelEls.current.delete(id)
  }, [])

  // A window that gets narrow or wide (a phone that is turned, a window put on half of the screen) changes the layout at once
  const wasCompactRef = useRef(isCompact)
  useEffect(() => { wasCompactRef.current = isCompact }, [isCompact])

  const flipEnabled = animateLayout && !isResizing && !isCompact && !wasCompactRef.current
  const layoutKey = `${hasSidebar ? 1 : 0}:${hasNavigator ? 1 : 0}:${sidebarWidth}`
  const { order } = layout
  // A collapsed column cancels the flex gap on its inner side (towards the content)
  const collapseMargin = sidebarOnRight ? 'marginLeft' : 'marginRight'
  const lastIndex = visiblePanels.length - 1

  // One tree for both layouts: the content panel stands at the same place in it, so that whoever turns a phone or narrows the
  // window keeps the page as it is, with an open dialog and what was typed in it. Two trees began the page anew.
  // Compact: one panel with an iOS-style slide between navigator and detail. Both stay in the DOM; CompactPanelTransition
  // transforms whichever should be off-screen, and nobody can swipe it into view. There is no sidebar then.
  return (
    <div
      ref={scrollRef}
      data-mobile-menu-root="true"
      className={cn('flex-1 min-w-0 relative panel-scroll @container/shell', isCompact ? 'overflow-x-clip' : 'flex z-panel')}
      style={isCompact ? {
        // Only above: the shell ends where the bar of a phone begins, and a panel that went on 6px further had its last row behind it
        paddingTop: PANEL_STACK_VERTICAL_OVERFLOW,
        marginTop: -PANEL_STACK_VERTICAL_OVERFLOW,
        '--compact-panel-stack-top': `${PANEL_STACK_VERTICAL_OVERFLOW + COMPACT_PANEL_TOP_GAP}px`,
      } as React.CSSProperties : {
        overflowX: 'auto',
        overflowY: 'hidden',
        // No vertical overflow: the flush panels cast no shadow above or below, and any slack
        // here could be scrolled into (focusing the composer did), shifting the panel headers
        // off the title-bar row the window controls sit in.
        paddingRight: PANEL_SCROLL_END_PADDING,
        marginRight: -PANEL_SCROLL_END_PADDING,
      }}
    >
      <FlipOnChange value={layoutKey} enabled={flipEnabled} getTargets={getFlipTargets} axis="x" onPlay={handleFlipPlayed}>
        <div
          ref={rowRef}
          className={isCompact ? 'contents' : 'flex h-full relative'}
          data-sidebar-position={isCompact ? undefined : layout.sidebarPosition}
          data-editor-position={isCompact ? undefined : layout.editorPosition}
          style={isCompact ? undefined : {
            gap: PANEL_GAP,
            flexGrow: 1,
            minWidth: 0,
            // The sidebar sits flush on its window edge; without it the list / content insets a little
            paddingLeft: !sidebarOnRight && !hasSidebar ? PANEL_EDGE_INSET : 0,
            paddingRight: sidebarOnRight && !hasSidebar ? PANEL_EDGE_INSET : 0,
          }}
        >
          {/* === SIDEBAR SLOT === (flush on the navigator canvas — no card) */}
          {!isCompact && <div
            ref={sidebarElRef}
            data-panel-role="sidebar"
            // On the right, the sidebar's first row clears the window actions (TitleBarNav)
            data-panel-edge-right={layout.rightmost === 'sidebar' ? '' : undefined}
            className={cn('h-full shrink-0', hasSidebar && 'z-[4]', hasSidebar && overflowing && 'bg-[var(--surface-navigator)]')}
            style={
              hasSidebar
                ? {
                    width: sidebarWidth,
                    position: 'sticky',
                    [sidebarOnRight ? 'right' : 'left']: 0,
                    order: order.sidebar,
                  }
                : showSidebarOverlay
                  ? { position: 'absolute', [sidebarOnRight ? 'right' : 'left']: 0, top: 0, bottom: 0, width: paintedSidebarWidth, pointerEvents: 'none' }
                  : { width: 0, [collapseMargin]: -PANEL_GAP, overflowX: 'clip', opacity: 0, order: order.sidebar }
            }
          >
            <div className="h-full" style={{ width: showSidebarOverlay ? paintedSidebarWidth : sidebarWidth }}>
              <PanelRightEdgeProvider value={layout.rightmost === 'sidebar'}>
                {sidebarSlot}
              </PanelRightEdgeProvider>
            </div>
            {/* Covers the gap beside it too, so nothing shows through as the panels pass beneath */}
            {hasSidebar && overflowing && (
              <div
                aria-hidden
                className="absolute top-0 bottom-0 bg-[var(--surface-navigator)] pointer-events-none"
                style={{ width: PANEL_GAP, [sidebarOnRight ? 'right' : 'left']: '100%' }}
              />
            )}
          </div>}

          {/* === NAVIGATOR SLOT === (compact: full width, slides left to -30% when the detail is in front;
              wide: the sidebar-side half of the shared paper card) */}
          {isCompact ? hasNavigator && !showComposer && (
            <CompactPanelTransition role="navigator" isDetailActive={hasSelectedContent}>
              <div
                data-panel-role="navigator"
                className="shell-card h-full w-full overflow-hidden relative bg-paper shadow-elev-0"
                // Compact mode runs flush to the viewport floor — no rounded bottom.
                style={{ borderRadius: `${RADIUS_INNER}px ${RADIUS_INNER}px 0 0` }}
              >
                {navigatorSlot}
              </div>
            </CompactPanelTransition>
          ) : <div
            ref={navigatorElRef}
            data-panel-role="navigator"
            data-panel-edge-right={layout.rightmost === 'navigator' ? '' : undefined}
            className={cn(
              'shell-card h-full overflow-hidden relative shrink-0 z-[2] bg-paper',
              hasNavigator && 'shadow-elev-0',
            )}
            style={{
              order: order.navigator,
              width: hasNavigator ? navigatorWidth : 0,
              [collapseMargin]: hasNavigator ? 0 : -PANEL_GAP,
              opacity: hasNavigator ? 1 : 0,
              // Flush to the window edges like the content panels (desktop)
              borderRadius: 0,
            }}
            // Folded away it keeps its content (it slides), which nobody sees: neither the Tab key nor a screen reader goes in
            {...{ inert: hasNavigator ? undefined : '' }}
          >
            <div className="h-full" style={{ width: navigatorWidth }}>
              <PanelRightEdgeProvider value={layout.rightmost === 'navigator'}>
                {navigatorSlot}
              </PanelRightEdgeProvider>
            </div>
          </div>}

          {/* === CODE EDITOR === (placed before or after the content panels by its flex order) */}
          {!isCompact && editorSlot}

          {/* === CONTENT PANELS WITH SASHES === (flex order 0: they keep their stack order; compact: full width, slides in from the right) */}
          {visiblePanels.length === 0 ? !isCompact && (
            <div className="flex-1 flex items-center justify-center" />
          ) : (
            visiblePanels.map((entry, index) => (
              <CompactPanelTransition key={entry.id} role="detail" isDetailActive={hasSelectedContent} isCompact={isCompact}>
              <PanelSlot
                entry={entry}
                index={index}
                count={visiblePanels.length}
                isOnly={visiblePanels.length === 1}
                isFocusedPanel={isMultiPanel ? entry.id === focusedPanelId : true}
                // Only the leftmost header insets past the title-bar controls at the window's left
                isSidebarAndNavigatorHidden={isCompact && isSidebarAndNavigatorHidden}
                isAtLeftEdge={isCompact ? isLeftEdge : index === 0 && layout.leftmost === 'panels' && leadingInset}
                isAtRightEdge={isCompact || index === lastIndex && layout.rightmost === 'panels'}
                joinedToNavigator={
                  isCompact ? null
                    : layout.navigatorJoin === 'first' && index === 0 ? 'left'
                    : layout.navigatorJoin === 'last' && index === lastIndex ? 'right'
                      : null
                }
                proportion={entry.proportion}
                isCompact={isCompact}
                onElements={registerPanel}
                sash={index > 0 ? (
                  <PanelResizeSash
                    leftIndex={index - 1}
                    rightIndex={index}
                  />
                ) : undefined}
              />
              </CompactPanelTransition>
            ))
          )}
        </div>
      </FlipOnChange>
    </div>
  )
}

/** The columns of the row; a content panel and its sash stand in a frame that has no box of its own in the wide layout. */
function columnsOf(row: Element): Element[] {
  return Array.from(row.children).flatMap((child) => child.hasAttribute('data-panel-frame') ? Array.from(child.children) : [child])
}

/**
 * Scroll `panel` horizontally into the part of `scroller` that the pinned (sticky) columns, the
 * sidebar and the editor, leave visible. Exported for tests.
 */
export function scrollPanelIntoView(scroller: HTMLElement, panel: HTMLElement): void {
  const view = scroller.getBoundingClientRect()
  let left = view.left
  let right = view.right - PANEL_SCROLL_END_PADDING
  const frame = panel.parentElement
  const row = frame?.hasAttribute('data-panel-frame') ? frame.parentElement : frame
  for (const column of row ? columnsOf(row) : []) {
    if (column === panel || !(column instanceof HTMLElement)) continue
    if (getComputedStyle(column).position !== 'sticky') continue
    const rect = column.getBoundingClientRect()
    if (rect.width === 0) continue
    if (rect.left + rect.width / 2 < view.left + view.width / 2) left = Math.max(left, rect.right + PANEL_GAP)
    else right = Math.min(right, rect.left - PANEL_GAP)
  }
  const rect = panel.getBoundingClientRect()
  if (rect.left < left) scroller.scrollLeft -= left - rect.left
  else if (rect.right > right) scroller.scrollLeft += Math.min(rect.right - right, rect.left - left)
}
