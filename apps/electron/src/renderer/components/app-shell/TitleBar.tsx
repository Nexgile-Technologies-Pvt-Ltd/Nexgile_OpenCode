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
import { ChevronLeft, ChevronRight, Code2, GitBranch, Globe, SquareTerminal, TextAlignStart } from "lucide-react"
import { Tooltip, TooltipTrigger, TooltipContent } from "@nexgile/ui"
import { isMac, isWindows } from "@/lib/platform"
import { useActionLabel } from "@/actions"
import { TopBarButton } from "../ui/TopBarButton"
import { PanelLeftRounded } from "../icons/PanelLeftRounded"
import { AppMenu, type AppMenuProps } from "../AppMenu"
import { TITLE_BAR_HEIGHT, TITLE_BAR_OVERLAY_WIDTH } from "../../../shared/window-chrome"
import type { ShellSide } from "./shell-layout"

/** Space the macOS traffic lights take at the row's left edge (Electron window only) */
export const TITLE_BAR_STOPLIGHT_INSET = isMac ? 86 : 0
/** Space Windows reserves for its caption buttons at the row's right edge (Electron window only) */
export const TITLE_BAR_CAPTION_INSET = isWindows ? TITLE_BAR_OVERLAY_WIDTH : 0
/** Floating title-bar controls sit over the panels' header row: above --z-panel (50), below popovers/modals */
const TITLE_BAR_CONTROLS_Z = 'calc(var(--z-panel) + 1)'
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
 * With the sidebar on the right, its first row also holds TitleBarActions and (Windows) the caption
 * buttons: the sidebar is never narrower than that row.
 */
export const TITLE_BAR_RIGHT_SIDEBAR_MIN_WIDTH =
  ROW_EDGE_PADDING + NAV_BUTTONS_WIDTH + 8 + ACTIONS_RESERVE + TITLE_BAR_CAPTION_INSET
/** Trailing padding of the rightmost header, past the inset the shell publishes */
const TRAILING_INSET = `calc(var(--titlebar-right-inset, 0px) + ${ROW_EDGE_PADDING}px)`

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

/** The sidebar's first row: ☰ app menu · sidebar toggle · back · forward. Draggable. */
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

  if (collapsed) {
    return (
      <div
        data-titlebar-nav={side}
        className="titlebar-drag-region flex shrink-0 flex-col items-center justify-end"
        style={{ height: side === "right" || isMac ? TITLE_BAR_HEIGHT * 2 : TITLE_BAR_HEIGHT, paddingBottom: 10 }}
      >
        <SidebarToggleButton onToggleSidebar={onToggleSidebar} side={side} />
      </div>
    )
  }

  return (
    <div
      data-titlebar-nav={side}
      className="titlebar-drag-region flex shrink-0 items-center gap-0.5 overflow-hidden"
      style={{
        height: TITLE_BAR_HEIGHT,
        paddingLeft: side === "left" ? TITLE_BAR_STOPLIGHT_INSET || ROW_EDGE_PADDING : ROW_EDGE_PADDING,
        paddingRight: side === "left" ? ROW_EDGE_PADDING : TRAILING_INSET,
      }}
    >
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
        className="fixed top-0 flex items-center"
        style={{
          height: TITLE_BAR_HEIGHT,
          right: hasActions ? rightOffset : TITLE_BAR_CAPTION_INSET,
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
      className="fixed top-0 left-0 flex items-center"
      style={{ height: TITLE_BAR_HEIGHT, paddingLeft: TITLE_BAR_STOPLIGHT_INSET || ROW_EDGE_PADDING, zIndex: TITLE_BAR_CONTROLS_Z }}
    >
      <SidebarToggleButton onToggleSidebar={onToggleSidebar} side="left" />
    </div>
  )
}

/**
 * Resolve CSS colors (oklch, color-mix, …) to #rrggbb via a 1×1 canvas — Electron parses hex
 * reliably. Later colors are painted over the first (alpha-composited), e.g. a scrim over a surface.
 */
function cssColorToHex(ctx: CanvasRenderingContext2D, ...layers: string[]): string | null {
  ctx.clearRect(0, 0, 1, 1)
  for (const color of layers) {
    ctx.fillStyle = "#000"
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
  }
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
  if (a === 0) return null
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")}`
}

const isTransparent = (color: string) => color === "transparent" || /rgba\([^)]*,\s*0\)$/.test(color)
const isOpaque = (color: string) => color.startsWith("rgb(") || /rgba\([^)]*,\s*1\)$/.test(color)

/** A modal backdrop (dialogs, sheets) that is open or opening */
const OPEN_SCRIM_SELECTOR = '.bg-scrim:not([data-state="closed"])'

/**
 * The background layers drawn under the caption buttons (top-right of the window), bottom first —
 * whatever screen is showing (shell panel, onboarding canvas). Hit-testing: only valid while no
 * modal is open (a modal turns pointer events off on the page behind it).
 */
function captionBackgroundLayers(paper: string): string[] {
  const layers: string[] = []
  for (const el of document.elementsFromPoint(window.innerWidth - 24, 8)) {
    // The panel at the window's right edge paints its surface on a non-hit-testable layer (the
    // sidebar, when it is on the right, sits flush on the canvas: hit-testing finds that)
    if (el.closest('[data-panel-edge-right]:not([data-panel-role="sidebar"])')) {
      layers.push(paper)
      break
    }
    const bg = getComputedStyle(el).backgroundColor
    if (!bg || isTransparent(bg)) continue
    layers.push(bg)
    if (isOpaque(bg)) break
  }
  return layers.reverse()
}

/** A CSS color's alpha (0–255), resolved like cssColorToHex */
function cssColorAlpha(ctx: CanvasRenderingContext2D, color: string): number {
  ctx.clearRect(0, 0, 1, 1)
  ctx.fillStyle = "#000"
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  return ctx.getImageData(0, 0, 1, 1).data[3]
}

/**
 * Full-screen views without a backdrop (tool, document and setup views, the slide presenter) over
 * the caption buttons: their backgrounds, bottom first, or null when none is open. Found by
 * geometry, not hit-testing: such a modal layer turns its own pointer events on only a render
 * after it mounts (the page's are off by then).
 */
function captionCoverLayers(ctx: CanvasRenderingContext2D): string[] | null {
  const x = window.innerWidth - 24
  const y = 8
  let layers: string[] = []
  for (const layer of Array.from(document.querySelectorAll('[role="dialog"][data-state="open"]'))) {
    const r = layer.getBoundingClientRect()
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
    const bg = getComputedStyle(layer).backgroundColor
    if (!bg || isTransparent(bg)) continue
    // Later portals stack above earlier ones; an opaque one hides what is below it
    layers = cssColorAlpha(ctx, bg) === 255 ? [bg] : [...layers, bg]
  }
  return layers.length > 0 ? layers : null
}

/**
 * Windows: keep the native caption buttons (drawn over the hidden title bar) on the colors of
 * whatever is drawn beneath them — the content panel, the onboarding canvas, a modal's dimmed
 * backdrop — as themes and screens change. Themes restyle :root (class, data-* and injected CSS),
 * screens and modals mount in body portals; any change there re-reads the colors, and the main
 * process is only told when they differ. Mounted once at the app root, so every screen syncs.
 * Also publishes the buttons' width as --titlebar-caption-inset on :root, for full-screen views
 * (portalled outside the shell) to keep their top-right controls clear of them.
 */
export function useWindowsTitleBarOverlaySync() {
  React.useEffect(() => {
    if (!isWindows) return
    document.documentElement.style.setProperty("--titlebar-caption-inset", `${TITLE_BAR_CAPTION_INSET}px`)
    const probe = document.createElement("div")
    probe.setAttribute("aria-hidden", "true")
    probe.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;background-color:var(--surface-paper);color:var(--text-secondary);border-top:0 solid var(--scrim)"
    document.body.appendChild(probe)
    const canvas = document.createElement("canvas")
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    let last = ""
    let frame = 0
    // The screen's own background under the buttons, read while no modal is open
    let screenLayers: string[] | null = null
    const sync = () => {
      frame = 0
      if (!ctx) return
      const cs = getComputedStyle(probe)
      const modalOpen = !!document.querySelector(OPEN_SCRIM_SELECTOR)
      // Modal layers (dialogs, modal menus) turn pointer events off on the page: hit-testing would miss it
      const pageHitTestable = getComputedStyle(document.body).pointerEvents !== "none"
      // A full-screen view covering the page: its own colors (over the page's, if see-through).
      // The page under it isn't re-read meanwhile — hit-testing would find the view.
      const cover = modalOpen ? null : captionCoverLayers(ctx)
      if (!cover && ((!modalOpen && pageHitTestable) || !screenLayers)) {
        const layers = captionBackgroundLayers(cs.backgroundColor)
        screenLayers = layers.length > 0 ? layers : [cs.backgroundColor]
      }
      const page = screenLayers ?? [cs.backgroundColor]
      const screen = !cover ? page : cssColorAlpha(ctx, cover[0]) === 255 ? cover : [...page, ...cover]
      const base = modalOpen ? [...page, cs.borderTopColor] : screen
      // Translucent layers above the opaque base (a modal's backdrop) dim the glyphs too
      const above = base.slice(1)
      const color = cssColorToHex(ctx, ...base)
      const symbolColor = cssColorToHex(ctx, base[0], cs.color, ...above)
      if (!color || !symbolColor) return
      const key = `${color}|${symbolColor}`
      if (key === last) return
      last = key
      void window.electronAPI.menuSetTitleBarOverlay({ color, symbolColor })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync) }
    const observer = new MutationObserver(schedule)
    observer.observe(document.documentElement, { attributes: true })
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] })
    window.addEventListener("resize", schedule)
    sync()
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", schedule)
      if (frame) cancelAnimationFrame(frame)
      probe.remove()
      document.documentElement.style.removeProperty("--titlebar-caption-inset")
    }
  }, [])
}

interface TitleBarActionsProps {
  /** The focused session's browser pane is open */
  browserOpen: boolean
  onToggleBrowser: () => void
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
}

/** Top-right of the window: the session terminal, code editor, Source Control and session browser toggles, left of the caption buttons. */
export function TitleBarActions({ browserOpen, onToggleBrowser, editorOpen, onToggleEditor, sourceControlOpen, onToggleSourceControl, terminalOpen, onToggleTerminal, onInsetChange }: TitleBarActionsProps) {
  const { t } = useTranslation()
  const sourceControlHotkey = useActionLabel('view.toggleSourceControl').hotkey
  const terminalHotkey = useActionLabel('view.toggleTerminal').hotkey
  const ref = React.useRef<HTMLDivElement>(null)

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
      className="fixed top-0 flex items-center gap-1 pl-2"
      style={{ height: TITLE_BAR_HEIGHT, right: TITLE_BAR_CAPTION_INSET, paddingRight: TITLE_BAR_CAPTION_INSET ? 4 : ROW_EDGE_PADDING, zIndex: TITLE_BAR_CONTROLS_Z }}
    >
      {/* The shell runs in the app's main process */}
      <Tooltip>
        <TooltipTrigger asChild>
          <TopBarButton onClick={onToggleTerminal} isActive={terminalOpen} aria-pressed={terminalOpen} aria-label={t("terminal.togglePane")}>
            <SquareTerminal className="size-4" strokeWidth={1.75} />
          </TopBarButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {t("terminal.togglePane")}{terminalHotkey ? <span className="ml-2 text-tertiary">{terminalHotkey}</span> : null}
        </TooltipContent>
      </Tooltip>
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
      <Tooltip>
        <TooltipTrigger asChild>
          <TopBarButton onClick={onToggleBrowser} isActive={browserOpen} aria-pressed={browserOpen} aria-label={t("browser.togglePane")}>
            <Globe className="size-4" strokeWidth={1.75} />
          </TopBarButton>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("browser.panelName")}</TooltipContent>
      </Tooltip>
    </div>
  )
}
