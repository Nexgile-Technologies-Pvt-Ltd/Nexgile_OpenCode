/**
 * Title bar chrome for the desktop layout.
 *
 * Desktop has no TopBar band: the sidebar's first row and the panel headers run to the window
 * top and act as the title bar. These pieces float in that 48px row:
 * - TitleBarNav — app menu, sidebar toggle, back / forward (the sidebar's first row; with the
 *   sidebar hidden only the toggle floats, and the header beside it insets past it).
 * - TitleBarActions — code editor and browser toggles, top-right, just left of the Windows caption buttons.
 *
 * The sidebar can sit on either window edge (shell-layout.ts). Whatever column is leftmost clears
 * the macOS traffic lights; whatever column is rightmost clears TitleBarActions and the caption
 * buttons — with the sidebar on the right that is the sidebar's own first row.
 *
 * The compact (mobile) layout keeps TopBar.
 */

import * as React from "react"
import { useTranslation } from "react-i18next"
import { ChevronLeft, ChevronRight, Copy, Minus, Square, X, Code2, GitBranch, Globe, SquareTerminal, TextAlignStart } from "lucide-react"
import { Tooltip, TooltipTrigger, TooltipContent } from "@nexgile/ui"
import { isMac, isWindows } from "@/lib/platform"
import { peekAppHost } from "@/host"
import { useActionLabel } from "@/actions"
import { TopBarButton } from "../ui/TopBarButton"
import { PanelLeftRounded } from "../icons/PanelLeftRounded"
import { CraftAgentsSymbol } from "../icons/CraftAgentsSymbol"
import { AppMenu, type AppMenuProps } from "../AppMenu"
import { TITLE_BAR_HEIGHT, TITLE_BAR_OVERLAY_WIDTH } from "../../../shared/window-chrome"
import type { ShellSide } from "./shell-layout"

/**
 * The space the window's own controls take at the title row's ends: the macOS traffic lights (left)
 * and the Windows caption buttons (right). Only a host with window controls has them (FND-03's
 * `windowControls`): a browser tab has none on any OS (WEB-12), the desktop window always has them.
 */
export function windowControlInsets(mac: boolean, windows: boolean, windowControls: boolean): { stoplight: number; caption: number } {
  return { stoplight: mac && windowControls ? 86 : 0, caption: windows && windowControls ? TITLE_BAR_OVERLAY_WIDTH : 0 }
}
// Read when the shell loads, after the host is installed (mountApp); with no host (tests, the playground) as on desktop
const INSETS = windowControlInsets(isMac, isWindows, peekAppHost()?.capabilities.windowControls ?? true)
/** Space the macOS traffic lights take at the row's left edge (Electron window only) */
export const TITLE_BAR_STOPLIGHT_INSET = INSETS.stoplight
/** Space Windows reserves for its caption buttons at the row's right edge (Electron window only) */
export const TITLE_BAR_CAPTION_INSET = INSETS.caption
/** Floating title-bar controls sit over the panels' header row: above --z-panel (50), below popovers/modals */
const TITLE_BAR_CONTROLS_Z = 'calc(var(--z-panel) + 1)'
/**
 * The top of the app's box: the window's top, or below a host's own band above the app (the web workspace page's
 * View only banner and time zone notice), which the host sets as --host-top-inset on that box. TopBar's top.
 */
export const HOST_TOP = 'var(--host-top-inset, 0px)'
/**
 * The right edge of the app's box: the window's, or left of what a host shows beside the app (the panel of the editor in the web app, SHW-6), whose width
 * the host sets as --host-right-inset on the page.
 */
export const hostRight = (offset: number): string => `calc(${offset}px + var(--host-right-inset, 0px))`
/** The height of a screen that fills the app's box: the window's, less the host's band above it. */
export const HOST_HEIGHT = `calc(100dvh - ${HOST_TOP})`
/**
 * The header row's top: under the connection banner while it shows (TransportConnectionBanner sets
 * --shell-banner-height), which pushes the panels down. Without it the controls floated over the banner's
 * Retry and Sign in (HND-05). Both start at the top of the app's box (HOST_TOP).
 */
const TITLE_BAR_TOP = `calc(${HOST_TOP} + var(--shell-banner-height, 0px))`
/** The row is as high as the panel headers, which grow with the letters that somebody set in the browser */
const ROW_HEIGHT = `${TITLE_BAR_HEIGHT / 16}rem`
/** First glyph of the row lands on the 16px gutter (28px buttons pad 6px) */
const ROW_EDGE_PADDING = 10
/** Title-bar icon buttons (TopBarButton) are 28px square */
const BUTTON_SIZE = 28
/** Width of TitleBarNav's four buttons with their 2px gaps */
const NAV_BUTTONS_WIDTH = 4 * BUTTON_SIZE + 3 * 2
/** Buttons in TitleBarActions (terminal, code editor, Source Control, browser): keep in step with it */
export const TITLE_BAR_ACTION_COUNT = 4
/** TitleBarActions' width: left padding, its buttons with their 4px gaps, and its right padding */
const ACTIONS_RESERVE = 8 + TITLE_BAR_ACTION_COUNT * BUTTON_SIZE + (TITLE_BAR_ACTION_COUNT - 1) * 4 + (TITLE_BAR_CAPTION_INSET ? 4 : ROW_EDGE_PADDING)
/**
 * Preserve the right sidebar's minimum width so its top row has room for
 * TitleBarActions and the Windows caption buttons.
 */
export const TITLE_BAR_RIGHT_SIDEBAR_MIN_WIDTH =
  ROW_EDGE_PADDING + NAV_BUTTONS_WIDTH + 8 + ACTIONS_RESERVE + TITLE_BAR_CAPTION_INSET
interface TitleBarNavProps {
  collapsed?: boolean
  /** Window edge the sidebar sits on: the row clears the traffic lights (left) or the window actions (right) */
  side?: ShellSide
  appMenu: AppMenuProps
  onToggleSidebar: () => void
  onBack: () => void
  onForward: () => void
  canGoBack: boolean
  canGoForward: boolean
}

/** Sidebar branding and the existing app menu, sidebar toggle, back and forward controls. */
export function TitleBarNav({
  collapsed = false,
  side = "left",
  appMenu,
  onToggleSidebar,
  onBack,
  onForward,
  canGoBack,
  canGoForward,
}: TitleBarNavProps) {
  const { t } = useTranslation()
  const goBackHotkey = useActionLabel('nav.goBackAlt').hotkey
  const goForwardHotkey = useActionLabel('nav.goForwardAlt').hotkey

  // Like the panel headers (index.css [data-panel-header]), the row ends with a 1px hairline: the
  // toggle sits 10px above the row's end counting it (9px + 1px), and the full row's buttons get 1px
  // on top to balance it, so their glyphs stay level with the headers' and the window actions'.
  if (collapsed) {
    return (
      <div
        data-titlebar-nav={side}
        className="titlebar-drag-region flex shrink-0 flex-col items-center justify-end border-b border-subtle"
        style={{ height: side === "right" || isMac ? `calc(2 * ${ROW_HEIGHT})` : ROW_HEIGHT, paddingBottom: 9 }}
      >
        <SidebarToggleButton onToggleSidebar={onToggleSidebar} side={side} />
      </div>
    )
  }

  const brand = (
    <div data-sidebar-brand="" className="flex min-w-0 flex-1 items-center gap-2" title="Nexgile Code">
      <span aria-hidden="true" className="shrink-0"><CraftAgentsSymbol className="h-6 w-5 text-accent-solid" /></span>
      <span className="min-w-0 truncate text-[0.9375rem] font-semibold tracking-tight text-foreground">Nexgile Code</span>
    </div>
  )
  // Keep native caption buttons and floating window actions clear of the shared row.
  const needsCaptionRow = side === "right" || isMac

  return (
    <div className="titlebar-drag-region shrink-0" style={{ paddingTop: needsCaptionRow ? ROW_HEIGHT : 0 }}>
      <div
        data-titlebar-nav={side}
        className="flex items-center gap-1 overflow-hidden border-b border-subtle"
        style={{
          height: ROW_HEIGHT,
          paddingTop: 1,
          paddingInline: ROW_EDGE_PADDING,
        }}
      >
        {brand}
        <div className="flex shrink-0 items-center gap-0.5">
          <AppMenu {...appMenu} triggerIcon={<TextAlignStart className="size-4" strokeWidth={1.75} />} />
          <SidebarToggleButton onToggleSidebar={onToggleSidebar} side={side} />
          <Tooltip>
            <TooltipTrigger asChild>
              <TopBarButton onClick={onBack} disabled={!canGoBack} aria-label={t("common.back")}>
                <ChevronLeft className="size-4" strokeWidth={1.75} />
              </TopBarButton>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("common.back")} {goBackHotkey}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <TopBarButton onClick={onForward} disabled={!canGoForward} aria-label={t("common.forward")}>
                <ChevronRight className="size-4" strokeWidth={1.75} />
              </TopBarButton>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("common.forward")} {goForwardHotkey}</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}

function SidebarToggleButton({ onToggleSidebar, side }: { onToggleSidebar: () => void; side: ShellSide }) {
  const { t } = useTranslation()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TopBarButton onClick={onToggleSidebar} aria-label={t("menu.toggleSidebar")}>
          {/* The glyph's panel stripe points at the edge the sidebar sits on */}
          <PanelLeftRounded className={side === "right" ? "size-4 -scale-x-100" : "size-4"} />
        </TopBarButton>
      </TooltipTrigger>
      <TooltipContent side="bottom">{t("menu.toggleSidebar")}</TooltipContent>
    </Tooltip>
  )
}

/** Width the floating toggle takes, so the first panel header can inset its title past it */
export const TITLE_BAR_FLOATING_TOGGLE_INSET = (TITLE_BAR_STOPLIGHT_INSET || ROW_EDGE_PADDING) + BUTTON_SIZE + 8

/** Leading inset of the leftmost header when only the traffic lights sit there (macOS; 0 elsewhere) */
export const TITLE_BAR_STOPLIGHT_HEADER_INSET = TITLE_BAR_STOPLIGHT_INSET ? TITLE_BAR_STOPLIGHT_INSET - 2 : 0

/**
 * Width the floating toggle adds to the rightmost header's trailing inset when the sidebar is
 * hidden on the right: the gap before the button and the button (the actions or caption buttons follow).
 */
export function titleBarFloatingToggleWidth(hasActions: boolean): number {
  return 8 + BUTTON_SIZE + (hasActions ? 0 : TITLE_BAR_CAPTION_INSET ? 4 : ROW_EDGE_PADDING)
}

interface TitleBarFloatingToggleProps {
  onToggleSidebar: () => void
  /** Edge the hidden sidebar comes back on: the toggle floats in that corner */
  side?: ShellSide
  /** Right side: width of what sits between the toggle and the window's right edge (actions, caption buttons) */
  rightOffset?: number
}

/** With the sidebar hidden, its toggle floats in the header row at the sidebar's edge. */
export function TitleBarFloatingToggle({ onToggleSidebar, side = "left", rightOffset = 0 }: TitleBarFloatingToggleProps) {
  if (side === "right") {
    const hasActions = rightOffset > TITLE_BAR_CAPTION_INSET
    return (
      <div
        data-titlebar-floating-toggle="right"
        className="fixed flex items-center"
        style={{
          top: TITLE_BAR_TOP,
          height: ROW_HEIGHT,
          right: hostRight(hasActions ? rightOffset : TITLE_BAR_CAPTION_INSET),
          paddingLeft: 8,
          paddingRight: hasActions ? 0 : TITLE_BAR_CAPTION_INSET ? 4 : ROW_EDGE_PADDING,
          zIndex: TITLE_BAR_CONTROLS_Z,
        }}
      >
        <SidebarToggleButton onToggleSidebar={onToggleSidebar} side="right" />
      </div>
    )
  }
  return (
    <div
      data-titlebar-floating-toggle="left"
      className="fixed left-0 flex items-center"
      style={{ top: TITLE_BAR_TOP, height: ROW_HEIGHT, paddingLeft: TITLE_BAR_STOPLIGHT_INSET || ROW_EDGE_PADDING, zIndex: TITLE_BAR_CONTROLS_Z }}
    >
      <SidebarToggleButton onToggleSidebar={onToggleSidebar} side="left" />
    </div>
  )
}

/** Windows-only workspace controls. The file preview owns its own Close action. */
export function WindowsCaptionButtons() {
  const { t } = useTranslation()
  const [state, setState] = React.useState({ maximized: false, fullscreen: false })
  // Electron collects draggable regions in layout order. The top layer keeps the
  // buttons' no-drag region after every panel header, including portalled dialogs.
  const showCaption = React.useCallback((element: HTMLDivElement | null) => {
    if (element && !element.matches(':popover-open')) element.showPopover()
  }, [])
  React.useEffect(() => {
    if (!isWindows) return
    let revision = 0
    const refresh = async () => {
      const request = ++revision
      const next = await window.electronAPI.menuGetWindowState()
      if (request === revision) setState(next)
    }
    void refresh()
    window.addEventListener('resize', refresh)
    return () => {
      ++revision
      window.removeEventListener('resize', refresh)
    }
  }, [])

  if (!isWindows || state.fullscreen) return null
  const maximizeLabel = state.maximized ? t('menu.restoreWindow') : t('menu.maximize')
  const buttonClass = 'flex flex-1 items-center justify-center focus-visible:outline-offset-[-2px]'
  const neutralButtonClass = buttonClass + ' hover:bg-fill-hover'
  return (
    <div ref={showCaption} popover="manual" data-window-caption=""
      className="titlebar-no-drag pointer-events-auto fixed inset-auto right-0 top-0 m-0 flex overflow-visible border-0 bg-transparent p-0 text-secondary"
      style={{ width: TITLE_BAR_CAPTION_INSET, height: `calc(${ROW_HEIGHT} - 1px)` }}>
      <button type="button" className={neutralButtonClass} aria-label={t('menu.minimize')} title={t('menu.minimize')} onClick={() => void window.electronAPI.menuMinimize()}>
        <Minus size={12} />
      </button>
      <button type="button" className={neutralButtonClass} aria-label={maximizeLabel} title={maximizeLabel} onClick={() => void window.electronAPI.menuMaximize()}>
        {state.maximized ? <Copy size={11} /> : <Square size={11} />}
      </button>
      <button type="button" className={buttonClass + ' hover:bg-[#e81123] hover:text-white'} aria-label={t('menu.closeWindow')} title={t('menu.closeWindow')} onClick={() => void window.electronAPI.closeWindow()}>
        <X size={14} />
      </button>
    </div>
  )
}

/** A toggle OPS-16 switched off: still focusable, so its tooltip says why (`aria-disabled`, not `disabled`) */
const SWITCHED_OFF_BUTTON = "text-disabled hover:bg-transparent hover:text-disabled cursor-default"

interface TitleBarActionsProps {
  /** The focused session's browser pane is open */
  browserOpen: boolean
  onToggleBrowser: () => void
  /** The server offers the Browser panel (`browser-pane:create`); without it there is no browser toggle (WEB-08) */
  browserAvailable?: boolean
  /** The server offers terminals (`terminal:open`); without them there is no terminal toggle (WEB-08) */
  terminalAvailable?: boolean
  /** OPS-16 turned the terminal off for now (`cloud.terminal`): the toggle only closes an open panel (WEB-08) */
  terminalSwitchedOff?: boolean
  /** OPS-16 turned the workspace's browser off for now (`cloud.browser_tool`): the toggle only closes an open panel (WEB-08) */
  browserSwitchedOff?: boolean
  /** The code editor (workbench) is open */
  editorOpen: boolean
  onToggleEditor: () => void
  /** The focused session's Source Control pane is open */
  sourceControlOpen: boolean
  onToggleSourceControl: () => void
  /** The focused session's terminal panel is open */
  terminalOpen: boolean
  onToggleTerminal: () => void
  /** Reports the cluster's width (plus the caption-button strip) so the last panel header insets past it */
  onInsetChange: (inset: number) => void
  /** The session's toggles show (a session is open); without them only the host's own control shows */
  sessionControls?: boolean
  /** A host's own control at the right end, as in the compact top bar (the web's notification bell, WEB-15) */
  hostEnd?: React.ComponentType
}

/**
 * Top-right of the window: the session terminal, code editor, Source Control and session browser toggles, then the
 * host's own control (the web's bell), left of the caption buttons.
 */
export function TitleBarActions({ browserOpen, onToggleBrowser, browserAvailable = true, terminalAvailable = true, terminalSwitchedOff = false, browserSwitchedOff = false, editorOpen, onToggleEditor, sourceControlOpen, onToggleSourceControl, terminalOpen, onToggleTerminal, onInsetChange, sessionControls = true, hostEnd: HostEnd }: TitleBarActionsProps) {
  const { t } = useTranslation()
  const sourceControlHotkey = useActionLabel('view.toggleSourceControl').hotkey
  const terminalHotkey = useActionLabel('view.toggleTerminal').hotkey
  const ref = React.useRef<HTMLDivElement>(null)
  // A switched-off panel cannot be opened, but an open one can still be closed (it says it is turned off)
  const terminalBlocked = terminalSwitchedOff && !terminalOpen
  const browserBlocked = browserSwitchedOff && !browserOpen

  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const report = () => onInsetChange(Math.ceil(el.getBoundingClientRect().width) + TITLE_BAR_CAPTION_INSET)
    const observer = new ResizeObserver(report)
    observer.observe(el)
    report()
    return () => observer.disconnect()
  }, [onInsetChange])

  return (
    <div
      ref={ref}
      data-titlebar-actions=""
      data-print-hide=""
      className="fixed flex items-center gap-1 pl-2"
      style={{ top: TITLE_BAR_TOP, height: ROW_HEIGHT, right: hostRight(TITLE_BAR_CAPTION_INSET), paddingRight: TITLE_BAR_CAPTION_INSET ? 4 : ROW_EDGE_PADDING, zIndex: TITLE_BAR_CONTROLS_Z }}
    >
      {/* The shell runs in the app's main process (in the web app, in the workspace's runner) */}
      {sessionControls && terminalAvailable && (
        <Tooltip>
          <TooltipTrigger asChild>
            <TopBarButton
              onClick={terminalBlocked ? undefined : onToggleTerminal}
              isActive={terminalOpen}
              aria-pressed={terminalOpen}
              aria-label={t("terminal.togglePane")}
              aria-disabled={terminalBlocked || undefined}
              aria-description={terminalBlocked ? t("web.flags.disabled") : undefined}
              className={terminalBlocked ? SWITCHED_OFF_BUTTON : undefined}
            >
              <SquareTerminal className="size-4" strokeWidth={1.75} />
            </TopBarButton>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {terminalBlocked
              ? t("web.flags.disabled")
              : <>{t("terminal.togglePane")}{terminalHotkey ? <span className="ml-2 text-tertiary">{terminalHotkey}</span> : null}</>}
          </TooltipContent>
        </Tooltip>
      )}
      {sessionControls && (
      <>
      <Tooltip>
        <TooltipTrigger asChild>
          <TopBarButton onClick={onToggleEditor} isActive={editorOpen} aria-pressed={editorOpen} aria-label={t("workbench.toggle")}>
            <Code2 className="size-4" strokeWidth={1.75} />
          </TopBarButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("workbench.toggle")}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <TopBarButton onClick={onToggleSourceControl} isActive={sourceControlOpen} aria-pressed={sourceControlOpen} aria-label={t("sourceControl.title")}>
            <GitBranch className="size-4" strokeWidth={1.75} />
          </TopBarButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("sourceControl.title")} {sourceControlHotkey}</TooltipContent>
      </Tooltip>
      {browserAvailable && (
        <Tooltip>
          <TooltipTrigger asChild>
            <TopBarButton
              onClick={browserBlocked ? undefined : onToggleBrowser}
              isActive={browserOpen}
              aria-pressed={browserOpen}
              aria-label={t("browser.togglePane")}
              aria-disabled={browserBlocked || undefined}
              aria-description={browserBlocked ? t("web.flags.disabled") : undefined}
              className={browserBlocked ? SWITCHED_OFF_BUTTON : undefined}
            >
              <Globe className="size-4" strokeWidth={1.75} />
            </TopBarButton>
          </TooltipTrigger>
          <TooltipContent side="bottom">{browserBlocked ? t("web.flags.disabled") : t("browser.panelName")}</TooltipContent>
        </Tooltip>
      )}
      </>
      )}
      {HostEnd && (
        <div className="flex shrink-0 items-center titlebar-no-drag" data-titlebar-host-end="">
          <HostEnd />
        </div>
      )}
    </div>
  )
}
