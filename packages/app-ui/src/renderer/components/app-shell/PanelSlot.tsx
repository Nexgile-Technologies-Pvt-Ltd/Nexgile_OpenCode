/**
 * PanelSlot
 *
 * Renders a single content panel within the PanelStackContainer.
 *
 * When a panel is the only one (isOnly), it flex-grows to fill available space.
 * When multiple panels exist, each uses flex-grow with its proportion as the weight,
 * combined with min-width to prevent shrinking below PANEL_MIN_WIDTH.
 *
 * Each PanelSlot overrides AppShellContext to inject a per-panel close button
 * into PanelHeader's rightSidebarButton slot. All panels are equal — closing
 * any panel removes it from the stack. A reactive effect handles window close
 * when the stack becomes empty. In a split view a panel menu beside the close button moves the
 * panel left or right in the stack (also the panel.moveLeft / panel.moveRight actions).
 *
 * Material (design spec §7.1): the paper card is its own absolutely-positioned layer under the
 * content, so a FLIP can scale the card while the content only translates (PanelStackContainer).
 * The panel beside the list joins it into one card (`joinedToNavigator`: square inner corners, the
 * list's hairline is the divider) — the first panel with the list on the left, the last with it on
 * the right.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetAtom } from 'jotai'
import { cn } from '@/lib/utils'
import { X, ChevronLeft, Columns2, ArrowLeft, ArrowRight } from 'lucide-react'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import { closePanelAtom, focusedPanelIdAtom, movePanelAtom, type PanelStackEntry } from '@/atoms/panel-stack'
import { useAppShellContext, AppShellProvider } from '@/context/AppShellContext'
import { PanelRightEdgeProvider } from '@/context/PanelEdgeContext'
import { PanelHeaderCenterButton } from '@/components/ui/PanelHeaderCenterButton'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuShortcut,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { useActionLabel } from '@/actions'
import { MainContentPanel } from './MainContentPanel'
import { PANEL_GAP, PANEL_MIN_WIDTH, RADIUS_EDGE, RADIUS_INNER } from './panel-constants'

/** The elements PanelStackContainer animates when the layout around this panel changes. */
export interface PanelSlotElements {
  /** Outer slot (translates) */
  panel: HTMLDivElement | null
  /** Card material layer (scales) */
  material: HTMLDivElement | null
}

interface PanelSlotProps {
  entry: PanelStackEntry
  isOnly: boolean
  /** Whether this panel is the focused panel in a multi-panel layout */
  isFocusedPanel: boolean
  isSidebarAndNavigatorHidden: boolean
  /** Whether this panel's left corners touch the window edge (no sidebar/navigator before it) */
  isAtLeftEdge: boolean
  /** Whether this panel's right corners touch the window edge (nothing after it) */
  isAtRightEdge: boolean
  /** The list sits directly on this side: the two read as one paper card */
  joinedToNavigator?: 'left' | 'right' | null
  /** Position in the stack and the stack's size (panel menu: what it can move to) */
  index?: number
  count?: number
  /** Flex-grow weight for proportional sizing */
  proportion: number
  /** Optional sash element rendered before this panel */
  sash?: React.ReactNode
  /** Compact (mobile) mode — shows back button in panel header */
  isCompact?: boolean
  /** Reports this panel's animatable elements (desktop FLIP); null on unmount */
  onElements?: (id: string, elements: PanelSlotElements | null) => void
}

export function PanelSlot({
  entry,
  isOnly,
  isFocusedPanel,
  isSidebarAndNavigatorHidden,
  isAtLeftEdge,
  isAtRightEdge,
  joinedToNavigator = null,
  index = 0,
  count = 1,
  proportion,
  sash,
  isCompact,
  onElements,
}: PanelSlotProps) {
  const { t } = useTranslation()
  const closePanel = useSetAtom(closePanelAtom)
  const setFocusedPanel = useSetAtom(focusedPanelIdAtom)
  const parentContext = useAppShellContext()
  const navState = parseRouteToNavigationState(entry.route)
  const panelRef = useRef<HTMLDivElement>(null)
  const materialRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!onElements) return
    onElements(entry.id, { panel: panelRef.current, material: materialRef.current })
    return () => onElements(entry.id, null)
  }, [onElements, entry.id])

  const handleClose = useCallback(() => {
    closePanel(entry.id)
  }, [closePanel, entry.id])

  const movePanel = useSetAtom(movePanelAtom)
  const moveLeftHotkey = useActionLabel('panel.moveLeft').hotkey
  const moveRightHotkey = useActionLabel('panel.moveRight').hotkey

  // Build close button for PanelHeader (via context override); in a split view the panel menu
  // (move left / right, close) sits before it.
  const closeButton = useMemo(() => {
    const close = (
      <PanelHeaderCenterButton
        icon={<X className="h-4 w-4" />}
        onClick={handleClose}
        tooltip={t("common.close")}
      />
    )
    if (isCompact || count < 2) return close
    return (
      <span className="flex items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <PanelHeaderCenterButton
              icon={<Columns2 className="h-4 w-4" />}
              aria-label={t("panel.menu")}
              data-panel-menu=""
            />
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="end" sideOffset={8} minWidth="min-w-48">
            <StyledDropdownMenuItem
              disabled={index <= 0}
              onClick={() => movePanel({ id: entry.id, direction: -1 })}
              data-panel-move="left"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {t("panel.moveLeft")}
              {moveLeftHotkey && <DropdownMenuShortcut className="pl-6">{moveLeftHotkey}</DropdownMenuShortcut>}
            </StyledDropdownMenuItem>
            <StyledDropdownMenuItem
              disabled={index >= count - 1}
              onClick={() => movePanel({ id: entry.id, direction: 1 })}
              data-panel-move="right"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              {t("panel.moveRight")}
              {moveRightHotkey && <DropdownMenuShortcut className="pl-6">{moveRightHotkey}</DropdownMenuShortcut>}
            </StyledDropdownMenuItem>
            <StyledDropdownMenuSeparator />
            <StyledDropdownMenuItem onClick={handleClose}>
              <X className="h-3.5 w-3.5" />
              {t("panel.close")}
            </StyledDropdownMenuItem>
          </StyledDropdownMenuContent>
        </DropdownMenu>
        {close}
      </span>
    )
  }, [handleClose, t, isCompact, count, index, movePanel, entry.id, moveLeftHotkey, moveRightHotkey])

  // Build back button for compact mode — closes the panel to reveal the session list.
  // Same PanelHeaderCenterButton style as X and share, just on the left side.
  const backButton = useMemo(() => {
    if (!isCompact) return undefined
    return (
      <PanelHeaderCenterButton
        icon={<ChevronLeft className="h-4 w-4" />}
        onClick={handleClose}
        tooltip={t("common.backToList")}
        // Compact: the chevron's ink (not its box) sits on the 16px gutter (index.css .panel-header-back)
        className="panel-header-back"
      />
    )
  }, [isCompact, handleClose, t])

  // Override AppShellContext so ChatPage/PanelHeader gets our per-panel close button,
  // back button (compact mode), isFocusedPanel for input field appearance, and the panel's id
  // A lone desktop panel gets no close button: closing the last panel closes the window, and the
  // window's own close button sits in the same title row.
  const contextOverride = useMemo(() => ({
    ...parentContext,
    rightSidebarButton: isOnly && !isCompact ? undefined : closeButton,
    leadingAction: backButton,
    isFocusedPanel,
    panelId: entry.id,
  }), [parentContext, closeButton, backButton, isFocusedPanel, entry.id, isOnly, isCompact])

  const handlePointerDown = useCallback(() => {
    if (!isFocusedPanel) {
      setFocusedPanel(entry.id)
    }
  }, [isFocusedPanel, setFocusedPanel, entry.id])

  // Corner radii: edge corners (touching window boundary) vs interior corners; the corners that
  // meet the list are square. Compact mode panels run flush to the viewport floor — no rounded bottom.
  // Desktop panels run flush to the window edges (the title row is their header): square corners.
  const isJoinedToNavigator = joinedToNavigator !== null
  const radii: React.CSSProperties = !isCompact ? { borderRadius: 0 } : {
    borderTopLeftRadius: isJoinedToNavigator ? 0 : RADIUS_INNER,
    borderBottomLeftRadius: isCompact || isJoinedToNavigator ? 0 : (isAtLeftEdge ? RADIUS_EDGE : RADIUS_INNER),
    borderTopRightRadius: RADIUS_INNER,
    borderBottomRightRadius: isCompact ? 0 : (isAtRightEdge ? RADIUS_EDGE : RADIUS_INNER),
  }
  // In a split view the focused panel is lifted; the others stay flat.
  const isLifted = !isOnly && isFocusedPanel

  return (
    <>
      {sash}
      <div
        ref={panelRef}
        onPointerDown={handlePointerDown}
        data-panel-role="content"
        data-panel-id={entry.id}
        data-panel-route={entry.route}
        data-panel-edge-right={isAtRightEdge && !isCompact ? "" : undefined}
        data-compact={isCompact || undefined}
        className={cn('h-full relative isolate @container/panel', isLifted ? 'z-[1]' : 'z-0')}
        style={{
          // In multi-panel, unfocused panels override --background so all
          // bg-background children render at the elevated (dimmed) background.
          ...(!isFocusedPanel && !isOnly
            ? {
                '--background': 'var(--background-elevated)',
                '--shadow-minimal': 'var(--shadow-minimal-flat)',
                '--user-message-bubble': 'var(--user-message-bubble-dimmed)',
              } as React.CSSProperties
            : {}
          ),
          // Joined to the list: pull over the flex gap so the two cards meet.
          ...(joinedToNavigator === 'left' ? { marginLeft: -PANEL_GAP } : {}),
          ...(joinedToNavigator === 'right' ? { marginRight: -PANEL_GAP } : {}),
          ...(isOnly
            ? { flexGrow: 1, minWidth: 0 }
            : { flexGrow: proportion, flexShrink: 1, flexBasis: 0, minWidth: PANEL_MIN_WIDTH }
          ),
        }}
      >
        {/* Card material — scales during layout FLIPs; content never does */}
        <div
          ref={materialRef}
          aria-hidden="true"
          className={cn(
            'shell-card absolute inset-0 -z-10 pointer-events-none bg-paper',
            isLifted ? 'shadow-elev-2' : 'shadow-elev-0',
          )}
          style={radii}
        />
        <div className="h-full flex flex-col overflow-hidden" style={radii}>
          <AppShellProvider value={contextOverride}>
            {/* Rightmost panel: its title row keeps the window's top-right corner free (PanelHeaderRow) */}
            <PanelRightEdgeProvider value={isAtRightEdge && !isCompact}>
              <MainContentPanel
                navStateOverride={navState}
                // Leftmost panel (no sidebar or list before it): its header insets past the title-bar controls.
                // A compact panel sits under the TopBar, which clears them itself: its header takes no inset
                // (on a phone the inset pushed the end of a header row, such as an artifact's ⋯ menu, off screen)
                isSidebarAndNavigatorHidden={!isCompact && (isSidebarAndNavigatorHidden || isAtLeftEdge)}
              />
            </PanelRightEdgeProvider>
          </AppShellProvider>
        </div>
      </div>
    </>
  )
}
