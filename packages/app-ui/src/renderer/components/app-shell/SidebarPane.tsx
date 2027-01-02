/**
 * SidebarPane — the left sidebar's frame, full window height:
 * - the title row (TitleBarNav: app menu, sidebar toggle, back / forward) — the window's title bar here
 * - one scrolling list, from New down: primary navigation (New, Search, Projects, Pages,
 *   Customize ▸, More ▸) and the session history (SidebarHistory: Pinned, project groups, Recents);
 *   a hairline closes the title row once the list is scrolled
 * - a pinned footer: the workspace switcher and Settings
 * Flush on the navigator canvas — no card. Presentational: AppShell owns the items and handlers.
 */

import * as React from "react"
import { useTranslation } from "react-i18next"
import { MessageSquareHeart, Settings } from "lucide-react"
import { Tooltip, TooltipTrigger, TooltipContent } from "@nexgile/ui"
import { cn } from "@/lib/utils"
import {
  ContextMenu,
  ContextMenuTrigger,
  StyledContextMenuContent,
} from "@/components/ui/styled-context-menu"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
} from "@/components/ui/styled-dropdown"
import { ContextMenuProvider, DropdownMenuProvider } from "@/components/ui/menu-context"
import { HotkeyKeycaps } from "@/components/ui/hotkey-keycaps"
import { SidebarMenu } from "./SidebarMenu"
import { PANEL_GAP } from "./panel-constants"
import { useRoleAllows } from "@/host"

/** One row of the primary navigation */
export interface SidebarNavRow {
  id: string
  title: string
  icon: React.ReactNode
  /** Highlighted: the row's view is the one showing */
  active?: boolean
  /** Small trailing tag (e.g. "Beta") */
  tag?: string
  /** How many of its things wait for the person; `countLabel` says it for a screen reader. 0: nothing is shown. */
  count?: number
  countLabel?: string
  hotkey?: string | null
  onClick?: (e?: React.MouseEvent) => void
  /** Renders a dropdown (items only — wrapped in DropdownMenuProvider) instead of navigating */
  menu?: React.ReactNode
  dataTutorial?: string
}

interface SidebarPaneProps {
  paneRef: React.Ref<HTMLDivElement>
  /** The window edge the sidebar sits on: on the left, its list's scrollbar meets the divider */
  side: "left" | "right"
  width: number
  /** Collapsed desktop sidebar keeps primary navigation available as an icon rail. */
  collapsed?: boolean
  /** The arrow keys go from entry to entry, past those that open a menu */
  onKeyDownCapture: React.KeyboardEventHandler<HTMLDivElement>
  /** The window's title row over the sidebar */
  titleBar: React.ReactNode
  /** "New" — `openInNewWindow` is true for ⌘/Ctrl-click (Gmail-style compose) */
  onNewSession: (openInNewWindow: boolean) => void
  newSessionLabel: string
  newSessionHotkey: string | null
  /** The "New" row is highlighted while a fresh session is showing */
  newSessionActive: boolean
  navRows: SidebarNavRow[]
  /** Scrolling session history */
  history: React.ReactNode
  /** Footer: the workspace switcher */
  workspaceSwitcher: React.ReactNode
  onOpenSettings: () => void
  settingsActive: boolean
  /** Footer: opens the "Send feedback" dialog */
  onSendFeedback?: () => void
  getItemProps?: (id: string) => Record<string, unknown>
}

/** Primary-navigation row chrome: 34px, 14px text, 16px glyph */
const NAV_ROW_CLASS =
  "sidebar-entry group flex h-[2.125rem] w-full items-center gap-2 rounded-lg px-3 text-[0.875rem] text-secondary select-none outline-none " +
  "transition-[background-color] duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant focus-visible:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent " +
  "data-[state=open]:bg-fill-hover data-[active=true]:bg-accent-tint data-[active=true]:font-semibold data-[active=true]:text-accent [&_svg]:size-4 [&_svg]:shrink-0"

/**
 * The keys of an entry, shown under the pointer and with the focus. The name comes first: where the two do not fit beside each
 * other (larger letters, a narrow sidebar), the keys fall into a second line that is out of sight.
 */
function RowKeys({ hotkey }: { hotkey?: string | null }) {
  return (
    <span className="-ms-2 flex h-full min-w-0 flex-1 flex-wrap justify-end overflow-hidden">
      <span aria-hidden="true" className="h-full" />
      <HotkeyKeycaps
        hotkey={hotkey}
        className="ms-2 self-center opacity-0 transition-opacity duration-micro group-hover:opacity-100 group-hover:duration-instant group-focus-visible:opacity-100"
      />
    </span>
  )
}

export function SidebarPane({
  paneRef,
  side,
  width,
  collapsed = false,
  onKeyDownCapture,
  titleBar,
  onNewSession,
  newSessionLabel,
  newSessionHotkey,
  newSessionActive,
  navRows,
  history,
  workspaceSwitcher,
  onOpenSettings,
  settingsActive,
  onSendFeedback,
  getItemProps,
}: SidebarPaneProps) {
  const { t } = useTranslation()
  const mayStart = useRoleAllows("sessions:create")
  // The list is scrolled: the title row gets its hairline (none while New is at the top)
  const [scrolled, setScrolled] = React.useState(false)

  return (
    <div
      ref={paneRef}
      style={{ width }}
      className="h-full font-sans relative"
      data-focus-zone="sidebar"
      data-sidebar-collapsed={collapsed ? "true" : "false"}
      tabIndex={-1}
      onKeyDownCapture={onKeyDownCapture}
    >
      <div className="flex h-full flex-col select-none">
        {titleBar}

        {/* New … More and the history scroll together. The border is always there (transparent until
            scrolled) so the list never moves when it shows. Its scrollbar is the app's one (base.css);
            no fade mask: it faded the scrollbar's end. */}
        {/* On the left the list reaches across the gap to the divider, so its scrollbar meets the
            divider (the sidebar's resize grab starts there); the padding keeps the rows' width.
            It starts 1px up so its line is the title row's last pixel, level with the panel headers'. */}
        <div
          data-sidebar-scroll=""
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
          style={side === "left" ? { marginRight: -PANEL_GAP, paddingRight: PANEL_GAP } : undefined}
          className={cn(
            "flex-1 overflow-y-auto min-h-0 pb-4 -mt-px border-t transition-[border-color] duration-micro",
            scrolled ? "border-subtle" : "border-transparent",
          )}
        >
        {/* Primary navigation */}
        <nav className="flex flex-col gap-0.5 px-2 pt-1 pb-2" aria-label={t("sidebar.navigation")}>
          {/* New — right-click for "Open in New Window" */}
          {mayStart && <ContextMenu modal={true}>
            <ContextMenuTrigger asChild>
              <button
                type="button"
                {...getItemProps?.("nav:new")}
                onClick={(e) => onNewSession(e.metaKey || e.ctrlKey)}
                data-tutorial="new-chat-button"
                data-active={newSessionActive}
                title={collapsed ? newSessionLabel : undefined}
                className={cn(NAV_ROW_CLASS, collapsed && "justify-center px-0")}
              >
                <PlusGlyph />
                <span className={collapsed ? "sr-only" : "min-w-0 truncate text-left"}>{newSessionLabel}</span>
                {!collapsed && <RowKeys hotkey={newSessionHotkey} />}
              </button>
            </ContextMenuTrigger>
            <StyledContextMenuContent>
              <ContextMenuProvider>
                <SidebarMenu type="newSession" />
              </ContextMenuProvider>
            </StyledContextMenuContent>
          </ContextMenu>}

          {navRows.map((row) => row.menu ? (
            <DropdownMenu key={row.id} modal={true}>
              <DropdownMenuTrigger asChild>
                <button type="button" {...getItemProps?.(row.id)} data-active={row.active} className={cn(NAV_ROW_CLASS, collapsed && "justify-center px-0")} data-tutorial={row.dataTutorial} title={collapsed ? row.title : undefined}>
                  {row.icon}
                  <span className={collapsed ? "sr-only" : "flex-1 min-w-0 truncate text-left"}>{row.title}</span>
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="start" side={side === "right" ? "left" : "right"} sideOffset={6} minWidth="min-w-52">
                <DropdownMenuProvider>{row.menu}</DropdownMenuProvider>
              </StyledDropdownMenuContent>
            </DropdownMenu>
          ) : (
            <button
              key={row.id}
              type="button"
              {...getItemProps?.(row.id)}
              onClick={row.onClick}
              data-active={row.active}
              aria-current={row.active ? "page" : undefined}
              title={collapsed ? row.title : undefined}
              className={cn(NAV_ROW_CLASS, collapsed && "relative justify-center px-0")}
              data-tutorial={row.dataTutorial}
            >
              {row.icon}
              <span className={collapsed ? "sr-only" : "min-w-0 truncate text-left"}>{row.title}</span>
              {!collapsed && row.tag && (
                <span className="rounded-full border border-border px-1.5 text-caption leading-[1rem] text-tertiary">{row.tag}</span>
              )}
              {!!row.count && (
                <span className={cn("rounded-full bg-info-tint px-1.5 text-caption leading-[1rem] font-medium tabular-nums text-info", collapsed && "absolute end-0 top-0")} data-testid={`${row.id}-count`}>
                  <span aria-hidden="true">{row.count > 99 ? '99+' : row.count}</span><span className="sr-only">{row.countLabel}</span>
                </span>
              )}
              {!collapsed && <RowKeys hotkey={row.hotkey} />}
            </button>
          ))}
        </nav>

        {/* History */}
        <div className="pt-2" hidden={collapsed}>
          {history}
        </div>
        </div>

        {/* Footer: workspace (avatar · name ⌄), Send feedback and Settings */}
        <div className="shrink-0 border-t border-subtle px-2 py-2">
          <div className={cn("flex items-center gap-1", collapsed && "flex-col")}>
            <div className={collapsed ? "shrink-0" : "min-w-0 flex-1"}>{workspaceSwitcher}</div>
            {onSendFeedback && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onSendFeedback}
                    aria-label={t("feedback.button")}
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg text-secondary",
                      "transition-[background-color,color] duration-micro ease-out-subtle hover:bg-fill-hover hover:text-foreground hover:duration-instant",
                    )}
                  >
                    <MessageSquareHeart className="size-[18px]" strokeWidth={1.75} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{t("feedback.button")}</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  {...getItemProps?.("nav:settings")}
                  onClick={onOpenSettings}
                  data-active={settingsActive}
                  aria-label={t("sidebar.settings")}
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-lg text-secondary",
                    "transition-[background-color,color] duration-micro ease-out-subtle hover:bg-fill-hover hover:text-foreground hover:duration-instant",
                    "data-[active=true]:bg-fill-selected data-[active=true]:text-foreground",
                  )}
                >
                  <Settings className="size-[18px]" strokeWidth={1.75} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">{t("sidebar.settings")}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  )
}

function PlusGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true">
      <path d="M8 2.75v10.5M2.75 8h10.5" />
    </svg>
  )
}
